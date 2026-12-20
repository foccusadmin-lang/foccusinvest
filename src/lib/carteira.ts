import { prisma } from "@/lib/prisma";
import { ultimasSextas, inicioDoMesBrasilia } from "@/lib/datas";
import { sincronizarDistribuicoesDoUsuario } from "@/lib/distribuicao";
import { transacaoComRetentativa } from "@/lib/transacao";
import type { PontoRendimento } from "@/components/painel/rendimentos-chart";
import type { ResumoFinanceiro } from "@/components/painel/dashboard";
import type { Prisma, TipoCredito } from "@prisma/client";

const NOVENTA_DIAS_MS = 90 * 24 * 60 * 60 * 1000;
/** Carência do lote criado ao reaplicar PLR/bônus que o investidor RECEBEU por transferência de
 *  outro investidor (ORIGEM_TRANSFERENCIA_SALDO) — maior que a carência normal de 90 dias. */
export const CARENCIA_TRANSFERIDO_DIAS = 120;
const CARENCIA_TRANSFERIDO_MS = CARENCIA_TRANSFERIDO_DIAS * 24 * 60 * 60 * 1000;
const EPSILON = 0.005;

export class SaldoInsuficienteError extends Error {}

export type TxClient = Prisma.TransactionClient;
type LinhaComValor = { id: string; valor: number };

/** Consome linhas em ordem (FIFO) até atingir `valorAlvo`, dividindo a última linha se necessário. */
export async function consumirFIFO<T extends LinhaComValor>(
  linhas: T[],
  valorAlvo: number,
  onTotal: (linha: T) => Promise<void>,
  onParcial: (linha: T, valorConsumido: number, valorRestanteNaLinha: number) => Promise<void>
): Promise<number> {
  let restante = valorAlvo;
  for (const linha of linhas) {
    if (restante <= 0) break;
    if (linha.valor <= restante + EPSILON) {
      await onTotal(linha);
      restante -= linha.valor;
    } else {
      await onParcial(linha, restante, linha.valor - restante);
      restante = 0;
    }
  }
  return restante;
}

export function calcularLiberacao(dataBase: Date = new Date()): Date {
  return new Date(dataBase.getTime() + NOVENTA_DIAS_MS);
}

export function calcularLiberacaoTransferida(dataBase: Date = new Date()): Date {
  return new Date(dataBase.getTime() + CARENCIA_TRANSFERIDO_MS);
}

/** Crédito (PLR/bônus) que o investidor recebeu por Transferência de saldo: não pode ser sacado,
 *  só reaplicado — e o lote da reaplicação tem carência maior (ver CARENCIA_TRANSFERIDO_DIAS). */
export function ehCreditoTransferido(origem: string): boolean {
  return origem.startsWith(ORIGEM_TRANSFERENCIA_SALDO);
}

/** Ordena deixando por último o que foi recebido por transferência, mantendo a ordem original
 *  (FIFO por data) dentro de cada grupo — quem reaplica gasta primeiro o que é seu e só depois o
 *  transferido, pra minimizar o que cai na carência maior. */
export function transferidosPorUltimo<T extends { origem: string }>(creditos: T[]): T[] {
  return [...creditos.filter((c) => !ehCreditoTransferido(c.origem)), ...creditos.filter((c) => ehCreditoTransferido(c.origem))];
}

function sextaDaSemanaDe(data: Date): string {
  const dia = data.getDay();
  const diff = (dia - 5 + 7) % 7;
  const sexta = new Date(data);
  sexta.setHours(0, 0, 0, 0);
  sexta.setDate(data.getDate() - diff);
  return sexta.toISOString().slice(0, 10);
}

