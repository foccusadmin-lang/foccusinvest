import { DocumentosIrt } from "@/app/restrito/documentos-irt/documentos-irt";
import { AdminPreviewShell } from "../_admin-shell";

const base = { loginIrt: "XXXXXEXEMPLO", registros: 120, formato: "HTML", publicado: false, aprovado: true, userId: "u1", informe: null };
const confere = { fecha: true, forcado: false, capitalIrt: 2010.22, capitalFoccus: 2010.22, motivo: null };
const naoConfere = { fecha: false, forcado: false, capitalIrt: 900, capitalFoccus: 500, motivo: "o capital não fecha" };

export default function PreviewAdminDocumentosIrtPage() {
  return (
    <AdminPreviewShell>
      <h1 className="text-2xl font-bold text-foreground">Documentos IRT</h1>
      <DocumentosIrt
        documentos={[
          { ...base, id: "d1", nomeReferencia: "Marina Souza Almeida", investidor: "Marina Souza Almeida — marina@exemplo.com", informe: confere },
          { ...base, id: "d4", nomeReferencia: "Paulo Nunes", investidor: "Paulo Nunes — paulo@exemplo.com", informe: naoConfere },
          { ...base, id: "d2", nomeReferencia: "Carlos E. Lima", investidor: null, aprovado: false },
          { ...base, id: "d3", nomeReferencia: "Fernanda Costa", investidor: "Fernanda Costa — fernanda@exemplo.com", publicado: true },
        ]}
        investidores={[{ id: "u1", rotulo: "Carlos Eduardo Lima — carlos@exemplo.com" }]}
      />
    </AdminPreviewShell>
  );
}
