"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { formatMoeda } from "@/lib/format";
import { getConfiguracao } from "@/lib/configuracao";
import {
  reservarCapitalParaSaqueAdmin,
  reservarCreditosParaSaque,
  SaldoInsuficienteError,
} from "@/lib/carteira";
import {
  adicionarIncentivoLideranca,
  definirIncentivoLideranca,
  zerarIncentivoLideranca,
  reservarIncentivoLiderancaParaSaque,
  reaplicarSaldoPorFonte,
} from "@/lib/incentivo-lideranca";
import { transacaoComRetentativa } from "@/lib/transacao";
import { arredondarParaCentavos } from "@/lib/valor-centavos";
import { prepararDadosSaquePix, obterSnapshotInvestidor } from "@/lib/saque-pix";
import { calcularSaqueCarencia, creditarTaxaSaqueCarencia } from "@/lib/taxa-saque-carencia";
import { realizarSaqueTotal, saldoParaSaqueTotal, type SaldoParaSaqueTotal } from "@/lib/saque-total";
import { partesDaComposicao } from "@/lib/composicao-saque";

export type AjusteSaldoState = { error?: string; sucesso?: string } | undefined;

const EPSILON = 0.005;
const ORIGEM_AJUSTE = "Ajuste manual (admin)";
const LABEL_TIPO: Record<string, string> = {
  CAPITAL: "Capital Principal",
  CAPITAL_CARENCIA: "Capital em carência (taxa de 15%)",
  RENDIMENTO: "PLR / Rendimento disponível",
  BONUS: "Bônus de indicação",
  INCENTIVO_LIDERANCA: "Incentivo de liderança",
};

function parseValor(raw: FormDataEntryValue | null): number {
  const texto = String(raw ?? "").trim().replace(/\./g, "").replace(",", ".");
  return Number(texto);
}

/** Reduz o capital "livre" (lotes CONFIRMADA, não reservados num saque em andamento),
 *  consumindo os lotes mais antigos primeiro e apagando os que zerarem. Exclui USDT — esse
 *  ajuste só mexe no capital em R$, saldo separado do capital em USDT. */
async function reduzirCapital(userId: string, valorReduzir: number): Promise<string | null> {
  const lotes = await prisma.aplicacao.findMany({
    where: { userId, status: "CONFIRMADA", moeda: { not: "USDT" } },
    orderBy: { criadoEm: "asc" },
    omit: { comprovante: true },
  });

  let restante = valorReduzir;
  for (const lote of lotes) {
    if (restante <= EPSILON) break;
    if (lote.valor <= restante + EPSILON) {
      await prisma.aplicacao.delete({ where: { id: lote.id } });
      restante -= lote.valor;
    } else {
      await prisma.aplicacao.update({ where: { id: lote.id }, data: { valor: lote.valor - restante } });
      restante = 0;
    }
  }

  if (restante > EPSILON) {
    return `Só é possível reduzir até o capital ainda livre (não reservado num saque em andamento). Faltou reduzir ${formatMoeda(restante)}.`;
  }
  return null;
}

async function ajustarCapital(userId: string, valor: number, operacao: string): Promise<string | null> {
  if (operacao === "ADICIONAR") {
    await prisma.aplicacao.create({
      data: {
        userId,
        valor,
        moeda: "BRL",
        origem: "AJUSTE_ADMIN",
        status: "CONFIRMADA",
        liberaEm: new Date(),
      },
    });
    return null;
  }

  const atual = await prisma.aplicacao.aggregate({
    where: { userId, status: { in: ["CONFIRMADA", "SAQUE_SOLICITADO"] }, moeda: { not: "USDT" } },
    _sum: { valor: true },
  });
  const valorAtual = atual._sum.valor ?? 0;
  const delta = valor - valorAtual;

  if (delta > EPSILON) {
    await prisma.aplicacao.create({
      data: {
        userId,
        valor: delta,
        moeda: "BRL",
        origem: "AJUSTE_ADMIN",
        status: "CONFIRMADA",
        liberaEm: new Date(),
      },
    });
  } else if (delta < -EPSILON) {
    return await reduzirCapital(userId, -delta);
  }
  return null;
}

/** Reduz o saldo "livre" (créditos ainda não usados nem reservados num saque), consumindo
 *  os mais antigos primeiro e apagando os que zerarem. */