export async function getResumoCarteira(userId: string): Promise<ResumoFinanceiro> {
  await transacaoComRetentativa(async (tx) => {
    await sincronizarDistribuicoesDoUsuario(tx, userId);
    await reaplicarAutomaticamenteSeNecessario(tx, userId);
  });

  const agora = new Date();

  const [aplicacoes, creditos, saquesAtivos] = await Promise.all([
    // `omit: { comprovante: true }` — o comprovante (imagem do Pix) é bytea pesado que ninguém
    // usa aqui; sem isso, essa query (que roda em toda carga do painel) fica MUITO mais lenta
    // pra investidores com vários aportes.
    prisma.aplicacao.findMany({ where: { userId }, omit: { comprovante: true } }),
    prisma.creditoCarteira.findMany({ where: { userId } }),
    prisma.solicitacaoSaque.findMany({
      where: { userId, status: { in: ["SOLICITADO", "AGUARDANDO_PAGAMENTO"] } },
    }),
  ]);

  let capitalPrincipal = 0;
  let capitalCarencia = 0;
  // Parte do capital em carência que NÃO entra no saque de emergência (lotes de 120 dias).
  let capitalCarenciaTravada = 0;
  let capitalDisponivel = 0;
  let valoresReaplicados = 0;
  // Parte do total acima que veio da reaplicação AUTOMÁTICA — o rendimento "some" do cartão de
  // Rendimentos (vira capital na hora), então esse valor é mostrado ali pra não parecer que sumiu.
  let valoresReaplicadosAutomaticamente = 0;
  let aportesEmAnalise = 0;

  // USDT é um saldo totalmente separado do capital em R$ — nunca somado no mesmo total (uma
  // mistura de moedas não tem sentido financeiro). Mesma lógica de status/carência do capital em
  // R$ acima, só que somada à parte.
  let capitalPrincipalUsdt = 0;
  let capitalCarenciaUsdt = 0;
  let capitalDisponivelUsdt = 0;
  let aportesEmAnaliseUsdt = 0;

  for (const ap of aplicacoes) {
    const usdt = ap.moeda === "USDT";

    if (ap.status === "AGUARDANDO_APROVACAO") {
      if (usdt) aportesEmAnaliseUsdt += ap.valor;
      else aportesEmAnalise += ap.valor;
      continue;
    }
    if (ap.status === "REJEITADA") continue;

    // Capital conta enquanto não RETIRADA — o saque só debita de fato (RETIRADA) quando o
    // admin aprova (ver aprovarSaque), não só quando é solicitado nem só quando é marcado
    // como pago no final. Antes da aprovação, ainda soma aqui (o "Em processamento"/"Saques
    // pendentes" já mostra o valor reservado separadamente).
    if (ap.status !== "RETIRADA") {
      if (usdt) {
        capitalPrincipalUsdt += ap.valor;
        if (ap.status === "CONFIRMADA") {
          if (ap.liberaEm > agora) capitalCarenciaUsdt += ap.valor;
          else capitalDisponivelUsdt += ap.valor;
        }
      } else {
        capitalPrincipal += ap.valor;
        if (ap.status === "CONFIRMADA") {
          if (ap.liberaEm > agora) {
            capitalCarencia += ap.valor;
            if (ap.carenciaEstendida) capitalCarenciaTravada += ap.valor;
          } else capitalDisponivel += ap.valor;
        }
      }
    }
    if (!usdt && (ap.origem === "REAPLICACAO" || ap.origem === "REAPLICACAO_AUTOMATICA")) {
      valoresReaplicados += ap.valor;
      if (ap.origem === "REAPLICACAO_AUTOMATICA") valoresReaplicadosAutomaticamente += ap.valor;
    }
  }

  let distribuicoesAcumuladas = 0;
  // PLR PURO (sem o incentivo de liderança) — o que o investidor vê no cartão "Rendimentos". As
  // somas acima/abaixo continuam incluindo o incentivo porque saque e reaplicação de rendimento
  // consomem os dois juntos.
  let plrAcumuladoLiquido = 0;
  let plrDisponivel = 0;
  let distribuicoesJaSaiu = 0;
  let distribuicoesDisponiveis = 0;
  let bonusIndicacao = 0;
  // PLR/bônus recebido por transferência de outro investidor: conta no saldo disponível (dá pra
  // reaplicar), mas não pode ser sacado.
  let rendimentoTransferidoDisponivel = 0;
  let bonusTransferidoDisponivel = 0;
  let incentivoLiderancaAcumulado = 0;
  let incentivoLiderancaDisponivel = 0;

  for (const c of creditos) {
    if (c.tipo === "RENDIMENTO") {
      distribuicoesAcumuladas += c.valor;
      // "Já saiu" (debitado de fato) só quando utilizadoEm é marcado — reaplicação marca na
      // hora; saque de rendimento marca quando o admin aprova (ver aprovarSaque). Só
      // reservado (solicitacaoSaqueId, ainda sem utilizadoEm) continua contando aqui.
      if (c.utilizadoEm) distribuicoesJaSaiu += c.valor;
      if (!c.utilizadoEm && !c.solicitacaoSaqueId) {
        distribuicoesDisponiveis += c.valor;
        if (ehCreditoTransferido(c.origem)) rendimentoTransferidoDisponivel += c.valor;
      }
      // Incentivo de liderança (0,10%/dia) já está incluso em distribuicoesAcumuladas/
      // distribuicoesDisponiveis acima (entra no mesmo saque/reaplicação de rendimento
      // normalmente) — aqui só separa o valor pra exibir à parte no resumo e no modal de
      // reaplicar do líder.
      if (c.origem.startsWith("Incentivo de liderança")) {
        incentivoLiderancaAcumulado += c.valor;
        if (!c.utilizadoEm && !c.solicitacaoSaqueId) incentivoLiderancaDisponivel += c.valor;
      } else {
        if (!c.utilizadoEm) plrAcumuladoLiquido += c.valor;
        if (!c.utilizadoEm && !c.solicitacaoSaqueId) plrDisponivel += c.valor;
      }
    } else if (c.tipo === "BONUS") {
      if (!c.utilizadoEm && !c.solicitacaoSaqueId) {
        bonusIndicacao += c.valor;
        if (ehCreditoTransferido(c.origem)) bonusTransferidoDisponivel += c.valor;
      }
    }
  }

  const valoresEmProcessamento = saquesAtivos
    .filter((s) => s.status === "SOLICITADO")
    .reduce((acc, s) => acc + s.valor, 0);

  const saquesPendentes = saquesAtivos
    .filter((s) => s.status === "AGUARDANDO_PAGAMENTO")
    .reduce((acc, s) => acc + s.valor, 0);

  const proximaLote = aplicacoes
    .filter((ap) => ap.status === "CONFIRMADA" && ap.liberaEm > agora && ap.moeda !== "USDT")
    .sort((a, b) => a.liberaEm.getTime() - b.liberaEm.getTime())[0];

  /** Rentabilidade do período (mês corrente, horário de Brasília) — soma o que foi creditado
   *  por Distribuição (diluída dia a dia) ou PLR Individual (creditado na hora). Automático:
   *  não depende de qual dos dois lançou o crédito. Fica de fora migração de saldo e ajuste
   *  manual do admin, que não são baseados em percentual e distorceriam o número. */
  const inicioMes = inicioDoMesBrasilia();
  const creditadoNoMes = creditos
    .filter(
      (c) =>
        c.tipo === "RENDIMENTO" &&
        c.criadoEm >= inicioMes &&
        (c.origem.startsWith("PLR manual") || c.origem.startsWith("Distribuição "))
    )
    .reduce((acc, c) => acc + c.valor, 0);
  const rentabilidadePeriodo = capitalPrincipal > 0 ? (creditadoNoMes / capitalPrincipal) * 100 : 0;

  const sextas = ultimasSextas(8);
  const totaisPorSemana = new Map<string, number>();
  for (const c of creditos) {
    if (c.tipo !== "RENDIMENTO") continue;
    // "Evolução dos rendimentos" é só PLR — o incentivo de liderança tem o próprio cartão.
    if (c.origem.startsWith("Incentivo de liderança") || c.origem.startsWith(ORIGEM_TRANSFERENCIA_SALDO)) continue;
    const chave = sextaDaSemanaDe(c.criadoEm);
    totaisPorSemana.set(chave, (totaisPorSemana.get(chave) ?? 0) + c.valor);
  }
  const historicoRendimentos: PontoRendimento[] = sextas.map((data) => ({
    data,
    valor: totaisPorSemana.get(data.toISOString().slice(0, 10)) ?? 0,
  }));

  // Uma vez reaplicado ou sacado (aprovado), o valor sai da carteira de rendimento — não faz
  // sentido continuar contando como "Rendimentos" também, senão o mesmo dinheiro aparece
  // creditado em duas caixinhas ao mesmo tempo.
  const distribuicoesAcumuladasLiquido = Math.max(0, distribuicoesAcumuladas - distribuicoesJaSaiu);

  return {
    capitalPrincipal,
    capitalCarencia,
    capitalDisponivel,
    capitalPrincipalUsdt,
    capitalCarenciaUsdt,
    capitalDisponivelUsdt,
    aportesEmAnaliseUsdt,
    distribuicoesAcumuladas: distribuicoesAcumuladasLiquido,
    plrAcumulado: plrAcumuladoLiquido,
    plrDisponivel,
    distribuicoesDisponiveis,
    rendimentoSacavel: Math.max(0, distribuicoesDisponiveis - rendimentoTransferidoDisponivel),
    rendimentoTransferidoDisponivel,
    bonusTransferidoDisponivel,
    capitalCarenciaEmergencia: Math.max(0, capitalCarencia - capitalCarenciaTravada),
    bonusIndicacao,
    incentivoLiderancaAcumulado,
    incentivoLiderancaDisponivel,
    valoresReaplicados,
    valoresReaplicadosAutomaticamente,
    valoresEmProcessamento,
    saquesPendentes,
    aportesEmAnalise,
    totalDoacoes: 0,
    rentabilidadePeriodo,
    proximaLiberacao: proximaLote?.liberaEm ?? null,
    historicoRendimentos,
  };
}

