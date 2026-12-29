"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { receberCadastroIrt, receberDocumentoIrt, type ResultadoEnvio } from "@/lib/documentos-irt";

async function exigirAdmin(): Promise<string> {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") throw new Error("Acesso negado.");
  return session.user.id;
}

async function auditar(adminId: string, acao: string, detalhes: string) {
  await prisma.logAuditoria.create({ data: { userId: adminId, acao, detalhes } });
}

function atualizarTelas() {
  revalidatePath("/restrito/documentos-irt");
  revalidatePath("/painel/historico");
}

/** Um arquivo por chamada: a tela envia a pasta inteira em sequência, sem estourar o limite de
 *  tamanho de uma requisição. */
export async function enviarDocumentoIrt(formData: FormData): Promise<ResultadoEnvio> {
  const adminId = await exigirAdmin();
  const arquivo = formData.get("arquivo");
  if (!(arquivo instanceof File)) return { ok: false, mensagem: "Arquivo não recebido." };
  const resultado = await receberDocumentoIrt(arquivo.name, Buffer.from(await arquivo.arrayBuffer()), adminId);
  if (resultado.ok) {
    await auditar(adminId, "enviar_documento_irt", arquivo.name);
    atualizarTelas();
  }
  return resultado;
}

export async function enviarCadastroIrt(formData: FormData): Promise<ResultadoEnvio> {
  const adminId = await exigirAdmin();
  const arquivo = formData.get("arquivo");
  if (!(arquivo instanceof File)) return { ok: false, mensagem: "Arquivo não recebido." };
  const resultado = await receberCadastroIrt(Buffer.from(await arquivo.arrayBuffer()));
  if (resultado.ok) {
    await auditar(adminId, "enviar_cadastro_irt", resultado.mensagem);
    atualizarTelas();
  }
  return resultado;
}

/** Troca (ou remove) o investidor do documento. Sempre volta a não publicado. */
export async function vincularDocumentoIrt(documentoId: string, userId: string | null): Promise<void> {
  const adminId = await exigirAdmin();
  const doc = await prisma.documentoLegado.update({
    where: { id: documentoId },
    data: { userId, publicado: false, publicadoEm: null, informeForcado: false },
    select: { nomeReferencia: true, user: { select: { email: true } } },
  });
  await auditar(adminId, "vincular_documento_irt", `${doc.nomeReferencia} -> ${doc.user?.email ?? "sem investidor"}`);
  atualizarTelas();
}

/** Publica os documentos informados que já têm investidor com cadastro aprovado. */
export async function publicarDocumentosIrt(ids: string[]): Promise<{ publicados: number }> {
  const adminId = await exigirAdmin();
  const { count } = await prisma.documentoLegado.updateMany({
    where: { id: { in: ids }, publicado: false, user: { statusCadastro: "APROVADO" } },
    data: { publicado: true, publicadoEm: new Date() },
  });
  await auditar(adminId, "publicar_documentos_irt", `${count} documento(s)`);
  atualizarTelas();
  return { publicados: count };
}

export async function despublicarDocumentoIrt(documentoId: string): Promise<void> {
  const adminId = await exigirAdmin();
  const doc = await prisma.documentoLegado.update({
    where: { id: documentoId },
    data: { publicado: false, publicadoEm: null },
    select: { nomeReferencia: true },
  });
  await auditar(adminId, "despublicar_documento_irt", doc.nomeReferencia);
  atualizarTelas();
}

/** Soma (ou deixa de somar) o IRT no Informe de Rendimentos mesmo sem o capital fechar. */
export async function forcarInformeIrt(userId: string, forcar: boolean): Promise<void> {
  const adminId = await exigirAdmin();
  await prisma.documentoLegado.updateMany({ where: { userId }, data: { informeForcado: forcar } });
  await auditar(adminId, forcar ? "somar_irt_no_informe" : "desfazer_irt_no_informe", userId);
  atualizarTelas();
}

export async function excluirDocumentoIrt(documentoId: string): Promise<void> {
  const adminId = await exigirAdmin();
  const doc = await prisma.documentoLegado.delete({ where: { id: documentoId }, select: { nomeReferencia: true } });
  await auditar(adminId, "excluir_documento_irt", doc.nomeReferencia);
  atualizarTelas();
}
