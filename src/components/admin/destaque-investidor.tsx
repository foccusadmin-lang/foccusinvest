import { formatMoeda } from "@/lib/format";

export type ResumoInvestidor = {
  id: string;
  nome: string;
  email: string;
  documento: string;
  capital: number;
  carencia: number;
  disponivel: number;
  rendimentoDisponivel: number;
  bonus: number;
  total: number;
};

function Campo({
  label,
  value,
  tone = "text-foreground",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className={`mt-0.5 text-sm font-semibold ${tone}`}>{value}</p>
    </div>
  );
}

/** Resumo em destaque de um investidor encontrado numa busca por nome/e-mail — mostra os dados
 *  de identificação e todos os saldos relevantes de uma vez, sem precisar abrir o cadastro
 *  completo. Reaproveitado em /restrito/historico e /restrito/usuarios. */
export function DestaqueInvestidor({ investidor }: { investidor: ResumoInvestidor }) {
  const id = encodeURIComponent(investidor.id);
  const anoAtual = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(new Date())
  );
  // Do mais recente até 2026, o primeiro ano com movimentação na plataforma.
  const anos = Array.from({ length: Math.max(1, anoAtual - 2025) }, (_, i) => Math.max(anoAtual, 2026) - i);
  const botao = "rounded-lg bg-gold/15 px-3 py-2 text-xs font-semibold text-gold-light hover:bg-gold/25";

  return (
    <div className="rounded-2xl border border-gold/40 bg-gradient-to-br from-gold/10 via-surface to-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-gold-light">Nome</p>
          <p className="text-lg font-bold text-foreground">{investidor.nome}</p>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
          <span>
            <span className="text-muted">E-mail: </span>
            <span className="text-foreground">{investidor.email}</span>
          </span>
          <span>
            <span className="text-muted">CPF: </span>
            <span className="text-foreground">{investidor.documento}</span>
          </span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Campo label="Capital" value={formatMoeda(investidor.capital)} tone="text-emerald-300" />
        <Campo label="Carência" value={formatMoeda(investidor.carencia)} tone="text-amber-300" />
        <Campo label="Disponível" value={formatMoeda(investidor.disponivel)} tone="text-sky-300" />
        <Campo
          label="Rendimento disponível"
          value={formatMoeda(investidor.rendimentoDisponivel)}
          tone="text-gold-light"
        />
        <Campo label="Bônus" value={formatMoeda(investidor.bonus)} tone="text-fuchsia-300" />
        <Campo label="Total" value={formatMoeda(investidor.total)} tone="text-gold-light" />
      </div>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
        {/* <a> comum, não <Link>: são arquivos pra download, sem pré-carregamento. */}
        <a href={`/restrito/historico/baixar?userId=${id}&formato=pdf`} className={botao}>
          Baixar histórico (PDF)
        </a>
        <a href={`/restrito/historico/baixar?userId=${id}&formato=csv`} className={botao}>
          Baixar histórico (Excel)
        </a>
        {anos.map((ano) => (
          <a key={ano} href={`/restrito/historico/informe?userId=${id}&ano=${ano}`} className={botao}>
            Informe de Rendimentos {ano}
          </a>
        ))}
      </div>
    </div>
  );
}