/**
 * Reserva lotes de capital liberado (fora de carência) para uma solicitação de saque,
 * dividindo lotes quando necessário. Deve ser chamada dentro de uma transação já aberta
 * pelo chamador (não abre transação própria, para evitar transações aninhadas). Exclui lotes em
 * USDT — o saque via Pix só sabe pagar em R$; sem esse filtro, um investidor com as duas moedas
 * correria o risco de ter USDT reservado (e depois pago em R$!) por um saque de capital comum.
 */
export async function reservarCapitalParaSaque(
  tx: TxClient,
  userId: string,
  valor: number,
  solicitacaoSaqueId: string
): Promise<void> {
  const disponiveis = await tx.aplicacao.findMany({
    where: { userId, status: "CONFIRMADA", liberaEm: { lte: new Date() }, moeda: { not: "USDT" } },
    orderBy: { criadoEm: "asc" },
    omit: { comprovante: true },
  });

  const restante = await consumirFIFO(
    disponiveis,
    valor,
    async (lote) => {
      await tx.aplicacao.update({
        where: { id: lote.id },
        data: { status: "SAQUE_SOLICITADO", solicitacaoSaqueId },
      });
    },
    async (lote, valorConsumido, valorRestanteNaLinha) => {
      const cheio = await tx.aplicacao.findUniqueOrThrow({ where: { id: lote.id } });
      await tx.aplicacao.update({
        where: { id: lote.id },
        data: { valor: valorRestanteNaLinha },
      });
      await tx.aplicacao.create({
        data: {
          userId,
          valor: valorConsumido,
          moeda: cheio.moeda,
          origem: cheio.origem,
          status: "SAQUE_SOLICITADO",
          criadoEm: cheio.criadoEm,
          liberaEm: cheio.liberaEm,
          solicitacaoSaqueId,
        },
      });
    }
  );

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError("Saldo disponível insuficiente para este saque.");
  }
}