async function reduzirCredito(
  userId: string,
  tipo: "RENDIMENTO" | "BONUS",
  valorReduzir: number
): Promise<string | null> {
  const linhas = await prisma.creditoCarteira.findMany({
    where: { userId, tipo, utilizadoEm: null, solicitacaoSaqueId: null },
    orderBy: { criadoEm: "asc" },
  });

  let restante = valorReduzir;
  for (const linha of linhas) {
    if (restante <= EPSILON) break;
    if (linha.valor <= restante + EPSILON) {
      await prisma.creditoCarteira.delete({ where: { id: linha.id } });
      restante -= linha.valor;
    } else {
      await prisma.creditoCarteira.update({ where: { id: linha.id }, data: { valor: linha.valor - restante } });
      restante = 0;
    }
  }

  if (restante > EPSILON) {
    return `Só é possível reduzir até o saldo ainda livre (não usado nem reservado num saque). Faltou reduzir ${formatMoeda(restante)}.`;
  }
  return null;
}

async function ajustarCredito(
  userId: string,
  tipo: "RENDIMENTO" | "BONUS",
  valor: number,
  operacao: string
): Promise<string | null> {
  if (operacao === "ADICIONAR") {
    await prisma.creditoCarteira.create({
      data: { userId, tipo, valor, moeda: "BRL", origem: ORIGEM_AJUSTE },
    });
    return null;
  }

  const atual = await prisma.creditoCarteira.aggregate({
    where: { userId, tipo, utilizadoEm: null, solicitacaoSaqueId: null },
    _sum: { valor: true },
  });
  const valorAtual = atual._sum.valor ?? 0;
  const delta = valor - valorAtual;

  if (delta > EPSILON) {
    await prisma.creditoCarteira.create({
      data: { userId, tipo, valor: delta, moeda: "BRL", origem: ORIGEM_AJUSTE },
    });
  } else if (delta < -EPSILON) {
    return await reduzirCredito(userId, tipo, -delta);
  }
  return null;
}

/** Saque feito pelo admin em nome do investidor — pra ajudar quem tem dificuldade de mexer no
 *  app sozinho. Ignora a carência do Capital (libera o valor antes do prazo por decisão do
 *  admin) e não tem restrição de dia/horário — pode ser feito a qualquer momento. Só respeita o
 *  modo automático/manual configurado pra saques.
 *
 *  CAPITAL_CARENCIA é uma variação de CAPITAL: o valor digitado é o valor BRUTO, descontado
 *  integralmente do capital do investidor, mas o Pix gerado (o que o cliente recebe) já sai
 *  líquido, com 15% de taxa de antecipação — mesmo padrão de valorBruto/taxaAntecipacao já usado
 *  no saque de emergência (ver lib/emergencia.ts), só que aplicado ao Capital em vez do
 *  Rendimento, e sem exigir uma liberação de emergência prévia. */
