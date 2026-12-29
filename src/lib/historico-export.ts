import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { dataBr, dinheiro, limitesDoAno, EscritorPdf, EMPRESA } from "@/lib/exportacao";

export const SECOES_HISTORICO = {
  tudo: "Histórico completo",
  aplicacoes: "Somente aplicações",
  saques: "Somente saques",
  rendimentos: "Somente rendimentos (PLR e incentivo)",
  bonus: "Somente bônus",
} as const;

export type SecaoHistorico = keyof typeof SECOES_HISTORICO;

export function ehSecaoHistorico(valor: string): valor is SecaoHistorico {
  return Object.prototype.hasOwnProperty.call(SECOES_HISTORICO, valor);
}

export type LinhaHistorico = {
  data: Date;
  nome: string;
  documento: string;
  email: string;
  categoria: "Aplicação" | "Saque" | "Rendimento" | "Bônus";
  descricao: string;
  situacao: string;
  moeda: string;
  valor: number;
};

const ORIGEM_APLICACAO: Record<string, string> = {
  NOVA_APLICACAO: "Nova aplicação",
  REAPLICACAO: "Reaplicação",
  REAPLICACAO_AUTOMATICA: "Reaplicação automática",
  MIGRACAO: "Saldo migrado",
  AJUSTE_ADMIN: "Ajuste administrativo",
  DOACAO: "Doação",
  TRANSFERENCIA: "Transferência recebida",
  TRANSFERENCIA_ENTRE_USUARIOS: "Transferência recebida de investidor",
  PAGAMENTO_SERVICO: "Pagamento de serviço",
};

const STATUS: Record<string, string> = {
  CONFIRMADA: "Confirmada",
  AGUARDANDO_APROVACAO: "Aguardando aprovação",
  REJEITADA: "Rejeitada",
  SAQUE_SOLICITADO: "Saque solicitado",
  RETIRADA: "Retirada",
  SOLICITADO: "Solicitado",
  AGUARDANDO_PAGAMENTO: "Aguardando pagamento",
  PAGO: "Pago",
  RECUSADO: "Recusado",
  CANCELADO: "Cancelado",
};

const TIPO_SAQUE: Record<string, string> = { CAPITAL: "Saque de capital", RENDIMENTO: "Saque de rendimento", BONUS: "Saque de bônus", TOTAL: "Saque total da conta" };

/** Lotes e créditos são divididos em pedaços quando usados em parte — junta os pedaços que vieram do
 *  mesmo lançamento original pra o arquivo mostrar o valor como foi lançado. */
function juntar<T extends { valor: number }>(itens: T[], chave: (item: T) => string): T[] {
  const mapa = new Map<string, T>();
  for (const item of itens) {
    const k = chave(item);
    const existente = mapa.get(k);
    if (existente) existente.valor += item.valor;
    else mapa.set(k, { ...item });
  }
  return [...mapa.values()];
}

/** Reúne o histórico de um investidor (userId) ou de todos, do mais recente pro mais antigo.
 *  `ano` limita ao ano-calendário no horário de Brasília. */