/**
 * Igual a `reservarCapitalParaSaque`, mas ignora a carência de 90 dias — usado só no saque
 * assistido do admin (ajuda quem tem dificuldade de sacar sozinho), que pode liberar o capital
 * antes do prazo por decisão do próprio admin, em qualquer dia/horário. Consome os lotes mais
 * antigos primeiro, estejam ou não liberados. Exclui USDT pelo mesmo motivo de
 * `reservarCapitalParaSaque` — esse saque só sabe pagar em R$.
 */
export async function reservarCapitalParaSaqueAdmin(
  tx: TxClient,
  userId: string,
  valor: number,
  solicitacaoSaqueId: string,
  /** Saque de emergência feito pelo próprio investidor: lotes de 120 dias (PLR/bônus recebido por
   *  transferência) ainda em carência ficam de fora. O saque assistido do admin não usa isso. */
  opcoes: { ignorarCarenciaEstendida?: boolean } = {}
): Promise<void> {
  const lotes = await tx.aplicacao.findMany({
    where: {
      userId,
      status: "CONFIRMADA",
      moeda: { not: "USDT" },
      ...(opcoes.ignorarCarenciaEstendida ? { NOT: { carenciaEstendida: true, liberaEm: { gt: new Date() } } } : {}),
    },
    orderBy: { criadoEm: "asc" },
    omit: { comprovante: true },
  });

  const restante = await consumirFIFO(
    lotes,
    valor,
    async (lote) => {
      await tx.aplicacao.update({
        where: { id: lote.id },
        data: { status: "SAQUE_SOLICITADO", solicitacaoSaqueId },
      });
    },
    async (lote, valorConsumido, valorRestanteNaLinha) => {
      const cheio = await tx.aplicacao.findUniqueOrThrow({ where: { id: lote.id } });
      await tx.aplicacao.update({
        where: { id: lote.id },
        data: { valor: valorRestanteNaLinha },
      });
      await tx.aplicacao.create({
        data: {
          userId,
          valor: valorConsumido,
          moeda: cheio.moeda,
          origem: cheio.origem,
          status: "SAQUE_SOLICITADO",
          criadoEm: cheio.criadoEm,
          liberaEm: cheio.liberaEm,
          solicitacaoSaqueId,
        },
      });
    }
  );

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError("Capital insuficiente pra esse saque (livre + em carência).");
  }
}

/**
 * Reserva créditos (rendimento) disponíveis para uma solicitação de saque, dividindo quando
 * necessário. Deve ser chamada dentro de uma transação já aberta pelo chamador.
 */
export async function reservarCreditosParaSaque(
  tx: TxClient,
  userId: string,
  valor: number,
  tipo: TipoCredito,
  solicitacaoSaqueId: string
): Promise<void> {
  // Bônus nunca é sacado — só reaplicado. PLR/bônus recebido por transferência também não sai
  // (só reaplicado, e a carência do lote é maior): fica fora da fila de saque.
  if (tipo === "BONUS") {
    throw new SaldoInsuficienteError("Bônus não pode ser sacado — só reaplicado.");
  }
  const disponiveis = await tx.creditoCarteira.findMany({
    where: {
      userId,
      tipo,
      utilizadoEm: null,
      solicitacaoSaqueId: null,
      NOT: { origem: { startsWith: ORIGEM_TRANSFERENCIA_SALDO } },
    },
    orderBy: { criadoEm: "asc" },
  });

  const restante = await consumirFIFO(
    disponiveis,
    valor,
    async (credito) => {
      await tx.creditoCarteira.update({
        where: { id: credito.id },
        data: { solicitacaoSaqueId },
      });
    },
    async (credito, valorConsumido, valorRestanteNaLinha) => {
      const cheio = await tx.creditoCarteira.findUniqueOrThrow({ where: { id: credito.id } });
      await tx.creditoCarteira.update({
        where: { id: credito.id },
        data: { valor: valorRestanteNaLinha },
      });
      await tx.creditoCarteira.create({
        data: {
          userId,
          tipo,
          valor: valorConsumido,
          moeda: cheio.moeda,
          origem: cheio.origem,
          criadoEm: cheio.criadoEm,
          solicitacaoSaqueId,
        },
      });
    }
  );

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError(
      "Saldo disponível para saque insuficiente. PLR ou bônus recebido por transferência só pode ser reaplicado."
    );
  }
}

