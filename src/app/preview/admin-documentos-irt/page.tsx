import { DocumentosIrt } from "@/app/restrito/documentos-irt/documentos-irt";
import { AdminPreviewShell } from "../_admin-shell";

const base = { loginIrt: "XXXXXEXEMPLO", registros: 120, formato: "HTML", publicado: false, aprovado: true, userId: "u1", informe: null };
const sinais = { documento: "igual", email: "igual", telefone: "sem dado", nome: "igual" } as const;
const ok = { comCadastro: true, confirmado: true, sinais, motivo: null, sugestao: null, candidatos: [] };
const confere = { soma: true, forcado: false, capitalIrt: 2010.22, capitalFoccus: 2010.22, motivo: null, aviso: null };
const repetida = { soma: false, forcado: false, capitalIrt: 900, capitalFoccus: 900, motivo: "há nova aplicação de valor igual ao capital do IRT", aviso: null };

export default function PreviewAdminDocumentosIrtPage() {
  return (
    <AdminPreviewShell>
      <h1 className="text-2xl font-bold text-foreground">Documentos IRT</h1>
      <DocumentosIrt
        documentos={[
          { ...base, id: "d1", nomeReferencia: "Marina Souza Almeida", investidor: "Marina Souza Almeida — marina@exemplo.com", informe: confere, conferencia: ok },
          { ...base, id: "d4", nomeReferencia: "Paulo Nunes", investidor: "Paulo Nunes — paulo@exemplo.com", informe: repetida, conferencia: { ...ok, confirmado: false, sinais: { ...sinais, documento: "diferente" }, motivo: "o e-mail é igual, mas o CPF é diferente" } },
          { ...base, id: "d2", nomeReferencia: "Carlos E. Lima", investidor: null, aprovado: false, userId: null, conferencia: { ...ok, confirmado: false, sinais: null, motivo: "CPF/CNPJ e e-mail apontam para contas diferentes", candidatos: ["Carlos Eduardo Lima — carlos@exemplo.com", "Lima Serviços — contato@exemplo.com"] } },
          { ...base, id: "d3", nomeReferencia: "Fernanda Costa", investidor: "Fernanda Costa — fernanda@exemplo.com", publicado: true, conferencia: ok },
        ]}
        investidores={[{ id: "u1", rotulo: "Carlos Eduardo Lima — carlos@exemplo.com" }]}
        contasNoCadastro={386}
      />
    </AdminPreviewShell>
  );
}