export async function coletarHistorico(filtro: {
  userId?: string;
  secao: SecaoHistorico;
  ano?: number;
}): Promise<LinhaHistorico[]> {
  const { userId, secao, ano } = filtro;
  const where = {
    ...(userId ? { userId } : {}),
    ...(ano ? { criadoEm: { gte: limitesDoAno(ano).inicio, lt: limitesDoAno(ano).fim } } : {}),
  };
  const quer = (s: SecaoHistorico) => secao === "tudo" || secao === s;

  const [usuarios, aplicacoes, saques, creditos] = await Promise.all([
    prisma.user.findMany({ where: userId ? { id: userId } : {}, select: { id: true, ...selectIdentificacao } }),
    quer("aplicacoes")
      ? prisma.aplicacao.findMany({
          where,
          select: { userId: true, valor: true, moeda: true, origem: true, status: true, criadoEm: true, liberaEm: true },
        })
      : Promise.resolve([]),
    quer("saques")
      ? prisma.solicitacaoSaque.findMany({
          where,
          select: { userId: true, valor: true, moeda: true, tipo: true, status: true, criadoEm: true, emergencial: true },
        })
      : Promise.resolve([]),
    quer("rendimentos") || quer("bonus")
      ? prisma.creditoCarteira.findMany({
          where: {
            ...where,
            ...(secao === "rendimentos" ? { tipo: "RENDIMENTO" as const } : {}),
            ...(secao === "bonus" ? { tipo: "BONUS" as const } : {}),
          },
          select: { userId: true, valor: true, moeda: true, tipo: true, origem: true, criadoEm: true },
        })
      : Promise.resolve([]),
  ]);

  const pessoas = new Map(usuarios.map((u) => [u.id, identificar(u)]));
  const pessoa = (id: string) => pessoas.get(id) ?? { nome: "—", documento: "", email: "" };

  const linhas: LinhaHistorico[] = [
    ...juntar(aplicacoes, (a) => [a.userId, a.origem, a.status, a.moeda, +a.criadoEm, +a.liberaEm].join("|")).map((a) => ({
      data: a.criadoEm,
      ...pessoa(a.userId),
      categoria: "Aplicação" as const,
      descricao: `${ORIGEM_APLICACAO[a.origem] ?? a.origem} (carência até ${dataBr(a.liberaEm)})`,
      situacao: STATUS[a.status] ?? a.status,
      moeda: a.moeda,
      valor: a.valor,
    })),
    ...saques.map((s) => ({
      data: s.criadoEm,
      ...pessoa(s.userId),
      categoria: "Saque" as const,
      descricao: `${TIPO_SAQUE[s.tipo] ?? s.tipo}${s.emergencial ? " (emergência)" : ""}`,
      situacao: STATUS[s.status] ?? s.status,
      moeda: s.moeda,
      valor: -s.valor,
    })),
    ...juntar(creditos, (c) => [c.userId, c.tipo, c.origem, c.moeda, +c.criadoEm].join("|")).map((c) => ({
      data: c.criadoEm,
      ...pessoa(c.userId),
      categoria: c.tipo === "BONUS" ? ("Bônus" as const) : ("Rendimento" as const),
      descricao: c.origem,
      situacao: "Creditado",
      moeda: c.moeda,
      valor: c.valor,
    })),
  ];

  return linhas.sort((a, b) => b.data.getTime() - a.data.getTime());
}

export function historicoParaCsv(linhas: LinhaHistorico[]): (string | number)[][] {
  return [
    ["Data", "Investidor", "CPF/CNPJ", "E-mail", "Categoria", "Descrição", "Situação", "Moeda", "Valor"],
    ...linhas.map((l) => [dataBr(l.data), l.nome, l.documento, l.email, l.categoria, l.descricao, l.situacao, l.moeda, l.valor]),
  ];
}

/** PDF do histórico de UM investidor (o geral sai só em CSV: seria um PDF de centenas de páginas). */
export async function historicoParaPdf(
  investidor: { nome: string; documento: string; email: string },
  linhas: LinhaHistorico[],
  descricaoFiltro: string
): Promise<Uint8Array> {
  const pdf = await EscritorPdf.criar();
  pdf.novaPagina();
  pdf.texto(EMPRESA.razaoSocial, { tamanho: 13, negrito: true });
  pdf.texto(`CNPJ ${EMPRESA.cnpj} · Foccus Invest`, { cinza: true });
  pdf.espaco();
  pdf.texto(descricaoFiltro, { tamanho: 12, negrito: true });
  pdf.texto(`${investidor.nome}${investidor.documento ? ` · CPF/CNPJ ${investidor.documento}` : ""}`);
  pdf.texto(`${investidor.email} · emitido em ${dataBr(new Date())} · ${linhas.length} lançamento(s)`, { cinza: true });
  pdf.espaco();
  if (linhas.length === 0) pdf.texto("Nenhum lançamento no período.");
  else
    pdf.tabela(
      [
        { titulo: "Data", largura: 55 },
        { titulo: "Categoria", largura: 62 },
        { titulo: "Descrição", largura: 220 },
        { titulo: "Situação", largura: 98 },
        { titulo: "Valor", largura: 80, direita: true },
      ],
      linhas.map((l) => [dataBr(l.data), l.categoria, l.descricao, l.situacao, dinheiro(l.valor, l.moeda)])
    );
  return pdf.salvar();
}