/**
 * Consome rendimento + bônus disponíveis (nessa ordem) e cria uma nova aplicação (novo lote,
 * nova carência). Deve ser chamada dentro de uma transação já aberta pelo chamador.
 */
export async function reaplicarSaldoDisponivel(
  tx: TxClient,
  userId: string,
  valor: number,
  automatica: boolean = false
): Promise<void> {
  // Nota: `orderBy: { tipo: "desc" }` NÃO garante RENDIMENTO antes de BONUS — enums nativos do
  // Postgres ordenam pelo ordinal declarado no `CREATE TYPE` (RENDIMENTO=1, BONUS=2), não
  // alfabeticamente, então "desc" traz BONUS primeiro. Por isso consome em duas passadas
  // separadas (RENDIMENTO, depois BONUS), cada uma FIFO por criadoEm — mesmo padrão de
  // `reservarCreditosParaSaque`.
  let restante = valor;
  // Linhas consumidas por inteiro são marcadas num único updateMany (em vez de um UPDATE por
  // linha) — com dezenas de créditos diários, um UPDATE de cada vez estourava o tempo da transação.
  const idsConsumidos: string[] = [];
  // Parte da reaplicação que veio de PLR/bônus recebido por transferência — vira um lote à parte,
  // com carência de 120 dias.
  let valorTransferido = 0;
  for (const tipo of ["RENDIMENTO", "BONUS"] as const) {
    if (restante <= 0) break;
    const disponiveis = transferidosPorUltimo(
      await tx.creditoCarteira.findMany({
        where: { userId, tipo, utilizadoEm: null, solicitacaoSaqueId: null },
        orderBy: { criadoEm: "asc" },
      })
    );

    restante = await consumirFIFO(
      disponiveis,
      restante,
      async (credito) => {
        idsConsumidos.push(credito.id);
        if (ehCreditoTransferido(credito.origem)) valorTransferido += credito.valor;
      },
      async (credito, valorConsumido, valorRestanteNaLinha) => {
        if (ehCreditoTransferido(credito.origem)) valorTransferido += valorConsumido;
        const cheio = await tx.creditoCarteira.findUniqueOrThrow({ where: { id: credito.id } });
        await tx.creditoCarteira.update({
          where: { id: credito.id },
          data: { valor: valorRestanteNaLinha },
        });
        await tx.creditoCarteira.create({
          data: {
            userId,
            tipo: cheio.tipo,
            valor: cheio.valor - valorRestanteNaLinha,
            moeda: cheio.moeda,
            origem: cheio.origem,
            criadoEm: cheio.criadoEm,
            utilizadoEm: new Date(),
          },
        });
      }
    );
  }

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError("Saldo disponível insuficiente para reaplicação.");
  }

  if (idsConsumidos.length > 0) {
    await tx.creditoCarteira.updateMany({
      where: { id: { in: idsConsumidos } },
      data: { utilizadoEm: new Date() },
    });
  }

  await criarLotesDeReaplicacao(tx, userId, valor, valorTransferido, automatica ? "REAPLICACAO_AUTOMATICA" : "REAPLICACAO");
}

/** Cria o(s) lote(s) de uma reaplicação: a parte própria com a carência normal (90 dias) e, se
 *  houve PLR/bônus recebido por transferência, a parte transferida num lote separado de 120 dias
 *  (fora do saque de emergência em carência). */
export async function criarLotesDeReaplicacao(
  tx: TxClient,
  userId: string,
  valorTotal: number,
  valorTransferido: number,
  origem: "REAPLICACAO" | "REAPLICACAO_AUTOMATICA"
): Promise<void> {
  const transferido = Math.min(valorTotal, Math.max(0, valorTransferido));
  const proprio = valorTotal - transferido;
  if (proprio > EPSILON) {
    await tx.aplicacao.create({
      data: { userId, valor: proprio, moeda: "BRL", origem, status: "CONFIRMADA", liberaEm: calcularLiberacao() },
    });
  }
  if (transferido > EPSILON) {
    await tx.aplicacao.create({
      data: {
        userId,
        valor: transferido,
        moeda: "BRL",
        origem,
        status: "CONFIRMADA",
        liberaEm: calcularLiberacaoTransferida(),
        carenciaEstendida: true,
      },
    });
  }
}

