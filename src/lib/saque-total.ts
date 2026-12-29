/** Saque "Total da conta", feito só pelo admin: tudo o que está livre (capital, inclusive em
 *  carência e sem a taxa de 15%, PLR, incentivo de liderança e bônus) vai numa solicitação só. */
import { SaldoInsuficienteError, type TxClient } from "@/lib/carteira";
import { sincronizarDistribuicoesDoUsuario } from "@/lib/distribuicao";
import { ORIGEM_INCENTIVO_PREFIXO } from "@/lib/incentivo-lideranca";
import { transacaoComRetentativa } from "@/lib/transacao";
import { arredondarParaCentavos } from "@/lib/valor-centavos";
import { prepararDadosSaquePix, obterSnapshotInvestidor } from "@/lib/saque-pix";
import { getConfiguracao } from "@/lib/configuracao";
import type { ComposicaoSaque } from "@/lib/composicao-saque";

export type SaldoParaSaqueTotal = {
  composicao: ComposicaoSaque;
  total: number;
  /** Ficam de fora, só pra avisar o admin. */
  capitalUsdt: number;
  emSaquesAbertos: number;
  aportesEmAnalise: number;
};

async function levantar(tx: TxClient, userId: string) {
  // Credita antes o rendimento diário que ainda estiver pendente, pra ele entrar no total.
  await sincronizarDistribuicoesDoUsuario(tx, userId);
  const [aplicacoes, creditos, abertos] = await Promise.all([
    tx.aplicacao.findMany({
      where: { userId, status: { in: ["CONFIRMADA", "AGUARDANDO_APROVACAO"] } },
      select: { id: true, valor: true, moeda: true, status: true },
    }),
    tx.creditoCarteira.findMany({
      where: { userId, utilizadoEm: null, solicitacaoSaqueId: null, moeda: { not: "USDT" } },
      select: { id: true, valor: true, tipo: true, origem: true },
    }),
    tx.solicitacaoSaque.findMany({
      where: { userId, status: { in: ["SOLICITADO", "AGUARDANDO_PAGAMENTO"] } },
      select: { valor: true },
    }),
  ]);

  const soma = (lista: { valor: number }[]) => arredondarParaCentavos(lista.reduce((s, x) => s + x.valor, 0));
  // O Pix só paga em reais: capital em USDT fica de fora.
  const livres = aplicacoes.filter((a) => a.status === "CONFIRMADA" && a.moeda !== "USDT");
  const incentivo = creditos.filter((c) => c.tipo === "RENDIMENTO" && c.origem.startsWith(ORIGEM_INCENTIVO_PREFIXO));
  const composicao: ComposicaoSaque = {
    capital: soma(livres),
    plr: soma(creditos.filter((c) => c.tipo === "RENDIMENTO" && !c.origem.startsWith(ORIGEM_INCENTIVO_PREFIXO))),
    incentivo: soma(incentivo),
    bonus: soma(creditos.filter((c) => c.tipo === "BONUS")),
  };

  return {
    saldo: {
      composicao,
      total: arredondarParaCentavos(composicao.capital + composicao.plr + composicao.incentivo + composicao.bonus),
      capitalUsdt: soma(aplicacoes.filter((a) => a.status === "CONFIRMADA" && a.moeda === "USDT")),
      emSaquesAbertos: soma(abertos),
      aportesEmAnalise: soma(aplicacoes.filter((a) => a.status === "AGUARDANDO_APROVACAO" && a.moeda !== "USDT")),
    } satisfies SaldoParaSaqueTotal,
    idsAplicacoes: livres.map((a) => a.id),
    idsCreditos: creditos.map((c) => c.id),
  };
}

export async function saldoParaSaqueTotal(userId: string): Promise<SaldoParaSaqueTotal> {
  return (await transacaoComRetentativa((tx) => levantar(tx, userId))).saldo;
}

const MUDOU = "O saldo mudou desde a conferência. Feche a janela, abra de novo e confira o valor.";

/** Cria a solicitação única e reserva todos os lotes e créditos. `totalConfirmado` é o valor que o
 *  admin viu: se o saldo mudou nesse meio tempo, nada é feito. */
export async function realizarSaqueTotal(params: {
  userId: string;
  totalConfirmado: number;
  chavePixTexto: string;
  chavePixTipo: string;
}): Promise<{ erro: string } | { composicao: ComposicaoSaque; total: number }> {
  const { userId, totalConfirmado, chavePixTexto, chavePixTipo } = params;
  const previa = await saldoParaSaqueTotal(userId);
  if (previa.total <= 0) return { erro: "Não há saldo livre pra sacar nessa conta." };
  if (Math.abs(previa.total - totalConfirmado) > 0.001) return { erro: MUDOU };

  const config = await getConfiguracao();
  // Como o saque junta capital e rendimento, só é antecipado se os dois estiverem no automático.
  const automatico = config.modoSaqueCapital === "AUTOMATICO" && config.modoSaqueRendimento === "AUTOMATICO";

  const { nome, email } = await obterSnapshotInvestidor(userId);
  const preparo = await prepararDadosSaquePix({
    investidorNome: nome,
    investidorEmail: email,
    valor: previa.total,
    chavePixTexto,
    chavePixTipo,
  });
  if (!preparo.ok) return { erro: preparo.error };
  const dados = preparo.dados;

  try {
    return await transacaoComRetentativa(async (tx) => {
      const { saldo, idsAplicacoes, idsCreditos } = await levantar(tx, userId);
      if (Math.abs(saldo.total - previa.total) > 0.001) throw new SaldoInsuficienteError(MUDOU);

      const saque = await tx.solicitacaoSaque.create({
        data: {
          userId,
          tipo: "TOTAL",
          valor: dados.valorFinal,
          composicao: saldo.composicao,
          moeda: "BRL",
          status: automatico ? "AGUARDANDO_PAGAMENTO" : "SOLICITADO",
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

      // As condições se repetem no update: se outro saque pegou alguma linha, a contagem não bate.
      const lotes = await tx.aplicacao.updateMany({
        where: { id: { in: idsAplicacoes }, status: "CONFIRMADA" },
        data: { status: automatico ? "RETIRADA" : "SAQUE_SOLICITADO", solicitacaoSaqueId: saque.id },
      });
      const linhas = await tx.creditoCarteira.updateMany({
        where: { id: { in: idsCreditos }, utilizadoEm: null, solicitacaoSaqueId: null },
        data: { solicitacaoSaqueId: saque.id, ...(automatico ? { utilizadoEm: new Date() } : {}) },
      });
      if (lotes.count !== idsAplicacoes.length || linhas.count !== idsCreditos.length) {
        throw new SaldoInsuficienteError(MUDOU);
      }

      return { composicao: saldo.composicao, total: dados.valorFinal };
    });
  } catch (e) {
    if (e instanceof SaldoInsuficienteError) return { erro: e.message };
    throw e;
  }
}
