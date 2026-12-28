import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { situacoesIrt } from "@/lib/informe-rendimentos";
import { DocumentosIrt } from "./documentos-irt";

export const maxDuration = 60;

export default async function DocumentosIrtPage() {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") redirect("/painel");

  const [documentos, usuarios, situacoes] = await Promise.all([
    prisma.documentoLegado.findMany({
      orderBy: { nomeReferencia: "asc" },
      omit: { arquivo: true, hash: true },
      include: { user: { select: { ...selectIdentificacao, statusCadastro: true } } },
    }),
    prisma.user.findMany({
      where: { perfil: { in: ["USUARIO", "LIDER"] } },
      select: { id: true, ...selectIdentificacao },
    }),
    situacoesIrt(),
  ]);

  return (
    <div>
      <h1 className="text-2xl font-bold text-foreground">Documentos IRT</h1>
      <p className="mt-1 text-sm text-muted">
        Históricos do sistema anterior (28/07/2025 a 30/07/2026). São apenas informativos: não alteram saldo. O
        investidor só vê depois que você publicar.
      </p>
      <DocumentosIrt
        documentos={documentos.map((d) => ({
          id: d.id,
          nomeReferencia: d.nomeReferencia,
          loginIrt: d.loginIrt,
          registros: d.totalRegistros,
          formato: d.formato,
          publicado: d.publicado,
          investidor: d.user ? `${identificar(d.user).nome} — ${d.user.email}` : null,
          aprovado: d.user?.statusCadastro === "APROVADO",
          userId: d.userId,
          informe: (d.userId && d.formato === "HTML" && situacoes.get(d.userId)) || null,
        }))}
        investidores={usuarios
          .map((u) => ({ id: u.id, rotulo: `${identificar(u).nome} — ${u.email}` }))
          .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"))}
      />
    </div>
  );
}
