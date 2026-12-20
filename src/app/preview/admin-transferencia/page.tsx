import { TransferenciaForm, type UsuarioTransferencia } from "@/app/restrito/transferencia/transferencia-form";
import { AdminPreviewShell } from "../_admin-shell";

const usuarios: UsuarioTransferencia[] = [
  { id: "u1", nome: "Waldir Rodrigues Custódio", email: "waldir.custodio@exemplo.com", capital: 3200, rendimento: 148.32, bonus: 25 },
  { id: "u2", nome: "Marina Souza Almeida", email: "marina.almeida@exemplo.com", capital: 850.5, rendimento: 0, bonus: 0 },
  { id: "u3", nome: "Carlos Eduardo Lima", email: "carlos.lima@exemplo.com", capital: 12500, rendimento: 640.1, bonus: 125 },
  { id: "u4", nome: "Fernanda Costa", email: "fernanda.costa@exemplo.com", capital: 0, rendimento: 12.5, bonus: 0 },
];

export default function PreviewAdminTransferenciaPage() {
  return (
    <AdminPreviewShell>
      <h1 className="text-2xl font-bold text-foreground">Transferência de Saldo</h1>
      <p className="mt-1 text-sm text-muted">
        Move capital, rendimento (PLR) e/ou bônus de um investidor pra outro, em valor parcial ou total. Só entre contas ativas (cadastro verificado).
      </p>
      <TransferenciaForm usuarios={usuarios} />
    </AdminPreviewShell>
  );
}
