import Link from "next/link";
import { Logo } from "@/components/logo";
import { TransferenciaInvestidorForm } from "@/app/painel/transferencia/transferencia-form";

export default function PreviewPainelTransferenciaPage() {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/80 bg-ink/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Logo size={30} />
          <Link href="/preview/painel" className="text-sm text-muted hover:text-gold-light">
            Voltar ao painel
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold text-foreground">Transferência de saldo entre usuários</h1>
        <p className="mt-1 text-sm text-muted">
          Envie capital disponível, rendimento (PLR) e/ou bônus pra outro investidor ativo, em valor parcial ou total.
        </p>
        <TransferenciaInvestidorForm saldos={{ capital: 4000, rendimento: 148.32, bonus: 0 }} />
      </main>
    </div>
  );
}
