import { dividirSaque } from "@/lib/composicao-saque";

export type SaqueParaTotais = { tipo: "CAPITAL" | "RENDIMENTO" | "BONUS" | "TOTAL"; valor: number; composicao?: unknown };

export type TotaisSaque = {
  rendimento: number;
  capital: number;
  geral: number;
  quantidade: number;
};

/** Totais exibidos no topo da tela de Solicitações de Saque — Bônus entra junto de
 *  "rendimento solicitado" (mesma família de crédito: RENDIMENTO/BONUS vêm de CreditoCarteira,
 *  CAPITAL vem de Aplicacao), nunca misturado com capital. */
export function calcularTotaisSaque(saques: SaqueParaTotais[]): TotaisSaque {
  const partes = saques.map(dividirSaque);
  const rendimento = partes.reduce((acc, p) => acc + p.rendimento + p.bonus, 0);
  const capital = partes.reduce((acc, p) => acc + p.capital, 0);
  return { rendimento, capital, geral: rendimento + capital, quantidade: saques.length };
}