export const VALOR_MINIMO_REAPLICACAO = 100;

/** Se o investidor ligou a reaplicação automática, reaplica sozinho assim que o saldo
 *  disponível (rendimento + bônus, mesma soma que "Disponível para reaplicar" mostra na tela)
 *  atingir o mínimo — sem esperar ele clicar em "Reaplicar agora". Chamada de dentro de
 *  `getResumoCarteira`, então roda a cada carregamento do painel (mesmo padrão de
 *  `sincronizarDistribuicoesDoUsuario`, que já roda ali e credita o rendimento do dia antes
 *  desta função conferir o saldo). Não faz nada se o investidor não ligou a opção, ou se o
 *  saldo ainda não bateu o mínimo — nunca lança erro, só pula. */
export async function reaplicarAutomaticamenteSeNecessario(tx: TxClient, userId: string): Promise<void> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { reaplicacaoAutomatica: true } });
  if (!user?.reaplicacaoAutomatica) return;

  // A flag do usuário pode ficar "presa" em true se o serviço "Reaplicação automática" (Pacotes
  // de Serviços) for desativado por algum caminho que não passe por desativarServico — checagem
  // de novo aqui, no ponto que de fato executa, e não só no toggle que liga a flag.
  const servicoAtivo = await tx.contratoServico.findFirst({
    where: { userId, status: "ATIVO", servico: { codigo: "REAPLICACAO_AUTOMATICA" } },
    select: { id: true },
  });
  if (!servicoAtivo) return;

  const creditos = await tx.creditoCarteira.findMany({
    where: { userId, tipo: { in: ["RENDIMENTO", "BONUS"] }, utilizadoEm: null, solicitacaoSaqueId: null },
  });
  const disponivel = creditos.reduce((acc, c) => acc + c.valor, 0);
  if (disponivel < VALOR_MINIMO_REAPLICACAO) return;

  await reaplicarSaldoDisponivel(tx, userId, disponivel, true);
  await tx.logAuditoria.create({
    data: { userId, acao: "reaplicacao_automatica", detalhes: `R$ ${disponivel.toFixed(2)}` },
  });
}

/** Consome capital "livre" (lotes CONFIRMADA, mais antigos primeiro — mesma FIFO usada em todo
 *  o resto da carteira) até atingir `valor`, dividindo o último lote se necessário. Não olha
 *  carência (o admin pode transferir capital ainda em carência, igual já podia ajustar/apagar
 *  saldo manualmente) nem lotes já reservados num saque em andamento (esses não entram na
 *  busca, então nunca são tocados). Exclui lotes em USDT — saldo separado do capital em R$, sem
 *  nenhum dos chamadores dessa função (transferência, reaplicação, cobrança de serviço) sabendo
 *  lidar com ele ainda; sem esse filtro, um usuário com capital em ambas as moedas correria o
 *  risco real de ter USDT consumido por engano numa operação que era pra mexer só em R$. Lança
 *  SaldoInsuficienteError se a origem não tiver capital livre (em R$) suficiente. */
export async function reduzirCapitalLivre(
  tx: TxClient,
  userId: string,
  valor: number,
  /** Só lotes já liberados (fora de carência) — usado na transferência feita pelo próprio
   *  investidor, que só pode mexer no capital disponível pra saque. */
  somenteLiberado = false
): Promise<void> {
  const lotes = await tx.aplicacao.findMany({
    where: {
      userId,
      status: "CONFIRMADA",
      moeda: { not: "USDT" },
      ...(somenteLiberado ? { liberaEm: { lte: new Date() } } : {}),
    },
    orderBy: { criadoEm: "asc" },
  });

  const restante = await consumirFIFO(
    lotes,
    valor,
    async (lote) => {
      await tx.aplicacao.delete({ where: { id: lote.id } });
    },
    async (lote, _valorConsumido, valorRestanteNoLote) => {
      await tx.aplicacao.update({ where: { id: lote.id }, data: { valor: valorRestanteNoLote } });
    }
  );

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError(
      somenteLiberado
        ? "Você não tem capital disponível (fora de carência) suficiente pra essa transferência."
        : "O investidor de origem não tem capital livre suficiente pra essa transferência."
    );
  }
}

/**
 * Move capital de um investidor pra outro, por decisão do admin — reduz o capital livre da
 * origem (FIFO, mesma lógica de qualquer redução de capital) e cria um lote novo (carência de
 * 90 dias, como qualquer capital novo) pro destino. Tudo dentro da mesma transação: ou as duas
 * pontas acontecem, ou nenhuma.
 */
