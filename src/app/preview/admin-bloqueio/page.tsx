import { BloqueioSaqueCard } from "@/app/restrito/painel/bloqueio-saque-card";
import { AdminPreviewShell } from "../_admin-shell";

export default function PreviewAdminBloqueioPage() {
  return (
    <AdminPreviewShell>
      <h1 className="mb-6 text-2xl font-bold text-foreground">Painel administrativo</h1>
      <BloqueioSaqueCard capitalBloqueado={false} rendimentoBloqueado={false} mensagemAtual="" />
    </AdminPreviewShell>
  );
}
