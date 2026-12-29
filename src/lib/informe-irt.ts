/** Parte do Informe de Rendimentos que vem do sistema anterior (IRT): leitura dos lançamentos do
 *  histórico e conferência com o que entrou na Foccus Invest. Só cálculo, sem banco. */
import type { HistoricoIrt, LinhaIrt } from "@/lib/irt";

export const ANO_COMBINADO = 2026;

export type Valores = {
  aportes: number;
  rendimentos: number;
  bonus: number;
  reaplicado: number;
  saques: number;
  recebido: number;
  enviado: number;
  doacoes: number;
  ajustes: number;
};

export const CAMPOS: (keyof Valores)[] = [
  "aportes", "rendimentos", "bonus", "reaplicado", "saques", "recebido", "enviado", "doacoes", "ajustes",
];

export const valoresZerados = (): Valores => ({
  aportes: 0, rendimentos: 0, bonus: 0, reaplicado: 0, saques: 0, recebido: 0, enviado: 0, doacoes: 0, ajustes: 0,
});

export function somarValores(lista: Iterable<Valores>): Valores {
  const total = valoresZerados();
  for (const v of lista) for (const campo of CAMPOS) total[campo] += v[campo];
  for (const campo of CAMPOS) total[campo] = Math.round(total[campo] * 100) / 100;
  return total;
}

export type ResumoIrt = {
  /** Meses (1 a 12) do ano com algum valor. */
  meses: Map<number, Valores>;
  total: Valores;
  /** Capital ao fim do histórico: é o que se compara com o que entrou na Foccus. */
  capitalFinal: number;
  /** Posição em 31/12 do ano anterior. */
  capitalAnterior: number;
  /** null = houve saque, ajuste ou transferência antes, e o arquivo não diz de qual saldo saiu. */
  disponivelAnterior: number | null;
  /** Houve "Definição para X" no ano: substitui o saldo, então não dá pra somar como valor. */
  redefiniuSaldo: boolean;
  /** Dias em que o PLR ou bônus do IRT foi deixado de fora por também estar na Foccus. */
  diasDaFoccus: string[];
};

// Fim do período em que o IRT ainda rodava: dali em diante só existe a Foccus.
const FIM_DO_IRT = new Date("2026-07-31T00:00:00-03:00");

type CreditoFoccus = { tipo: string; origem: string; valor: number; criadoEm: Date };

/** O que a Foccus já registrou enquanto o IRT ainda rodava (29 e 30/07/2026). Nesses casos vale o
 *  lançamento da Foccus, e o do IRT não é somado. */
export function registrosNaFoccus(creditos: CreditoFoccus[]) {
  const diasPlr = new Set<string>();
  const bonus = new Map<string, number>(); // "dd/mm/aaaa|centavos" -> quantidade
  for (const c of creditos) {
    if (c.criadoEm >= FIM_DO_IRT) continue;
    const dia = c.criadoEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    if (/^(PLR |Distribuição )/.test(c.origem)) diasPlr.add(dia);
    else if (c.tipo === "BONUS" && c.origem.startsWith("Indicação")) {
      const chave = `${dia}|${Math.round(c.valor * 100)}`;
      bonus.set(chave, (bonus.get(chave) ?? 0) + 1);
    }
  }
  return { diasPlr, bonus };
}

function centavos(valor: string): number {
  return Math.round(Number(valor.replace(/[^\d,]/g, "").replace(",", ".")) * 100) || 0;
}

/** "30/07/2026, 15:10:39" -> "20260730151039", que ordena como texto. */
function chaveDeData(dataHora: string): string {
  const m = dataHora.match(/(\d{2})\/(\d{2})\/(\d{4})\D*(\d{2})?:?(\d{2})?:?(\d{2})?/);
  return m ? `${m[3]}${m[2]}${m[1]}${m[4] ?? "00"}${m[5] ?? "00"}${m[6] ?? "00"}` : "";
}

