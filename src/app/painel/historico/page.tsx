import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { Logo } from "@/components/logo";
import { AplicacoesHistorico } from "./aplicacoes-historico";
import { SaquesHistorico } from "./saques-historico";
import { RendimentosHistorico } from "./rendimentos-historico";
import { BonusHistorico } from "./bonus-historico";
import { PainelDownloads } from "@/components/historico/painel-downloads";
import { ORIGEM_INCENTIVO_PREFIXO } from "@/lib/incentivo-lideranca";

export default async function HistoricoPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ehLider = session.user.perfil === "LIDER";

  const [aplicacoes, saques, creditosPlr, creditosBonus] = await Promise.all([
    prisma.aplicacao.findMany({
      where: { userId: session.user.id },
      orderBy: { criadoEm: "desc" },
      select: {
        id: true,
        valor: true,
        moeda: true,
        origem: true,
        status: true,
        criadoEm: true,
        liberaEm: true,
        motivoRejeicao: true,
      },
    }),
    prisma.solicitacaoSaque.findMany({
      where: { userId: session.user.id },
      orderBy: { criadoEm: "desc" },
      select: {
        id: true,
        valor: true,
        moeda: true,
        tipo: true,
        status: true,
        criadoEm: true,
        emergencial: true,
        justificativaRecusa: true,
      },
    }),
    prisma.creditoCarteira.findMany({
      where: { userId: session.user.id, tipo: "RENDIMENTO" },
      orderBy: { criadoEm: "desc" },
      select: {
        id: true,
        valor: true,
        origem: true,
        criadoEm: true,
        utilizadoEm: true,
        solicitacaoSaqueId: true,
      },
    }),
    prisma.creditoCarteira.findMany({
      where: { userId: session.user.id, tipo: "BONUS" },
      orderBy: { criadoEm: "desc" },
      select: {
        id: true,
        valor: true,
        origem: true,
        criadoEm: true,
        utilizadoEm: true,
        solicitacaoSaqueId: true,
      },
    }),
  ]);

  // Históricos do sistema anterior (IRT) que o admin publicou pra este investidor.
  const documentosIrt =
    session.user.statusCadastro === "APROVADO"
      ? await prisma.documentoLegado.findMany({
          where: { userId: session.user.id, publicado: true },
          select: { id: true, nomeReferencia: true },
          orderBy: { periodoInicio: "asc" },
        })
      : [];

  const creditosIncentivo = creditosPlr.filter((c) => c.origem.startsWith(ORIGEM_INCENTIVO_PREFIXO));
  const creditosPlrSemIncentivo = creditosPlr.filter(
    (c) => !c.origem.startsWith(ORIGEM_INCENTIVO_PREFIXO)
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/80 bg-ink/80">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3 sm:px-6">
          <Logo size={30} />
          <Link href="/painel" className="text-sm text-muted hover:text-gold-light">
            Voltar ao painel
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold text-foreground">Histórico</h1>
        <p className="mt-1 text-sm text-muted">
          Suas aplicações, saques e créditos de PLR/rendimento, agrupados por dia.
        </p>

        <PainelDownloads base="/painel/historico" />

        {documentosIrt.length > 0 && (
          <section className="mt-4 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4">
            <p className="text-sm font-semibold text-sky-200">Sistema anterior (IRT) · 28/07/2025 a 30/07/2026</p>
            <p className="mt-1 text-xs text-sky-200/80">
              Histórico gerado pelo sistema IRT, apenas para consulta e para sua declaração de Imposto de Renda. Ele não
              faz parte do seu saldo atual.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {documentosIrt.map((d, i) => (
                // <a> comum: é um arquivo pra download.
                <a
                  key={d.id}
                  href={`/painel/historico/irt/${d.id}`}
                  className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110"
                >
                  Baixar histórico IRT{documentosIrt.length > 1 ? ` ${i + 1}` : ""} (PDF)
                </a>
              ))}
            </div>
          </section>
        )}

        <p className="mb-3 mt-8 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Aplicações
        </p>
        <AplicacoesHistorico itens={aplicacoes} />

        <p className="mb-3 mt-10 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Saques
        </p>
        <SaquesHistorico itens={saques} />

        <p className="mb-3 mt-10 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Rendimentos / PLR
        </p>
        <RendimentosHistorico itens={creditosPlrSemIncentivo} />

        {ehLider && (
          <>
            <p className="mb-3 mt-10 text-xs font-semibold uppercase tracking-[0.15em] text-gold-light">
              Incentivo de liderança
            </p>
            <RendimentosHistorico
              itens={creditosIncentivo}
              mensagemVazio="Você ainda não recebeu incentivo de liderança."
            />
          </>
        )}

        <p className="mb-3 mt-10 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Bônus
        </p>
        <BonusHistorico itens={creditosBonus} />
      </main>
    </div>
  );
}
