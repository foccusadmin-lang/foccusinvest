import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { calcularSaldos, SALDOS_ZERADOS, type Saldos } from "@/lib/fechamento-anual";
import { anoBrasilia, dataBr, dinheiro, numeroBr, limitesDoAno, EscritorPdf, EMPRESA } from "@/lib/exportacao";
import { lerHistoricoIrt, type HistoricoIrt } from "@/lib/irt";
import {
  ANO_COMBINADO,
  conferirIrt,
  registrosNaFoccus,
  resumirIrt,
  somarValores,
  valoresZerados,
  type ConferenciaIrt,
  type ResumoIrt,
  type Valores,
} from "@/lib/informe-irt";
import { ORIGEM_TRANSFERENCIA_SALDO } from "@/lib/carteira";
import { dividirSaque } from "@/lib/composicao-saque";

export const PRIMEIRO_ANO_INFORME = 2026;

export function anosDeInforme(agora: Date = new Date()): number[] {
  const atual = Math.max(anoBrasilia(agora), PRIMEIRO_ANO_INFORME);
  return Array.from({ length: atual - PRIMEIRO_ANO_INFORME + 1 }, (_, i) => atual - i);
}

export type Informe = {
  userId: string;
  nome: string;
  documento: string;
  email: string;
  ano: number;
  // Valores creditados no ano
  plr: number;
  incentivo: number;
  bonus: number;
  outrosCreditos: number;
  ajustes: number;
  recebidoPorTransferencia: number;
  // Movimentação de capital no ano
  aportes: number;
  aportesUsdt: number;
  saldoMigrado: number;
  reaplicado: number;
  capitalRecebidoPorTransferencia: number;
  // Saques pagos no ano
  saquesCapital: number;
  saquesRendimento: number;
  saquesBonus: number;
  taxas: number;
  /** null = ano encerrado sem fechamento registrado. */
  saldos: Saldos | null;
  /** true = `saldos` é o fechamento de 31/12; false = posição na data de emissão. */
  saldoFechado: boolean;
  /** Valores da Foccus mês a mês (1 a 12). */
  meses: Map<number, Valores>;
  /** Preenchido quando o período do IRT está somado neste informe. */
  irt: ResumoIrt | null;
  /** Há histórico do IRT publicado, mas ele não foi somado (aguarda conferência). */
  irtPendente: boolean;
};

/** Históricos do IRT em HTML de cada investidor. */
async function historicosIrtPorInvestidor(where: { userId?: string; publicado?: boolean }) {
  const docs = await prisma.documentoLegado.findMany({
    where: { formato: "HTML", ...where, userId: where.userId ?? { not: null } },
    select: { userId: true, arquivo: true, informeForcado: true },
  });
  const mapa = new Map<string, { historicos: HistoricoIrt[]; forcado: boolean }>();
  for (const d of docs) {
    const historico = lerHistoricoIrt(Buffer.from(d.arquivo).toString("utf8"));
    if (!historico || !d.userId) continue;
    const atual = mapa.get(d.userId) ?? { historicos: [], forcado: false };
    atual.historicos.push(historico);
    atual.forcado ||= d.informeForcado;
    mapa.set(d.userId, atual);
  }
  return mapa;
}

export type SituacaoIrt = ConferenciaIrt & { forcado: boolean };

/** Pra tela do admin: quem entra no informe combinado, inclusive antes de publicar. */
export async function situacoesIrt(): Promise<Map<string, SituacaoIrt>> {
  const porInvestidor = await historicosIrtPorInvestidor({});
  const ids = [...porInvestidor.keys()];
  const { inicio, fim } = limitesDoAno(ANO_COMBINADO);
  const filtro = { userId: { in: ids }, criadoEm: { gte: inicio, lt: fim } };
  const [aplicacoes, creditos] = await Promise.all([
    prisma.aplicacao.findMany({
      where: { ...filtro, status: { in: ["CONFIRMADA", "SAQUE_SOLICITADO", "RETIRADA"] } },
      select: { userId: true, valor: true, moeda: true, origem: true, status: true, criadoEm: true },
    }),
    prisma.creditoCarteira.findMany({ where: filtro, select: { userId: true, tipo: true, origem: true, valor: true, criadoEm: true } }),
  ]);
  return new Map(
    [...porInvestidor].map(([userId, { historicos, forcado }]) => [
      userId,
      {
        ...conferirIrt(
          resumirIrt(historicos, ANO_COMBINADO, registrosNaFoccus(creditos.filter((c) => c.userId === userId))),
          aplicacoes.filter((a) => a.userId === userId)
        ),
        forcado,
      },
    ])
  );
}