/** Em qual coluna do informe o lançamento entra. null = não entra em nenhuma: "plr_release" é a
 *  liberação do mesmo dinheiro já contado em "PLR Diário" (somar os dois contaria em dobro). */
function coluna(l: LinhaIrt): keyof Valores | null {
  switch (l.tipo) {
    case "application_approved":
      return "aportes";
    case "Aplicações":
      return /rejeitad/i.test(l.descricao) ? null : "aportes";
    case "PLR Diário":
    case "plr_daily_released":
      return "rendimentos";
    case "Bônus de Indicação":
    case "referral_bonus_first":
      return "bonus";
    case "Reaplicações":
      return "reaplicado";
    case "withdrawal_approved":
    case "emergency_withdrawal":
      return "saques";
    case "Transferência Recebida":
      return "recebido";
    case "Transferência Enviada":
      return "enviado";
    case "Dízimos, Ofertas e Doações":
      return "doacoes";
    case "admin_adjust_principal":
    case "admin_adjust_returns":
    case "admin_adjust_bonus":
    case "balance_adjust_principal":
    case "balance_adjust_returns":
      return "ajustes";
    default:
      return null;
  }
}

/** Efeito do lançamento sobre o capital aplicado (em centavos). */
function novoCapital(capital: number, l: LinhaIrt, v: number): number {
  const c = coluna(l);
  if (c === "aportes" || c === "reaplicado" || c === "recebido") return capital + v;
  if (c === "enviado") return capital - v;
  if (l.tipo === "emergency_withdrawal" && /Capital Principal/i.test(l.descricao)) return capital - v;
  if (l.tipo === "admin_adjust_principal" || l.tipo === "balance_adjust_principal") {
    return /defini|set de/i.test(l.descricao) ? v : capital + v;
  }
  return capital;
}

/** Resume os históricos de um investidor. Do mesmo login do IRT vale só o arquivo mais completo,
 *  pra uma exportação repetida não contar duas vezes; logins diferentes se somam. */
export function resumirIrt(
  historicos: HistoricoIrt[],
  ano: number,
  naFoccus: ReturnType<typeof registrosNaFoccus> = registrosNaFoccus([])
): ResumoIrt {
  const bonusNaFoccus = new Map(naFoccus.bonus);
  const diasDaFoccus = new Set<string>();
  const porLogin = new Map<string, HistoricoIrt>();
  for (const h of historicos) {
    const chave = h.login ?? h.nome ?? "";
    if (h.linhas.length > (porLogin.get(chave)?.linhas.length ?? 0)) porLogin.set(chave, h);
  }
  const linhas = [...porLogin.values()]
    // o arquivo vem do mais novo pro mais antigo
    .flatMap((h) => [...h.linhas].reverse())
    .map((l) => ({ l, chave: chaveDeData(l.dataHora) }))
    .sort((a, b) => a.chave.localeCompare(b.chave));

  const meses = new Map<number, Record<keyof Valores, number>>();
  let capital = 0;
  let capitalAnterior = 0;
  let disponivel = 0;
  let disponivelIncerto = false;
  let redefiniuSaldo = false;

  for (const { l, chave } of linhas) {
    const v = centavos(l.valor);
    const c = coluna(l);
    const anoDaLinha = Number(chave.slice(0, 4));
    capital = novoCapital(capital, l, v);
    if (anoDaLinha < ano) {
      capitalAnterior = capital;
      if (c === "rendimentos" || c === "bonus") disponivel += v;
      else if (c === "reaplicado") disponivel -= v;
      else if (c === "saques" || c === "enviado" || c === "recebido" || (c === "ajustes" && !/principal/.test(l.tipo))) {
        disponivelIncerto = true;
      }
    } else if (anoDaLinha === ano && c) {
      const dia = l.dataHora.slice(0, 10);
      if (c === "rendimentos" && naFoccus.diasPlr.has(dia)) {
        diasDaFoccus.add(dia);
        continue;
      }
      const restantes = c === "bonus" ? (bonusNaFoccus.get(`${dia}|${v}`) ?? 0) : 0;
      if (restantes > 0) {
        bonusNaFoccus.set(`${dia}|${v}`, restantes - 1);
        diasDaFoccus.add(dia);
        continue;
      }
      if (c === "ajustes" && /defini|set de/i.test(l.descricao)) {
        redefiniuSaldo = true;
        continue;
      }
      const mes = Number(chave.slice(4, 6));
      const doMes = meses.get(mes) ?? valoresZerados();
      doMes[c] += v;
      meses.set(mes, doMes);
    }
  }

  const emReais = new Map(
    [...meses].map(([mes, v]) => [mes, Object.fromEntries(CAMPOS.map((c) => [c, v[c] / 100])) as Valores])
  );
  return {
    meses: emReais,
    total: somarValores(emReais.values()),
    capitalFinal: capital / 100,
    capitalAnterior: capitalAnterior / 100,
    disponivelAnterior: disponivelIncerto || disponivel < 0 ? null : disponivel / 100,
    redefiniuSaldo,
    diasDaFoccus: [...diasDaFoccus].sort(),
  };
}