export type OpcoesTransferencia = {
  /** Transferência feita pelo PRÓPRIO investidor (serviço "Transferência entre usuários"): só
   *  capital já liberado, só rendimento/bônus próprio (nunca o que ele mesmo recebeu por
   *  transferência) e o lote do destino é marcado TRANSFERENCIA_ENTRE_USUARIOS. */
  porInvestidor?: boolean;
};

export async function transferirCapitalEntreUsuarios(
  tx: TxClient,
  origemUserId: string,
  destinoUserId: string,
  valor: number,
  opcoes: OpcoesTransferencia = {}
): Promise<void> {
  if (origemUserId === destinoUserId) {
    throw new Error("A origem e o destino da transferência não podem ser o mesmo investidor.");
  }
  if (!valor || valor <= 0) {
    throw new Error("Informe um valor válido para a transferência.");
  }

  await reduzirCapitalLivre(tx, origemUserId, valor, !!opcoes.porInvestidor);

  await tx.aplicacao.create({
    data: {
      userId: destinoUserId,
      valor,
      moeda: "BRL",
      origem: opcoes.porInvestidor ? "TRANSFERENCIA_ENTRE_USUARIOS" : "TRANSFERENCIA",
      status: "CONFIRMADA",
      liberaEm: calcularLiberacao(),
    },
  });
}

/** Prefixo do `origem` dos créditos de rendimento/bônus recebidos por transferência entre
 *  investidores — serve pra relatórios e totais não contarem a transferência como rendimento ou
 *  bônus novo (o valor já foi contado quando foi creditado pra origem). */
export const ORIGEM_TRANSFERENCIA_SALDO = "Transferência de saldo";

const ORIGEM_INCENTIVO = "Incentivo de liderança";

/**
 * Move rendimento (só PLR — o incentivo de liderança fica de fora, é atrelado ao líder) ou bônus
 * disponível de um investidor pra outro. Consome o saldo livre da origem (FIFO, dividindo a última
 * linha se for parcial, preservando a data original da linha) e cria UM crédito novo pro destino,
 * já disponível (rendimento/bônus não têm carência). Deve rodar dentro de uma transação.
 */
export async function transferirCreditoEntreUsuarios(
  tx: TxClient,
  origemUserId: string,
  destinoUserId: string,
  tipo: "RENDIMENTO" | "BONUS",
  valor: number,
  nomeOrigem: string,
  opcoes: OpcoesTransferencia = {}
): Promise<void> {
  if (origemUserId === destinoUserId) {
    throw new Error("A origem e o destino da transferência não podem ser o mesmo investidor.");
  }
  if (!valor || valor <= 0) {
    throw new Error("Informe um valor válido para a transferência.");
  }

  const excluir: Prisma.CreditoCarteiraWhereInput[] = [];
  if (tipo === "RENDIMENTO") excluir.push({ origem: { startsWith: ORIGEM_INCENTIVO } });
  if (opcoes.porInvestidor) excluir.push({ origem: { startsWith: ORIGEM_TRANSFERENCIA_SALDO } });

  const disponiveis = await tx.creditoCarteira.findMany({
    where: {
      userId: origemUserId,
      tipo,
      utilizadoEm: null,
      solicitacaoSaqueId: null,
      ...(excluir.length > 0 ? { NOT: excluir } : {}),
    },
    orderBy: { criadoEm: "asc" },
  });

  const consumidosPorInteiro: string[] = [];
  const restante = await consumirFIFO(
    disponiveis,
    valor,
    async (credito) => {
      consumidosPorInteiro.push(credito.id);
    },
    async (credito, _valorConsumido, valorRestanteNaLinha) => {
      const cheio = await tx.creditoCarteira.findUniqueOrThrow({ where: { id: credito.id } });
      await tx.creditoCarteira.update({ where: { id: credito.id }, data: { valor: valorRestanteNaLinha } });
      await tx.creditoCarteira.create({
        data: {
          userId: origemUserId,
          tipo: cheio.tipo,
          valor: cheio.valor - valorRestanteNaLinha,
          moeda: cheio.moeda,
          origem: cheio.origem,
          criadoEm: cheio.criadoEm,
          utilizadoEm: new Date(),
        },
      });
    }
  );

  if (restante > EPSILON) {
    throw new SaldoInsuficienteError(
      `Saldo de ${tipo === "RENDIMENTO" ? "rendimento (PLR)" : "bônus"} disponível insuficiente na origem.`
    );
  }

  if (consumidosPorInteiro.length > 0) {
    await tx.creditoCarteira.updateMany({
      where: { id: { in: consumidosPorInteiro } },
      data: { utilizadoEm: new Date() },
    });
  }

  await tx.creditoCarteira.create({
    data: {
      userId: destinoUserId,
      tipo,
      valor,
      moeda: "BRL",
      origem: `${ORIGEM_TRANSFERENCIA_SALDO} — ${nomeOrigem}`,
    },
  });
}

