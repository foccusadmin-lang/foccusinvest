import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { entregarDocumentoIrt } from "@/lib/documentos-irt";

/** Admin abre qualquer documento pra conferir antes de publicar. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return new Response("Acesso negado.", { status: 403 });

  const { id } = await params;
  const doc = await prisma.documentoLegado.findUnique({ where: { id } });
  if (!doc) return new Response("Não encontrado.", { status: 404 });
  return entregarDocumentoIrt(doc);
}
