import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { entregarDocumentoIrt } from "@/lib/documentos-irt";

/** O investidor baixa o PRÓPRIO documento do IRT: publicado, dele (id da sessão) e com cadastro
 *  aprovado. Qualquer outro caso responde 404, sem revelar se o documento existe. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return new Response("Não autenticado.", { status: 401 });
  if (session.user.statusCadastro !== "APROVADO") return new Response("Não encontrado.", { status: 404 });

  const { id } = await params;
  const doc = await prisma.documentoLegado.findFirst({
    where: { id, userId: session.user.id, publicado: true },
  });
  if (!doc) return new Response("Não encontrado.", { status: 404 });
  return entregarDocumentoIrt(doc);
}