export type ConferenciaIrt = {
  /** Entra no informe sem o admin precisar mandar. */
  soma: boolean;
  capitalIrt: number;
  capitalFoccus: number;
  /** Por que não entra. */
  motivo: string | null;
  /** Diferença que vale olhar, mas não impede o registro. */
  aviso: string | null;
};

type AplicacaoFoccus = { valor: number; origem: string; moeda: string; status: string; criadoEm: Date };

// Até quando um lançamento manual de capital é considerado parte da migração.
const FIM_DA_MIGRACAO = ["2026-09-01T00:00:00-03:00", "2026-10-01T00:00:00-03:00"].map((d) => new Date(d));

/** O IRT é registro de histórico: nunca soma capital. O capital dele já está na Foccus como ajuste
 *  administrativo, então a diferença entre os dois só é avisada. O que segura o informe é o risco de
 *  o mesmo capital aparecer duas vezes como aporte. */
export function conferirIrt(resumo: ResumoIrt, aplicacoes: AplicacaoFoccus[]): ConferenciaIrt {
  const migradas = aplicacoes.filter((a) => a.moeda === "BRL" && (a.origem === "AJUSTE_ADMIN" || a.origem === "MIGRACAO"));
  // Um ajuste desfeito e relançado fica como RETIRADA: sem tirá-lo, o capital pareceria dobrado.
  // Mas RETIRADA também pode ser saque de verdade, então as duas contas são tentadas.
  const totais = [migradas.filter((a) => a.status !== "RETIRADA"), migradas].flatMap((lista) =>
    FIM_DA_MIGRACAO.map(
      (fim) => Math.round(lista.filter((a) => a.criadoEm < fim).reduce((s, a) => s + a.valor, 0) * 100) / 100
    )
  );
  const igual = totais.find((t) => Math.abs(t - resumo.capitalFinal) <= 1);
  // O capital do IRT já entrou como ajuste; o mesmo valor de novo como "nova aplicação" pode ser o
  // capital lançado duas vezes, e o informe somaria os dois como aporte.
  const aplicacaoRepetida =
    resumo.capitalFinal > 0 &&
    aplicacoes.some(
      (a) =>
        a.moeda === "BRL" &&
        a.origem === "NOVA_APLICACAO" &&
        a.criadoEm < FIM_DA_MIGRACAO[1] &&
        Math.abs(a.valor - resumo.capitalFinal) <= 1
    );
  const motivo = aplicacaoRepetida ? "há nova aplicação de valor igual ao capital do IRT" : null;
  return {
    soma: motivo === null,
    capitalIrt: resumo.capitalFinal,
    capitalFoccus: igual ?? totais[0],
    motivo,
    aviso: igual === undefined ? "o capital lançado na Foccus é diferente" : null,
  };
}