async function realizarSaqueAssistido(
  userId: string,
  tipo: "CAPITAL" | "CAPITAL_CARENCIA" | "RENDIMENTO" | "BONUS" | "INCENTIVO_LIDERANCA",
  valor: number,
  chavePixTexto: string,
  chavePixTipo: string
): Promise<string | null> {
  if (tipo === "BONUS") return "Bônus não pode ser sacado — só reaplicado.";
  const config = await getConfiguracao();
  const ehCapital = tipo === "CAPITAL" || tipo === "CAPITAL_CARENCIA";
  const automatico = ehCapital ? config.modoSaqueCapital === "AUTOMATICO" : config.modoSaqueRendimento === "AUTOMATICO";

  // Incentivo de liderança some da carteira do investidor exatamente como um saque de
  // rendimento — só a origem do crédito consumido é diferente (ver reservarIncentivoLideranca-
  // ParaSaque). CAPITAL_CARENCIA grava como CAPITAL (a distinção fica em valorBruto/
  // taxaAntecipacao, não num tipo de saque próprio no banco).
  const tipoSaque = tipo === "INCENTIVO_LIDERANCA" ? "RENDIMENTO" : ehCapital ? "CAPITAL" : tipo;

  // CAPITAL_CARENCIA: o valor digitado é o que SAI do capital (bruto); a taxa de 15% é descontada
  // dele e o Pix paga o restante. Nos demais tipos não há taxa.
  const calculoCarencia = tipo === "CAPITAL_CARENCIA" ? calcularSaqueCarencia(valor) : null;
  const valorBruto = calculoCarencia ? calculoCarencia.valorBruto : valor;
  const taxaAntecipacao = calculoCarencia ? calculoCarencia.taxa : 0;
  const valorAPagar = calculoCarencia ? calculoCarencia.valorLiquido : valor;

  const { nome: investidorNome, email: investidorEmail } = await obterSnapshotInvestidor(userId);
  const preparo = await prepararDadosSaquePix({
    investidorNome,
    investidorEmail,
    valor: valorAPagar,
    chavePixTexto,
    chavePixTipo,
  });
  if (!preparo.ok) return preparo.error;
  const dados = preparo.dados;

  try {
    await prisma.$transaction(async (tx) => {
      const saque = await tx.solicitacaoSaque.create({
        data: {
          userId,
          tipo: tipoSaque,
          valor: dados.valorFinal,
          moeda: "BRL",
          ...(tipo === "CAPITAL_CARENCIA" ? { valorBruto, taxaAntecipacao } : {}),
          investidorNome: dados.investidorNome,
          investidorEmail: dados.investidorEmail,
          chavePixOriginal: dados.chavePixOriginal,
          chavePixNormalizada: dados.chavePixNormalizada,
          chavePixTipo: dados.chavePixTipo,
          pixPayload: dados.pixPayload,
          pixQrCodePng: dados.pixQrCodePng,
          pixTxid: dados.pixTxid,
          dataProgramadaPagamento: dados.dataProgramadaPagamento,
        },
      });

      if (ehCapital) {
        // Reserva o valor BRUTO (integral) — quem sai da carteira do investidor é o valor cheio,
        // não o valor já descontado que vai ser pago via Pix.
        await reservarCapitalParaSaqueAdmin(tx, userId, valorBruto, saque.id);
      } else if (tipo === "INCENTIVO_LIDERANCA") {
        await reservarIncentivoLiderancaParaSaque(tx, userId, dados.valorFinal, saque.id);
      } else {
        await reservarCreditosParaSaque(tx, userId, dados.valorFinal, tipo, saque.id);
      }

      if (tipo === "CAPITAL_CARENCIA") {
        await creditarTaxaSaqueCarencia(tx, investidorNome, taxaAntecipacao);
      }

      // Modo automático só antecipa a reserva/débito — nunca marca como PAGO sozinho: o
      // pagamento via Pix continua exigindo confirmação manual do admin no app do banco (ver
      // restrito/saques/actions.ts), mesmo nesse saque assistido feito pelo próprio admin.
      if (automatico) {
        if (ehCapital) {
          await tx.aplicacao.updateMany({
            where: { solicitacaoSaqueId: saque.id },
            data: { status: "RETIRADA" },
          });
        } else {
          await tx.creditoCarteira.updateMany({
            where: { solicitacaoSaqueId: saque.id },
            data: { utilizadoEm: new Date() },
          });
        }
        await tx.solicitacaoSaque.update({
          where: { id: saque.id },
          data: { status: "AGUARDANDO_PAGAMENTO" },
        });
      }
    });
  } catch (e) {
    if (e instanceof SaldoInsuficienteError) return e.message;
    throw e;
  }
  return null;
}

/** Quanto o saque total juntaria agora, pra o admin conferir antes de confirmar. */
export async function previaSaqueTotal(userId: string): Promise<SaldoParaSaqueTotal | { error: string }> {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return { error: "Acesso negado." };
  return saldoParaSaqueTotal(userId);
}

