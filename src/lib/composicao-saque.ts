/** Quanto de um saque "Total da conta" é cada tipo de saldo. Sem banco: usado também nas telas. */
export type ComposicaoSaque = { capital: number; plr: number; incentivo: number; bonus: number };

const ROTULOS: Record<keyof ComposicaoSaque, string> = {
  capital: "Capital",
  plr: "PLR",
  incentivo: "Incentivo de liderança",
  bonus: "Bônus",
};

/** Lê o campo gravado no saque; null quando não é um saque total. */
export function lerComposicao(valor: unknown): ComposicaoSaque | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;
  const numero = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  return { capital: numero(v.capital), plr: numero(v.plr), incentivo: numero(v.incentivo), bonus: numero(v.bonus) };
}

/** Só as partes com valor, na ordem de exibição. */
export function partesDaComposicao(c: ComposicaoSaque): { rotulo: string; valor: number }[] {
  return (Object.keys(ROTULOS) as (keyof ComposicaoSaque)[])
    .filter((k) => c[k] > 0)
    .map((k) => ({ rotulo: ROTULOS[k], valor: c[k] }));
}

/** Separa um saque em capital, rendimento (PLR + incentivo) e bônus, pros relatórios. */
export function dividirSaque(saque: { tipo: string; valor: number; composicao?: unknown }) {
  const c = saque.tipo === "TOTAL" ? lerComposicao(saque.composicao) : null;
  if (c) return { capital: c.capital, rendimento: Math.round((c.plr + c.incentivo) * 100) / 100, bonus: c.bonus };
  return {
    capital: saque.tipo === "CAPITAL" || saque.tipo === "TOTAL" ? saque.valor : 0,
    rendimento: saque.tipo === "RENDIMENTO" ? saque.valor : 0,
    bonus: saque.tipo === "BONUS" ? saque.valor : 0,
  };
}