/** Monta o informe do ano-calendário de um investidor (userId) ou de todos que tiveram movimento. */
export async function coletarInformes(filtro: { userId?: string; ano: number }, agora: Date = new Date()): Promise<Informe[]> {
  const { userId, ano } = filtro;
  const { inicio, fim } = limitesDoAno(ano);
  const doUsuario = userId ? { userId } : {};
  const noAno = { criadoEm: { gte: inicio, lt: fim } };
  const anoEmAndamento = ano >= anoBrasilia(agora);

  const [usuarios, aplicacoes, creditos, saques, fechamentos, haFechamento] = await Promise.all([
    prisma.user.findMany({ where: userId ? { id: userId } : {}, select: { id: true, ...selectIdentificacao } }),
    prisma.aplicacao.findMany({
      where: { ...doUsuario, ...noAno, status: { in: ["CONFIRMADA", "SAQUE_SOLICITADO", "RETIRADA"] } },
      select: { userId: true, valor: true, moeda: true, origem: true, status: true, criadoEm: true },
    }),
    prisma.creditoCarteira.findMany({
      where: { ...doUsuario, ...noAno },
      select: { userId: true, valor: true, tipo: true, origem: true, criadoEm: true },
    }),
    prisma.solicitacaoSaque.findMany({
      where: { ...doUsuario, status: "PAGO", criadoEm: { lt: fim } },
      select: { userId: true, valor: true, tipo: true, composicao: true, taxaAntecipacao: true, criadoEm: true, processadoEm: true, pagoEm: true },
    }),
    prisma.saldoAnual.findMany({ where: { ...doUsuario, ano } }),
    prisma.saldoAnual.count({ where: { ano } }),
  ]);

  const saldosAgora = anoEmAndamento ? await calcularSaldos(userId) : null;
  const fechamentoPorUsuario = new Map(fechamentos.map((f) => [f.userId, f]));

  const informes = new Map<string, Informe>();
  const comMovimento = new Set<string>();
  for (const u of usuarios) {
    const fechado = fechamentoPorUsuario.get(u.id);
    const saldos = anoEmAndamento
      ? (saldosAgora!.get(u.id) ?? SALDOS_ZERADOS)
      : haFechamento > 0
        ? (fechado ?? SALDOS_ZERADOS)
        : null;
    if (saldos && (saldos.capital || saldos.capitalUsdt || saldos.rendimento || saldos.bonus || saldos.aReceber)) {
      comMovimento.add(u.id);
    }
    informes.set(u.id, {
      userId: u.id,
      ...identificar(u),
      ano,
      plr: 0,
      incentivo: 0,
      bonus: 0,
      outrosCreditos: 0,
      ajustes: 0,
      recebidoPorTransferencia: 0,
      aportes: 0,
      aportesUsdt: 0,
      saldoMigrado: 0,
      reaplicado: 0,
      capitalRecebidoPorTransferencia: 0,
      saquesCapital: 0,
      saquesRendimento: 0,
      saquesBonus: 0,
      taxas: 0,
      saldos,
      saldoFechado: !anoEmAndamento,
      meses: new Map(),
      irt: null,
      irtPendente: false,
    });
  }

  const somarNoMes = (i: Informe, data: Date, campo: keyof Valores, valor: number) => {
    const mes = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", month: "numeric" }).format(data));
    const doMes = i.meses.get(mes) ?? valoresZerados();
    doMes[campo] += valor;
    i.meses.set(mes, doMes);
  };

  for (const c of creditos) {
    const i = informes.get(c.userId);
    if (!i) continue;
    comMovimento.add(c.userId);
    const somar = (campo: keyof Valores) => somarNoMes(i, c.criadoEm, campo, c.valor);
    if (c.origem.startsWith(ORIGEM_TRANSFERENCIA_SALDO)) {
      i.recebidoPorTransferencia += c.valor;
      somar("recebido");
    } else if (c.origem.startsWith("Ajuste manual")) {
      i.ajustes += c.valor;
      somar("ajustes");
    } else if (c.tipo === "BONUS") {
      i.bonus += c.valor;
      somar("bonus");
    } else if (c.origem.startsWith("Incentivo de liderança")) {
      i.incentivo += c.valor;
      somar("bonus");
    } else if (c.origem.startsWith("PLR ") || c.origem.startsWith("Distribuição ")) {
      i.plr += c.valor;
      somar("rendimentos");
    } else i.outrosCreditos += c.valor;
  }

  for (const a of aplicacoes) {
    const i = informes.get(a.userId);
    if (!i) continue;
    comMovimento.add(a.userId);
    if (a.origem === "NOVA_APLICACAO") {
      if (a.moeda === "USDT") i.aportesUsdt += a.valor;
      else {
        i.aportes += a.valor;
        somarNoMes(i, a.criadoEm, "aportes", a.valor);
      }
    } else if (a.moeda === "USDT") continue;
    else if (a.origem === "MIGRACAO") i.saldoMigrado += a.valor;
    else if (a.origem === "REAPLICACAO" || a.origem === "REAPLICACAO_AUTOMATICA") {
      i.reaplicado += a.valor;
      somarNoMes(i, a.criadoEm, "reaplicado", a.valor);
    } else if (a.origem === "TRANSFERENCIA" || a.origem === "TRANSFERENCIA_ENTRE_USUARIOS") {
      i.capitalRecebidoPorTransferencia += a.valor;
      somarNoMes(i, a.criadoEm, "recebido", a.valor);
    }
  }

  for (const s of saques) {
    const quando = s.pagoEm ?? s.processadoEm ?? s.criadoEm;
    const i = informes.get(s.userId);
    if (!i || quando < inicio || quando >= fim) continue;
    comMovimento.add(s.userId);
    const partes = dividirSaque(s);
    i.saquesCapital += partes.capital;
    i.saquesRendimento += partes.rendimento;
    i.saquesBonus += partes.bonus;
    i.taxas += s.taxaAntecipacao ?? 0;
    somarNoMes(i, quando, "saques", s.valor);
  }

  if (ano === ANO_COMBINADO) {
    // Só documento publicado: é a confirmação do admin de que o arquivo é mesmo daquela pessoa.
    for (const [id, { historicos, forcado }] of await historicosIrtPorInvestidor({ userId, publicado: true })) {
      const i = informes.get(id);
      if (!i) continue;
      const resumo = resumirIrt(historicos, ano, registrosNaFoccus(creditos.filter((c) => c.userId === id)));
      const conferencia = conferirIrt(resumo, aplicacoes.filter((a) => a.userId === id));
      if (conferencia.soma || forcado) i.irt = resumo;
      else i.irtPendente = true;
      comMovimento.add(id);
    }
  }

  return [...informes.values()]
    .filter((i) => userId || comMovimento.has(i.userId))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export function informesParaCsv(informes: Informe[]): (string | number)[][] {
  return [
    [
      "Ano-calendário", "Investidor", "CPF/CNPJ", "E-mail", "PLR creditado", "Incentivo de liderança", "Bônus de indicação",
      "Outros créditos", "Ajustes administrativos", "Recebido por transferência", "Aportes (R$)", "Aportes (USDT)",
      "Saldo migrado", "Reaplicado", "Capital recebido por transferência", "Saques de capital pagos",
      "Saques de rendimento pagos", "Saques de bônus pagos", "Taxas descontadas", "Posição do saldo",
      "Capital", "Capital USDT", "Rendimento disponível", "Bônus disponível", "Saques a receber",
      "Histórico IRT", "IRT: aportes", "IRT: PLR/rendimentos", "IRT: bônus", "IRT: reaplicado", "IRT: saques",
    ],
    ...informes.map((i) => [
      String(i.ano), i.nome, i.documento, i.email, i.plr, i.incentivo, i.bonus, i.outrosCreditos, i.ajustes,
      i.recebidoPorTransferencia, i.aportes, i.aportesUsdt, i.saldoMigrado, i.reaplicado, i.capitalRecebidoPorTransferencia,
      i.saquesCapital, i.saquesRendimento, i.saquesBonus, i.taxas,
      !i.saldos ? "não registrado" : i.saldoFechado ? `31/12/${i.ano}` : `parcial em ${dataBr(new Date())}`,
      ...(i.saldos
        ? [i.saldos.capital, i.saldos.capitalUsdt, i.saldos.rendimento, i.saldos.bonus, i.saldos.aReceber]
        : ["", "", "", "", ""]),
      i.irt ? "somado" : i.irtPendente ? "não somado (conferir)" : "sem documento",
      ...(i.irt
        ? [i.irt.total.aportes, i.irt.total.rendimentos, i.irt.total.bonus, i.irt.total.reaplicado, i.irt.total.saques]
        : ["", "", "", "", ""]),
    ]),
  ];
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Informe que junta IRT e Foccus, dizendo de onde veio cada valor. */
function paginasCombinadas(pdf: EscritorPdf, i: Informe, irt: ResumoIrt, emitidoEm: string) {
  const foccus = somarValores(i.meses.values());
  const total = somarValores([irt.total, foccus]);

  pdf.novaPagina();
  pdf.texto(`Informe de Rendimentos — ano-calendário ${i.ano}`, { tamanho: 15, negrito: true });
  pdf.texto("Histórico integrado: IRT - Invest Right Time (até 30/07/2026) e Foccus Invest (desde então)", { tamanho: 10 });
  if (!i.saldoFechado) pdf.texto(`PARCIAL: ano em andamento, valores até ${emitidoEm}.`, { negrito: true });
  pdf.texto(`Emitido em ${emitidoEm}`, { cinza: true });

  pdf.secao("Fonte pagadora");
  pdf.item("Razão social", EMPRESA.razaoSocial);
  pdf.item("CNPJ", EMPRESA.cnpj);
  pdf.texto(
    "IRT - Invest Right Time (\"Investe Certo\") era o nome do projeto de investimento antes da Foccus Invest. Ele não tinha CNPJ próprio e usava nas transações o CNPJ acima.",
    { tamanho: 8, cinza: true }
  );

  pdf.secao("Beneficiário");
  pdf.item("Nome", i.nome);
  pdf.item("CPF/CNPJ", i.documento || "não informado no cadastro");
  pdf.item("E-mail", i.email);

  pdf.secao(`Resumo de ${i.ano}`);
  const linha = (rotulo: string, campo: keyof Valores) => [
    rotulo,
    numeroBr(irt.total[campo]),
    numeroBr(foccus[campo]),
    numeroBr(total[campo]),
  ];
  const resumo = [
    linha("Aportes confirmados", "aportes"),
    linha("PLR / rendimentos", "rendimentos"),
    linha("Incentivo de liderança e bônus de indicação", "bonus"),
    [
      "Total de rendimentos (PLR + incentivo + bônus)",
      numeroBr(irt.total.rendimentos + irt.total.bonus),
      numeroBr(foccus.rendimentos + foccus.bonus),
      numeroBr(total.rendimentos + total.bonus),
    ],
    linha("Reaplicações em capital", "reaplicado"),
    linha("Saques pagos", "saques"),
    ...(total.recebido ? [linha("Recebido por transferência", "recebido")] : []),
    ...(total.enviado ? [linha("Enviado por transferência", "enviado")] : []),
    ...(total.doacoes ? [linha("Dízimos, ofertas e doações", "doacoes")] : []),
    ...(total.ajustes ? [linha("Ajustes administrativos (não são rendimento)", "ajustes")] : []),
  ];
  pdf.tabela(
    [
      { titulo: "Valores em R$", largura: 230 },
      { titulo: "IRT", largura: 95, direita: true },
      { titulo: "Foccus Invest", largura: 95, direita: true },
      { titulo: "Total", largura: 95, direita: true },
    ],
    resumo,
    [3]
  );
  if (i.aportesUsdt) pdf.item("Aportes confirmados em USDT (Foccus Invest)", dinheiro(i.aportesUsdt, "USDT"));
  if (i.outrosCreditos) pdf.item("Outros créditos (Foccus Invest)", dinheiro(i.outrosCreditos));
  if (i.taxas) pdf.item("Taxas descontadas em saques antecipados (Foccus Invest)", dinheiro(i.taxas));

  pdf.secao("Saldos");
  const s = i.saldos;
  const anterior = irt.disponivelAnterior;
  const naoInformado = "não informado";
  pdf.tabela(
    [
      { titulo: "Valores em R$", largura: 285 },
      { titulo: `31/12/${i.ano - 1}`, largura: 115, direita: true },
      { titulo: i.saldoFechado ? `31/12/${i.ano}` : emitidoEm, largura: 115, direita: true },
    ],
    [
      ["Capital aplicado", numeroBr(irt.capitalAnterior), s ? numeroBr(s.capital) : naoInformado],
      ["Rendimento disponível (não sacado)", anterior === null ? naoInformado : numeroBr(anterior), s ? numeroBr(s.rendimento) : naoInformado],
      ["Bônus disponível", anterior === 0 ? numeroBr(0) : naoInformado, s ? numeroBr(s.bonus) : naoInformado],
      [
        "Saldo total",
        anterior === null ? naoInformado : numeroBr(irt.capitalAnterior + anterior),
        s ? numeroBr(s.capital + s.rendimento + s.bonus) : naoInformado,
      ],
    ],
    [3]
  );
  if (s?.capitalUsdt) pdf.item("Capital aplicado em USDT", dinheiro(s.capitalUsdt, "USDT"));
  if (s?.aReceber) pdf.item("Saques aprovados ou em análise, ainda não pagos", dinheiro(s.aReceber));

  pdf.secao("Movimentação mês a mês");
  const celulas = (v: Valores) => [v.aportes, v.rendimentos, v.bonus, v.reaplicado, v.saques].map(numeroBr);
  const temValor = (v: Valores) => v.aportes || v.rendimentos || v.bonus || v.reaplicado || v.saques;
  const linhas: string[][] = [];
  for (let mes = 1; mes <= 12; mes++) {
    for (const [origem, valores] of [["IRT", irt.meses.get(mes)], ["Foccus", i.meses.get(mes)]] as const) {
      if (valores && temValor(valores)) linhas.push([`${MESES[mes - 1]}/${i.ano}`, origem, ...celulas(valores)]);
    }
  }
  const primeiroTotal = linhas.length;
  linhas.push(["Subtotal", "IRT", ...celulas(irt.total)]);
  linhas.push(["Subtotal", "Foccus", ...celulas(foccus)]);
  linhas.push(["Total", "", ...celulas(total)]);
  pdf.tabela(
    [
      { titulo: "Mês", largura: 62 },
      { titulo: "Origem", largura: 48 },
      { titulo: "Aportes", largura: 80, direita: true },
      { titulo: "PLR", largura: 80, direita: true },
      { titulo: "Incent./bônus", largura: 80, direita: true },
      { titulo: "Reaplicado", largura: 85, direita: true },
      { titulo: "Saques", largura: 80, direita: true },
    ],
    linhas,
    [primeiroTotal, primeiroTotal + 1, primeiroTotal + 2]
  );

  pdf.espaco(12);
  if (irt.diasDaFoccus.length) {
    pdf.texto(
      `Registros de ${irt.diasDaFoccus.join(" e ")} existem nos dois sistemas: vale o lançamento da Foccus Invest, e o do IRT não é somado.`,
      { tamanho: 8, cinza: true }
    );
  }
  if (irt.redefiniuSaldo) {
    pdf.texto(
      "No IRT houve redefinição de saldo pela administração em " + i.ano + "; ela não entra nas somas. Veja os detalhes no histórico do IRT.",
      { tamanho: 8, negrito: true }
    );
  }
  pdf.texto(
    "IRT: valores lidos do histórico gerado pelo sistema anterior. O PLR soma os lançamentos diários, individuais e liberados automaticamente; a liberação posterior dos mesmos valores não é somada de novo. O saldo que veio do IRT para a Foccus Invest não é contado como novo aporte nem como novo rendimento.",
    { tamanho: 8, cinza: true }
  );
  pdf.texto(
    "A classificação de cada valor na declaração de Imposto de Renda (tributável, isento ou outra) deve ser confirmada com um contador.",
    { tamanho: 8, cinza: true }
  );
}

/** PDF do informe: uma página (ou mais) por investidor. */
export async function informesParaPdf(informes: Informe[]): Promise<Uint8Array> {
  const pdf = await EscritorPdf.criar();
  const emitidoEm = dataBr(new Date());
  if (informes.length === 0) {
    pdf.novaPagina();
    pdf.texto("Nenhum investidor com movimento no período.");
  }
  for (const i of informes) {
    if (i.irt) {
      paginasCombinadas(pdf, i, i.irt, emitidoEm);
      continue;
    }
    pdf.novaPagina();
    pdf.texto(`Informe de Rendimentos — ano-calendário ${i.ano}`, { tamanho: 15, negrito: true });
    if (!i.saldoFechado) pdf.texto(`PARCIAL: ano em andamento, valores até ${emitidoEm}.`, { negrito: true });
    pdf.texto(`Emitido em ${emitidoEm}`, { cinza: true });

    pdf.secao("Fonte pagadora");
    pdf.item("Razão social", EMPRESA.razaoSocial);
    pdf.item("CNPJ", EMPRESA.cnpj);

    pdf.secao("Beneficiário");
    pdf.item("Nome", i.nome);
    pdf.item("CPF/CNPJ", i.documento || "não informado no cadastro");
    pdf.item("E-mail", i.email);

    pdf.secao(`Valores creditados em ${i.ano}`);
    pdf.item("PLR / rendimento distribuído", dinheiro(i.plr));
    pdf.item("Incentivo de liderança", dinheiro(i.incentivo));
    pdf.item("Bônus de indicação", dinheiro(i.bonus));
    pdf.item("Total (PLR + incentivo + bônus)", dinheiro(i.plr + i.incentivo + i.bonus), true);
    if (i.outrosCreditos) pdf.item("Outros créditos", dinheiro(i.outrosCreditos));
    if (i.ajustes) pdf.item("Ajustes administrativos de saldo (não somados acima)", dinheiro(i.ajustes));
    if (i.recebidoPorTransferencia) {
      pdf.item("PLR/bônus recebido por transferência de outro investidor (não somado acima)", dinheiro(i.recebidoPorTransferencia));
    }

    pdf.secao(`Capital movimentado em ${i.ano}`);
    pdf.item("Aportes confirmados", dinheiro(i.aportes));
    if (i.aportesUsdt) pdf.item("Aportes confirmados em USDT", dinheiro(i.aportesUsdt, "USDT"));
    if (i.saldoMigrado) pdf.item("Saldo trazido do sistema anterior (migração)", dinheiro(i.saldoMigrado));
    if (i.reaplicado) pdf.item("Rendimentos/bônus reaplicados em capital", dinheiro(i.reaplicado));
    if (i.capitalRecebidoPorTransferencia) {
      pdf.item("Capital recebido por transferência de outro investidor", dinheiro(i.capitalRecebidoPorTransferencia));
    }

    pdf.secao(`Saques pagos em ${i.ano}`);
    pdf.item("Saques de capital", dinheiro(i.saquesCapital));
    pdf.item("Saques de rendimento", dinheiro(i.saquesRendimento));
    if (i.saquesBonus) pdf.item("Saques de bônus", dinheiro(i.saquesBonus));
    if (i.taxas) pdf.item("Taxas descontadas em saques antecipados", dinheiro(i.taxas));

    pdf.secao(i.saldoFechado ? `Saldos em 31/12/${i.ano}` : `Saldos em ${emitidoEm} (posição parcial)`);
    if (!i.saldos) {
      pdf.texto("O saldo desta data não foi registrado pela plataforma. Solicite à administração.");
    } else {
      pdf.item("Capital aplicado", dinheiro(i.saldos.capital));
      if (i.saldos.capitalUsdt) pdf.item("Capital aplicado em USDT", dinheiro(i.saldos.capitalUsdt, "USDT"));
      pdf.item("Rendimento disponível (não sacado)", dinheiro(i.saldos.rendimento));
      pdf.item("Bônus disponível", dinheiro(i.saldos.bonus));
      if (i.saldos.aReceber) pdf.item("Saques aprovados ou em análise, ainda não pagos", dinheiro(i.saldos.aReceber));
    }

    pdf.espaco(16);
    if (i.irtPendente) {
      pdf.texto(
        "ATENÇÃO: existe um histórico do sistema anterior (IRT) no seu cadastro que ainda não foi somado a este informe, porque aguarda conferência da administração. Baixe-o na tela Histórico.",
        { tamanho: 9, negrito: true }
      );
      pdf.espaco();
    } else if (i.ano <= 2026) {
      pdf.texto(
        "ATENÇÃO: este informe considera somente as movimentações registradas na Foccus Invest (a partir de julho de 2026). Quem tinha conta no sistema anterior (IRT) deve considerar também o histórico daquele sistema, de 28/07/2025 a 30/07/2026.",
        { tamanho: 9, negrito: true }
      );
      pdf.espaco();
    }
    pdf.texto(
      "Documento gerado a partir dos registros da plataforma Foccus Invest. A classificação de cada valor na declaração de Imposto de Renda (tributável, isento ou outra) deve ser confirmada com um contador.",
      { tamanho: 8, cinza: true }
    );
  }
  return pdf.salvar();
}