export async function ajustarSaldoUsuario(
  _prevState: AjusteSaldoState,
  formData: FormData
): Promise<AjusteSaldoState> {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return { error: "Acesso negado." };

  const userId = String(formData.get("userId") ?? "");
  const operacao = String(formData.get("operacao") ?? "");
  const tipos = formData.getAll("tipos").map(String);

  if (!userId) return { error: "Usuário inválido." };
  if (operacao !== "ADICIONAR" && operacao !== "DEFINIR" && operacao !== "APAGAR" && operacao !== "SAQUE" && operacao !== "REAPLICAR") {
    return { error: "Operação inválida." };
  }
  const saqueTotal = operacao === "SAQUE" && formData.get("saqueTotal") === "1";
  if (!saqueTotal && tipos.length === 0) {
    return { error: "Selecione ao menos um tipo de saldo para ajustar." };
  }

  const usuario = await prisma.user.findUnique({ where: { id: userId } });
  if (!usuario) return { error: "Usuário não encontrado." };

  if (tipos.includes("INCENTIVO_LIDERANCA") && usuario.perfil !== "LIDER") {
    return { error: "Incentivo de liderança só pode ser ajustado pra quem é líder." };
  }

  // Reaplicação feita pelo admin em nome do investidor: consome só o PLR disponível (sem o incentivo
  // de liderança nem o bônus) e cria um novo lote de capital com a carência normal de 90 dias — igual
  // à reaplicação feita pelo próprio investidor, MAS sem o valor mínimo de R$ 100,00 (o admin pode
  // reaplicar até R$ 0,01). O mínimo mora só na ação do investidor (painel/actions.ts), não em
  // reaplicarSaldoPorFonte.
  if (operacao === "REAPLICAR") {
    if (tipos.length !== 1 || tipos[0] !== "RENDIMENTO") {
      return { error: "Só é possível reaplicar o PLR / Rendimento disponível." };
    }
    const valor = arredondarParaCentavos(parseValor(formData.get("valor_RENDIMENTO")));
    if (!valor || Number.isNaN(valor) || valor < 0.01) {
      return { error: "Informe um valor válido (mínimo R$ 0,01)." };
    }

    try {
      await transacaoComRetentativa((tx) => reaplicarSaldoPorFonte(tx, userId, [{ fonte: "PLR", valor }]));
    } catch (e) {
      if (e instanceof SaldoInsuficienteError) return { error: e.message };
      throw e;
    }

    await prisma.logAuditoria.create({
      data: {
        userId: session.user.id,
        acao: "reaplicar_plr_admin",
        detalhes: `${usuario.email} | PLR reaplicado pelo admin: ${formatMoeda(valor)} (sem valor mínimo)`,
      },
    });

    revalidatePath("/restrito/usuarios");
    revalidatePath("/restrito/painel");
    revalidatePath("/restrito/reaplicacoes");
    revalidatePath("/restrito/historico");
    revalidatePath("/painel");
    revalidatePath("/painel/historico");

    return {
      sucesso: `${formatMoeda(valor)} de PLR reaplicados pra ${usuario.name ?? usuario.email}. Novo lote de capital com carência de 90 dias criado.`,
    };
  }

  if (operacao === "SAQUE") {
    const chavePix = String(formData.get("chavePix") ?? "").trim();
    const chavePixTipo = String(formData.get("chavePixTipo") ?? "").trim();
    if (!chavePix) return { error: "Informe a chave Pix pra onde o valor vai ser enviado." };
    if (!chavePixTipo) return { error: "Selecione o tipo da chave Pix." };

    if (saqueTotal) {
      const resultado = await realizarSaqueTotal({
        userId,
        totalConfirmado: Number(formData.get("totalConfirmado")),
        chavePixTexto: chavePix,
        chavePixTipo,
      });
      if ("erro" in resultado) return { error: resultado.erro };
      const partes = partesDaComposicao(resultado.composicao)
        .map((p) => `${p.rotulo} ${formatMoeda(p.valor)}`)
        .join(", ");
      await prisma.logAuditoria.create({
        data: {
          userId: session.user.id,
          acao: "saque_total_admin",
          detalhes: `${usuario.email} | Pix ${chavePix} | total ${formatMoeda(resultado.total)} (${partes})`,
        },
      });
      for (const caminho of ["/restrito/usuarios", "/restrito/painel", "/restrito/saques", "/restrito/historico", "/restrito/fundo-caixa", "/painel", "/painel/historico"]) {
        revalidatePath(caminho);
      }
      return {
        sucesso: `Saque total de ${formatMoeda(resultado.total)} solicitado pra ${usuario.name ?? usuario.email}, numa única solicitação.`,
      };
    }

    const valoresSaque = new Map<string, number>();
    for (const tipo of tipos) {
      if (
        tipo !== "CAPITAL" &&
        tipo !== "CAPITAL_CARENCIA" &&
        tipo !== "RENDIMENTO" &&
        tipo !== "BONUS" &&
        tipo !== "INCENTIVO_LIDERANCA"
      ) {
        return { error: "Tipo de saldo inválido pra saque." };
      }
      const valor = parseValor(formData.get(`valor_${tipo}`));
      if (!valor || valor <= 0 || Number.isNaN(valor)) {
        return { error: `Informe um valor válido para ${LABEL_TIPO[tipo] ?? tipo}.` };
      }
      valoresSaque.set(tipo, valor);
    }

    for (const tipo of tipos) {
      const valor = valoresSaque.get(tipo)!;
      const erro = await realizarSaqueAssistido(
        userId,
        tipo as "CAPITAL" | "CAPITAL_CARENCIA" | "RENDIMENTO" | "BONUS" | "INCENTIVO_LIDERANCA",
        valor,
        chavePix,
        chavePixTipo
      );
      if (erro) return { error: erro };
    }

    const resumoSaque = tipos
      .map((tipo) => {
        const valorDigitado = valoresSaque.get(tipo)!;
        if (tipo === "CAPITAL_CARENCIA") {
          const { taxa, valorBruto, valorLiquido } = calcularSaqueCarencia(valorDigitado);
          return `${LABEL_TIPO[tipo]}: desconta ${formatMoeda(valorBruto)} do capital do cliente · Pix gerado: ${formatMoeda(valorLiquido)} (taxa de 15% ${formatMoeda(taxa)})`;
        }
        return `${LABEL_TIPO[tipo] ?? tipo}: ${formatMoeda(valorDigitado)}`;
      })
      .join(", ");

    await prisma.logAuditoria.create({
      data: {
        userId: session.user.id,
        acao: "saque_assistido_admin",
        detalhes: `${usuario.email} | Pix ${chavePix} | ${resumoSaque}`,
      },
    });

    revalidatePath("/restrito/usuarios");
    revalidatePath("/restrito/painel");
    revalidatePath("/restrito/saques");
    revalidatePath("/restrito/historico");
    revalidatePath("/painel");
    revalidatePath("/painel/historico");

    return {
      sucesso: `Saque assistido de ${resumoSaque} solicitado pra ${usuario.name ?? usuario.email}.`,
    };
  }

  if (operacao === "APAGAR") {
    for (const tipo of tipos) {
      let erro: string | null = null;
      if (tipo === "CAPITAL") erro = await ajustarCapital(userId, 0, "DEFINIR");
      else if (tipo === "RENDIMENTO") erro = await ajustarCredito(userId, "RENDIMENTO", 0, "DEFINIR");
      else if (tipo === "BONUS") erro = await ajustarCredito(userId, "BONUS", 0, "DEFINIR");
      else if (tipo === "INCENTIVO_LIDERANCA") erro = await zerarIncentivoLideranca(userId);

      if (erro) return { error: erro };
    }

    await prisma.logAuditoria.create({
      data: {
        userId: session.user.id,
        acao: "ajustar_saldo_usuario",
        detalhes: `${usuario.email} | APAGAR | ${tipos.map((t) => LABEL_TIPO[t] ?? t).join(", ")}`,
      },
    });

    revalidatePath("/restrito/usuarios");
    revalidatePath("/restrito/painel");

    return { sucesso: `Saldo zerado pra ${usuario.name ?? usuario.email}.` };
  }

  const valoresPorTipo = new Map<string, number>();
  for (const tipo of tipos) {
    const valor = parseValor(formData.get(`valor_${tipo}`));
    if (!valor || valor <= 0 || Number.isNaN(valor)) {
      return { error: `Informe um valor válido para ${LABEL_TIPO[tipo] ?? tipo}.` };
    }
    valoresPorTipo.set(tipo, valor);
  }

  for (const tipo of tipos) {
    const valor = valoresPorTipo.get(tipo)!;
    let erro: string | null = null;
    if (tipo === "CAPITAL") erro = await ajustarCapital(userId, valor, operacao);
    else if (tipo === "RENDIMENTO") erro = await ajustarCredito(userId, "RENDIMENTO", valor, operacao);
    else if (tipo === "BONUS") erro = await ajustarCredito(userId, "BONUS", valor, operacao);
    else if (tipo === "INCENTIVO_LIDERANCA") {
      if (operacao === "ADICIONAR") await adicionarIncentivoLideranca(userId, valor);
      else erro = await definirIncentivoLideranca(userId, valor);
    }

    if (erro) return { error: erro };
  }

  const resumo = tipos
    .map((tipo) => `${LABEL_TIPO[tipo] ?? tipo}: ${formatMoeda(valoresPorTipo.get(tipo)!)}`)
    .join(", ");

  await prisma.logAuditoria.create({
    data: {
      userId: session.user.id,
      acao: "ajustar_saldo_usuario",
      detalhes: `${usuario.email} | ${operacao} | ${resumo}`,
    },
  });

  revalidatePath("/restrito/usuarios");
  revalidatePath("/restrito/painel");

  return { sucesso: `Saldo de ${usuario.name ?? usuario.email} atualizado.` };
}