export type ValoresTransferencia = { capital: number; rendimento: number; bonus: number };

/** Transfere capital, rendimento (PLR) e/ou bônus (qualquer combinação, parcial ou total de cada)
 *  de um investidor pra outro numa única transação: ou todos os valores pedidos passam, ou
 *  nenhum. Valor 0 num tipo = não transfere esse tipo. */
export async function transferirSaldoEntreUsuarios(
  tx: TxClient,
  origemUserId: string,
  destinoUserId: string,
  valores: ValoresTransferencia,
  nomeOrigem: string,
  opcoes: OpcoesTransferencia = {}
): Promise<void> {
  if (valores.capital <= 0 && valores.rendimento <= 0 && valores.bonus <= 0) {
    throw new Error("Informe um valor pra pelo menos um tipo de saldo.");
  }
  if (valores.capital > 0) await transferirCapitalEntreUsuarios(tx, origemUserId, destinoUserId, valores.capital, opcoes);
  if (valores.rendimento > 0) {
    await transferirCreditoEntreUsuarios(tx, origemUserId, destinoUserId, "RENDIMENTO", valores.rendimento, nomeOrigem, opcoes);
  }
  if (valores.bonus > 0) {
    await transferirCreditoEntreUsuarios(tx, origemUserId, destinoUserId, "BONUS", valores.bonus, nomeOrigem, opcoes);
  }
}

export type DebitoServico = { rendimento: number; bonus: number; capital: number };

/** Debita uma cobrança de serviço (Pacotes de Serviços) do investidor, na ordem: rendimento
 *  disponível, depois bônus disponível e só então capital livre — mesma prioridade confirmada
 *  pra esse módulo. Igual a `reaplicarSaldoDisponivel`/`debitarSaldoDisponivelParaDoacao` nos
 *  dois primeiros passos (marca utilizadoEm, não cria capital novo), mas com um terceiro passo
 *  novo (capital, via `reduzirCapitalLivre`) quando rendimento+bônus não bastam. Devolve o
 *  quanto saiu de cada origem, pra registrar em CobrancaServico. Lança SaldoInsuficienteError se
 *  nem com capital der pra cobrir. */
export async function debitarSaldoParaServico(
  tx: TxClient,
  userId: string,
  valor: number
): Promise<DebitoServico> {
  let restante = valor;
  let rendimento = 0;
  let bonus = 0;

  for (const tipo of ["RENDIMENTO", "BONUS"] as const) {
    if (restante <= 0) break;
    const disponiveis = await tx.creditoCarteira.findMany({
      where: { userId, tipo, utilizadoEm: null, solicitacaoSaqueId: null },
      orderBy: { criadoEm: "asc" },
    });

    const antesDesteTipo = restante;
    restante = await consumirFIFO(
      disponiveis,
      restante,
      async (credito) => {
        await tx.creditoCarteira.update({ where: { id: credito.id }, data: { utilizadoEm: new Date() } });
      },
      async (credito, _valorConsumido, valorRestanteNaLinha) => {
        const cheio = await tx.creditoCarteira.findUniqueOrThrow({ where: { id: credito.id } });
        await tx.creditoCarteira.update({ where: { id: credito.id }, data: { valor: valorRestanteNaLinha } });
        await tx.creditoCarteira.create({
          data: {
            userId,
            tipo: cheio.tipo,
            valor: cheio.valor - valorRestanteNaLinha,
            moeda: cheio.moeda,
            origem: cheio.origem,
            criadoEm: cheio.criadoEm,
            utilizadoEm: new Date(),
          },
        });
      }
    );
    const consumidoNesteTipo = antesDesteTipo - restante;
    if (tipo === "RENDIMENTO") rendimento = consumidoNesteTipo;
    else bonus = consumidoNesteTipo;
  }

  let capital = 0;
  if (restante > EPSILON) {
    capital = restante;
    await reduzirCapitalLivre(tx, userId, restante); // lança SaldoInsuficienteError se faltar
  }

  return { rendimento, bonus, capital };
}

/** Credita o valor de uma cobrança de serviço na carteira interna da empresa (User perfil
 *  EMPRESA) — disponível na hora, sem carência de 90 dias (mesmo padrão de
 *  `creditarDoacaoNaEntidade`: carteira interna, não um investidor comum). */
export async function creditarPagamentoServicoNaEmpresa(
  tx: TxClient,
  empresaUserId: string,
  valor: number
): Promise<string> {
  const aplicacao = await tx.aplicacao.create({
    data: {
      userId: empresaUserId,
      valor,
      moeda: "BRL",
      origem: "PAGAMENTO_SERVICO",
      status: "CONFIRMADA",
      liberaEm: new Date(),
    },
  });
  return aplicacao.id;
}
