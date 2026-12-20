"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { transferirSaldoEntreUsuarios, SaldoInsuficienteError } from "@/lib/carteira";
import { transacaoComRetentativa } from "@/lib/transacao";
import { arredondarParaCentavos } from "@/lib/valor-centavos";
import { formatMoeda } from "@/lib/format";

export type TransferenciaState = { error?: string; sucesso?: string } | undefined;

const TIPOS = ["CAPITAL", "RENDIMENTO", "BONUS"] as const;
const ROTULO: Record<(typeof TIPOS)[number], string> = {
  CAPITAL: "capital",
  RENDIMENTO: "rendimento (PLR)",
  BONUS: "bônus",
};

function parseValor(raw: FormDataEntryValue | null): number {
  const texto = String(raw ?? "").trim().replace(/\./g, "").replace(",", ".");
  return Number(texto);
}

/** Transfere capital, rendimento (PLR) e/ou bônus de um investidor pra outro — qualquer
 *  combinação, parcial ou total de cada um, numa transação única (ou tudo passa, ou nada). */
export async function transferirSaldo(
  _prevState: TransferenciaState,
  formData: FormData
): Promise<TransferenciaState> {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return { error: "Acesso negado." };

  const origemUserId = String(formData.get("origemUserId") ?? "").trim();
  const destinoUserId = String(formData.get("destinoUserId") ?? "").trim();
  const tiposSelecionados = formData.getAll("tipos").map(String);

  if (!origemUserId || !destinoUserId) {
    return { error: "Selecione o investidor de origem e o de destino." };
  }
  if (origemUserId === destinoUserId) {
    return { error: "A origem e o destino não podem ser o mesmo investidor." };
  }
  if (tiposSelecionados.length === 0) {
    return { error: "Selecione o que transferir: capital, rendimento, bônus ou os três." };
  }

  const valores = { capital: 0, rendimento: 0, bonus: 0 };
  for (const tipo of tiposSelecionados) {
    if (!(TIPOS as readonly string[]).includes(tipo)) return { error: "Tipo de saldo inválido." };
    const valor = arredondarParaCentavos(parseValor(formData.get(`valor_${tipo}`)));
    if (!valor || valor < 0.01 || Number.isNaN(valor)) {
      return { error: `Informe um valor válido para ${ROTULO[tipo as (typeof TIPOS)[number]]}.` };
    }
    if (tipo === "CAPITAL") valores.capital = valor;
    else if (tipo === "RENDIMENTO") valores.rendimento = valor;
    else valores.bonus = valor;
  }

  const [origem, destino] = await Promise.all([
    prisma.user.findUnique({
      where: { id: origemUserId },
      include: { pessoaFisica: true, pessoaJuridica: true },
    }),
    prisma.user.findUnique({ where: { id: destinoUserId }, select: { email: true, statusCadastro: true } }),
  ]);
  if (!origem || origem.statusCadastro !== "APROVADO") {
    return { error: "Investidor de origem inválido ou não está mais ativo." };
  }
  if (!destino || destino.statusCadastro !== "APROVADO") {
    return { error: "Investidor de destino inválido ou não está mais ativo." };
  }

  const nomeOrigem = origem.pessoaFisica?.nomeCompleto ?? origem.pessoaJuridica?.razaoSocial ?? origem.name ?? origem.email;

  try {
    await transacaoComRetentativa((tx) =>
      transferirSaldoEntreUsuarios(tx, origemUserId, destinoUserId, valores, nomeOrigem)
    );
  } catch (e) {
    if (e instanceof SaldoInsuficienteError) return { error: e.message };
    if (e instanceof Error) return { error: e.message };
    throw e;
  }

  const partes = [
    valores.capital > 0 && `${formatMoeda(valores.capital)} de capital`,
    valores.rendimento > 0 && `${formatMoeda(valores.rendimento)} de rendimento (PLR)`,
    valores.bonus > 0 && `${formatMoeda(valores.bonus)} de bônus`,
  ].filter(Boolean) as string[];
  const resumo = partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}` : partes[0];

  await prisma.logAuditoria.create({
    data: {
      userId: session.user.id,
      acao: "transferir_saldo_entre_usuarios",
      detalhes: `De ${origem.email} para ${destino.email} | ${resumo}`,
    },
  });

  revalidatePath("/restrito/transferencia");
  revalidatePath("/restrito/usuarios");
  revalidatePath("/restrito/painel");
  revalidatePath("/restrito/historico");
  revalidatePath("/painel");
  revalidatePath("/painel/historico");

  return { sucesso: `${resumo} transferidos de ${origem.email} para ${destino.email}.` };
}
