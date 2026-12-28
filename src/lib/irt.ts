/** Leitura do "Histórico Completo de Movimentações" gerado em HTML pelo sistema anterior (IRT). */

export type LinhaIrt = { dataHora: string; tipo: string; valor: string; status: string; descricao: string };

export type HistoricoIrt = {
  nome: string | null;
  login: string | null;
  geradoEm: string | null;
  linhas: LinhaIrt[];
  periodoInicio: Date | null;
  periodoFim: Date | null;
};

function texto(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function paraData(dataHora: string): Date | null {
  const m = dataHora.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00-03:00`) : null;
}

/** Devolve null se o arquivo não for um histórico do IRT inteiro — inclusive quando o número de
 *  linhas lidas não bate com o "Total de Registros" declarado (arquivo cortado ou alterado). */
export function lerHistoricoIrt(html: string): HistoricoIrt | null {
  if (!html.includes("Invest Right Time")) return null;
  const celulas = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((linha) => [...linha[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => texto(c[1])))
    .filter((c) => c.length >= 6);
  const declarado = html.match(/Total de Registros:<\/strong>\s*(\d+)/);
  if (celulas.length === 0 || (declarado && Number(declarado[1]) !== celulas.length)) return null;

  const usuario = celulas[0][1].match(/^(.*?)\s*\(([^()]+)\)$/);
  const datas = celulas.map((c) => paraData(c[0])).filter((d): d is Date => d !== null);
  datas.sort((a, b) => a.getTime() - b.getTime());

  return {
    nome: (usuario?.[1] ?? celulas[0][1]) || null,
    login: usuario?.[2] ?? null,
    geradoEm: html.match(/Data de Geração:<\/strong>\s*([^<]+)/)?.[1].trim() ?? null,
    linhas: celulas.map((c) => ({ dataHora: c[0], tipo: c[2], valor: c[3], status: c[4], descricao: c[5] })),
    periodoInicio: datas[0] ?? null,
    periodoFim: datas.at(-1) ?? null,
  };
}

const ROTULOS: Record<string, string> = {
  plr_release: "PLR liberado",
  plr_daily_released: "PLR diário liberado",
  application_approved: "Aplicação aprovada",
  withdrawal_approved: "Saque aprovado",
  emergency_withdrawal: "Saque de emergência",
  referral_bonus_first: "Bônus 1ª indicação",
  referral_change: "Troca de indicador",
  admin_adjust_principal: "Ajuste de capital",
  admin_adjust_returns: "Ajuste de rendimento",
  admin_adjust_bonus: "Ajuste de bônus",
  balance_adjust_principal: "Ajuste de capital",
  balance_adjust_returns: "Ajuste de rendimento",
};

export function rotuloTipoIrt(tipo: string): string {
  return ROTULOS[tipo] ?? tipo;
}
