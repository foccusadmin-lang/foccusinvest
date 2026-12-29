import { prisma } from "@/lib/prisma";
import { lerComposicao } from "@/lib/composicao-saque";

export type Saldos = { capital: number; capitalUsdt: number; rendimento: number; bonus: number; aReceber: number };

export const SALDOS_ZERADOS: Saldos = { capital: 0, capitalUsdt: 0, rendimento: 0, bonus: 0, aReceber: 0 };

const centavos = (v: number) => Math.round(v * 100) / 100;

/** Saldos de AGORA de um investidor (ou de todos), com as mesmas regras do painel: capital é tudo
 *  que não foi retirado; rendimento/bônus são os créditos ainda não usados nem reservados; "a
 *  receber" são saques já aprovados e não pagos, mais saques de rendimento ainda em análise. */
export async function calcularSaldos(userId?: string): Promise<Map<string, Saldos>> {
  const doUsuario = userId ? { userId } : {};
  const [capital, creditos, saques, totaisEmAnalise] = await Promise.all([
    prisma.aplicacao.groupBy({
      by: ["userId", "moeda"],
      where: { ...doUsuario, status: { in: ["CONFIRMADA", "SAQUE_SOLICITADO"] } },
      _sum: { valor: true },
    }),
    prisma.creditoCarteira.groupBy({
      by: ["userId", "tipo"],
      where: { ...doUsuario, utilizadoEm: null, solicitacaoSaqueId: null },
      _sum: { valor: true },
    }),
    prisma.solicitacaoSaque.groupBy({
      by: ["userId"],
      where: {
        ...doUsuario,
        OR: [{ status: "AGUARDANDO_PAGAMENTO" }, { status: "SOLICITADO", tipo: { notIn: ["CAPITAL", "TOTAL"] } }],
      },
      _sum: { valor: true },
    }),
    prisma.solicitacaoSaque.findMany({
      where: { ...doUsuario, status: "SOLICITADO", tipo: "TOTAL" },
      select: { userId: true, valor: true, composicao: true },
    }),
  ]);

  const mapa = new Map<string, Saldos>();
  const de = (id: string) => {
    let saldos = mapa.get(id);
    if (!saldos) mapa.set(id, (saldos = { ...SALDOS_ZERADOS }));
    return saldos;
  };
  for (const c of capital) {
    const s = de(c.userId);
    if (c.moeda === "USDT") s.capitalUsdt = centavos(s.capitalUsdt + (c._sum.valor ?? 0));
    else s.capital = centavos(s.capital + (c._sum.valor ?? 0));
  }
  for (const c of creditos) {
    const s = de(c.userId);
    if (c.tipo === "BONUS") s.bonus = centavos(c._sum.valor ?? 0);
    else s.rendimento = centavos(c._sum.valor ?? 0);
  }
  for (const c of saques) de(c.userId).aReceber = centavos(c._sum.valor ?? 0);
  for (const t of totaisEmAnalise) {
    const composicao = lerComposicao(t.composicao);
    if (composicao) de(t.userId).aReceber = centavos(de(t.userId).aReceber + t.valor - composicao.capital);
  }
  return mapa;
}

/** Ano cujo fechamento deve ser gravado agora, ou null. Só nos primeiros dias de janeiro (horário de
 *  Brasília): fora disso o saldo de agora já não representa o de 31/12. */
export function anoAFechar(agora: Date = new Date()): number | null {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const mapa = Object.fromEntries(partes.map((p) => [p.type, p.value]));
  return mapa.month === "01" && Number(mapa.day) <= 3 ? Number(mapa.year) - 1 : null;
}

/** Grava o saldo de 31/12 de cada investidor, uma única vez por ano. Chamada pelo cron da virada e,
 *  como reserva, ao abrir as telas de informe — um cron que falha em silêncio não pode ser o único
 *  caminho. Não faz nada fora de 1 a 3 de janeiro. */
export async function garantirFechamentoAnual(agora: Date = new Date()): Promise<{ ano: number | null; gravados: number }> {
  const ano = anoAFechar(agora);
  if (ano === null) return { ano, gravados: 0 };
  if ((await prisma.saldoAnual.count({ where: { ano } })) > 0) return { ano, gravados: 0 };
  const saldos = await calcularSaldos();
  const { count } = await prisma.saldoAnual.createMany({
    data: [...saldos].map(([userId, s]) => ({ userId, ano, ...s })),
    skipDuplicates: true,
  });
  return { ano, gravados: count };
}
