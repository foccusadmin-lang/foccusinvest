"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { transferirSaldoEntreUsuarios, SaldoInsuficienteError } from "@/lib/carteira";
import { buscarDestinatarios, mascararEmail, type DestinatarioEncontrado } from "@/lib/busca-destinatario";
import { usuarioTemServicoAtivo } from "@/lib/servicos-contratacao";
import { transacaoComRetentativa } from "@/lib/transacao";
import { arredondarParaCentavos } from "@/lib/valor-centavos";
import { formatMoeda } from "@/lib/format";

export type TransferenciaInvestidorState = { error?: string; sucesso?: string } | undefined;

const TIPOS = ["CAPITAL", "RENDIMENTO", "BONUS"] as const;
type Tipo = (typeof TIPOS)[number];
const ROTULO: Record<Tipo, string> = { CAPITAL: "capital", RENDIMENTO: "rendimento (PLR)", BONUS: "bônus" };

function parseValor(raw: FormDataEntryValue | null): number {
  const texto = String(raw ?? "").trim().replace(/\./g, "").replace(",", ".");
  return Number(texto);
}

/** Confere sessão, cadastro verificado e o serviço "Transferência entre usuários" ATIVO — sempre
 *  no servidor, não só escondendo o botão. */
async function exigirServicoDeTransferencia(): Promise<{ userId: string } | { error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Não autenticado." };
  if (session.user.statusCadastro !== "APROVADO") {
    return { error: "Você precisa ter o cadastro verificado pelo administrador pra transferir saldo." };
  }
  const ativo = await usuarioTemServicoAtivo(session.user.id, "TRANSFERENCIA_USUARIOS");
  if (!ativo) {
    return { error: "Contrate o serviço \"Transferência entre usuários\" em Pacotes de Serviços pra usar essa opção." };
  }
  return { userId: session.user.id };
}

/** Busca o investidor de destino por nome, e-mail, ID, CPF/CNPJ ou chave Pix. */
export async function buscarDestinoTransferencia(
  termo: string
): Promise<{ error?: string; resultados?: DestinatarioEncontrado[] }> {
  const acesso = await exigirServicoDeTransferencia();
  if ("error" in acesso) return { error: acesso.error };
  const texto = String(termo ?? "").trim();
  if (texto.length < 3) return { error: "Digite pelo menos 3 caracteres." };
  const resultados = await buscarDestinatarios(acesso.userId, texto);
  return { resultados };
}

/** Transferência feita pelo próprio investidor: capital (só o já liberado), rendimento (PLR) e/ou
 *  bônus (só o próprio, nunca o que recebeu por transferência) — qualquer combinação, parcial ou
 *  total, numa transação única. O que chega no destino segue as regras de saldo transferido:
 *  PLR/bônus não é sacável e a reaplicação tem carência de 120 dias. */
export async function transferirParaInvestidor(
  _prev: TransferenciaInvestidorState,
  formData: FormData
): Promise<TransferenciaInvestidorState> {
  const acesso = await exigirServicoDeTransferencia();
  if ("error" in acesso) return { error: acesso.error };
  const origemUserId = acesso.userId;

  const destinoUserId = String(formData.get("destinoUserId") ?? "").trim();
  const tiposSelecionados = formData.getAll("tipos").map(String);
  if (!destinoUserId) return { error: "Busque e selecione o investidor de destino." };
  if (destinoUserId === origemUserId) return { error: "Você não pode transferir pra você mesmo." };
  if (tiposSelecionados.length === 0) {
    return { error: "Selecione o que transferir: capital, rendimento, bônus ou os três." };
  }

  const valores = { capital: 0, rendimento: 0, bonus: 0 };
  for (const tipo of tiposSelecionados) {
    if (!(TIPOS as readonly string[]).includes(tipo)) return { error: "Tipo de saldo inválido." };
    const valor = arredondarParaCentavos(parseValor(formData.get(`valor_${tipo}`)));
    if (!valor || valor < 0.01 || Number.isNaN(valor)) {
      return { error: `Informe um valor válido para ${ROTULO[tipo as Tipo]}.` };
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
    prisma.user.findUnique({
      where: { id: destinoUserId },
      select: { email: true, name: true, statusCadastro: true, perfil: true },
    }),
  ]);
  if (!origem) return { error: "Conta de origem não encontrada." };
  if (!destino || destino.statusCadastro !== "APROVADO" || (destino.perfil !== "USUARIO" && destino.perfil !== "LIDER")) {
    return { error: "O destinatário não foi encontrado ou não está ativo." };
  }

  const nomeOrigem = origem.pessoaFisica?.nomeCompleto ?? origem.pessoaJuridica?.razaoSocial ?? origem.name ?? origem.email;

  try {
    await transacaoComRetentativa((tx) =>
      transferirSaldoEntreUsuarios(tx, origemUserId, destinoUserId, valores, nomeOrigem, { porInvestidor: true })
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
      userId: origemUserId,
      acao: "transferir_saldo_entre_usuarios",
      detalhes: `Feita pelo investidor | De ${origem.email} para ${destino.email} | ${resumo}`,
    },
  });

  revalidatePath("/painel");
  revalidatePath("/painel/historico");
  revalidatePath("/restrito/usuarios");
  revalidatePath("/restrito/painel");

  const nomeDestino = destino.name ?? mascararEmail(destino.email);
  return { sucesso: `${resumo} transferidos para ${nomeDestino}.` };
}
