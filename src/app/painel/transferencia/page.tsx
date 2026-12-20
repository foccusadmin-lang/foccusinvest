import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { Logo } from "@/components/logo";
import { getResumoCarteira } from "@/lib/carteira";
import { usuarioTemServicoAtivo } from "@/lib/servicos-contratacao";
import { TransferenciaInvestidorForm } from "./transferencia-form";

export default async function TransferenciaInvestidorPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const cabecalho = (
    <header className="border-b border-border/80 bg-ink/80">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
        <Logo size={30} />
        <Link href="/painel" className="text-sm text-muted hover:text-gold-light">
          Voltar ao painel
        </Link>
      </div>
    </header>
  );

  const servicoAtivo = await usuarioTemServicoAtivo(session.user.id, "TRANSFERENCIA_USUARIOS");
  if (!servicoAtivo) {
    return (
      <div className="min-h-screen bg-background">
        {cabecalho}
        <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <h1 className="text-2xl font-bold text-foreground">Transferência de saldo entre usuários</h1>
          <div className="mt-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
            Esse serviço ainda não foi contratado. Contrate &ldquo;Transferência entre usuários&rdquo; em{" "}
            <Link href="/painel/servicos" className="font-semibold text-gold-light underline hover:text-gold">
              Pacotes de Serviços
            </Link>{" "}
            pra transferir saldo pra outro investidor.
          </div>
        </main>
      </div>
    );
  }

  if (session.user.statusCadastro !== "APROVADO") {
    return (
      <div className="min-h-screen bg-background">
        {cabecalho}
        <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <h1 className="text-2xl font-bold text-foreground">Transferência de saldo entre usuários</h1>
          <div className="mt-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
            A transferência fica liberada depois que seu cadastro for verificado pelo administrador.
          </div>
        </main>
      </div>
    );
  }

  const resumo = await getResumoCarteira(session.user.id);
  // Só o que é do próprio investidor: PLR sem o incentivo de liderança e sem o que ele mesmo
  // recebeu por transferência; bônus idem.
  const saldos = {
    capital: resumo.capitalDisponivel,
    rendimento: Math.max(0, resumo.plrDisponivel - resumo.rendimentoTransferidoDisponivel),
    bonus: Math.max(0, resumo.bonusIndicacao - resumo.bonusTransferidoDisponivel),
  };

  return (
    <div className="min-h-screen bg-background">
      {cabecalho}
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold text-foreground">Transferência de saldo entre usuários</h1>
        <p className="mt-1 text-sm text-muted">
          Envie capital disponível, rendimento (PLR) e/ou bônus pra outro investidor ativo, em valor parcial ou
          total.
        </p>
        <TransferenciaInvestidorForm saldos={saldos} />
      </main>
    </div>
  );
}
