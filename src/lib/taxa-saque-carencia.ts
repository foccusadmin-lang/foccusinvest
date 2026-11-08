import type { TxClient } from "@/lib/carteira";
import { arredondarParaCentavos } from "@/lib/valor-centavos";

/** Taxa de antecipação de carência: 15% DESCONTADOS do valor digitado. O valor digitado é o que
 *  sai do capital do cliente; a taxa é 15% dele e o Pix paga o restante. Ex: R$ 500,00 digitados →
 *  taxa de R$ 75,00, saem R$ 500,00 do capital e o Pix é de R$ 425,00. Usada no saque assistido do
 *  admin (restrito/usuarios) e no saque de emergência self-service (lib/emergencia.ts). */
export const TAXA_SAQUE_CARENCIA = 0.15;

export type SaqueCarencia = {
  /** O que sai do capital do cliente (o valor digitado). */
  valorBruto: number;
  taxa: number;
  /** O que o cliente recebe no Pix (bruto - taxa). */
  valorLiquido: number;
};

export function calcularSaqueCarencia(valorDigitado: number): SaqueCarencia {
  const bruto = arredondarParaCentavos(valorDigitado);
  const taxa = arredondarParaCentavos(bruto * TAXA_SAQUE_CARENCIA);
  return { valorBruto: bruto, taxa, valorLiquido: arredondarParaCentavos(bruto - taxa) };
}

export const EMAIL_ADMINISTRADORA = "foccusadmin@gmail.com";

const EPSILON = 0.005;

/** Os 15% retidos viram fundo de caixa do sistema: creditados como RENDIMENTO na conta da Foccus
 *  Administradora, com rastro (no `origem`) de qual investidor gerou a taxa. */
export async function creditarTaxaSaqueCarencia(
  tx: TxClient,
  investidorNome: string,
  taxaAntecipacao: number
): Promise<void> {
  if (taxaAntecipacao <= EPSILON) return;
  const administradora = await tx.user.findFirst({ where: { email: EMAIL_ADMINISTRADORA } });
  if (!administradora) return;
  await tx.creditoCarteira.create({
    data: {
      userId: administradora.id,
      tipo: "RENDIMENTO",
      valor: taxaAntecipacao,
      moeda: "BRL",
      origem: `Taxa de saque de carência — ${investidorNome}`,
    },
  });
}
