import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { situacoesIrt } from "@/lib/informe-rendimentos";
import { contasParaConferencia, identidadeDoDocumento } from "@/lib/documentos-irt";
import { comparar, conferirIdentidade } from "@/lib/conferencia-irt";
import { DocumentosIrt } from "./documentos-irt";

export const maxDuration = 60;

export default async function DocumentosIrtPage() {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") redirect("/painel");

  const [documentos, usuarios, situacoes, contas, cadastros] = await Promise.all([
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
    contasParaConferencia(),
    prisma.cadastroIrt.findMany(),
  ]);

  const rotulos = new Map(usuarios.map((u) => [u.id, `${identificar(u).nome} — ${u.email}`]));
  const contaPorId = new Map(contas.map((c) => [c.id, c]));
  const cadastroPorLogin = new Map(cadastros.map((c) => [c.login, c]));

  /** Compara o cadastro do IRT daquele documento com a conta ligada a ele. */
  function conferir(nomeReferencia: string, loginIrt: string | null, userId: string | null) {
    const cadastro = cadastroPorLogin.get(loginIrt?.toUpperCase() ?? "");
    const identidade = identidadeDoDocumento(nomeReferencia, cadastro);
    const r = conferirIdentidade(identidade, contas);
    const conta = userId ? contaPorId.get(userId) : undefined;
    const confirmado = r.confirmado && r.userId === userId;
    return {
      comCadastro: !!cadastro,
      confirmado,
      sinais: conta ? comparar(identidade, conta) : null,
      motivo: confirmado ? null : (r.motivo ?? (userId ? "os dados apontam para outra conta" : null)),
      sugestao: r.userId && r.userId !== userId ? { id: r.userId, rotulo: rotulos.get(r.userId) ?? "" } : null,
      candidatos: r.candidatos.map((id) => rotulos.get(id) ?? "").filter(Boolean),
    };
  }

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
          conferencia: conferir(d.nomeReferencia, d.loginIrt, d.userId),
        }))}
        investidores={usuarios
          .map((u) => ({ id: u.id, rotulo: rotulos.get(u.id)! }))
          .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"))}
        contasNoCadastro={cadastros.length}
      />
    </div>
  );
}
