import { auth } from "@/auth";
import { AdminNav } from "@/components/admin/admin-nav";
import { liberarIncentivoAutomaticoSeNecessario } from "@/lib/incentivo-lideranca";
import { processarDiasPendentes } from "@/lib/plr-automatico";
import { liberarSaquesEmergenciaCarenciaVencidos } from "@/lib/emergencia";
import { garantirFechamentoAnual } from "@/lib/fechamento-anual";

export default async function RestritoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  const isAdmin = session?.user?.perfil === "ADMIN";

  if (!isAdmin) return <>{children}</>;

  // Fallback do incentivo de liderança automático, verificado em TODA página administrativa
  // (não só Painel/Liderança) — maximiza a chance de disparar no mesmo dia, mesmo que o cron da
  // Vercel continue falhando. Idempotente, best-effort, nunca quebra a navegação.
  await liberarIncentivoAutomaticoSeNecessario().catch((e) =>
    console.error("Falha no fallback do incentivo de liderança automático:", e)
  );

  // Mesma proteção pro PLR automático — sem isso, um cron que falha silenciosamente deixava uma
  // campanha inteira presa em "pendente" (aconteceu de verdade). Idempotente (cada dia só
  // processado uma vez), best-effort, nunca quebra a navegação.
  await processarDiasPendentes().catch((e) =>
    console.error("Falha no fallback do PLR automático:", e)
  );

  // Saque de emergência self-service (capital em carência) vencido em 15 dias úteis, no modo
  // automático — mesma proteção contra cron silencioso. Idempotente, best-effort.
  await liberarSaquesEmergenciaCarenciaVencidos().catch((e) =>
    console.error("Falha no fallback da liberação do saque de emergência:", e)
  );

  // Foto do saldo de 31/12 pro Informe de Rendimentos (só age de 1 a 3 de janeiro).
  await garantirFechamentoAnual().catch((e) => console.error("Falha no fallback do fechamento anual:", e));

  return (
    <div className="min-h-screen bg-background">
      <AdminNav />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
