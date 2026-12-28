import { SECOES_HISTORICO } from "@/lib/historico-export";
import { anosDeInforme } from "@/lib/informe-rendimentos";

const CAMPO =
  "rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60";
const BOTAO = "rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110";
const BOTAO_2 = "rounded-lg bg-gold/15 px-4 py-2 text-sm font-semibold text-gold-light hover:bg-gold/25";

/** Cartões "Baixar histórico" e "Informe de Rendimentos" — formulários GET simples: o navegador
 *  baixa o arquivo sem sair da tela. Com `investidores` (admin), dá pra escolher um ou todos. */
export function PainelDownloads({
  base,
  investidores,
}: {
  base: "/painel/historico" | "/restrito/historico";
  investidores?: { id: string; nome: string }[];
}) {
  const anos = anosDeInforme();
  const seletorInvestidor = investidores && (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
      Investidor
      <select name="userId" defaultValue="" className={`${CAMPO} max-w-xs`}>
        <option value="">Todos os investidores</option>
        {investidores.map((i) => (
          <option key={i.id} value={i.id}>
            {i.nome}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="mt-6 grid gap-4">
      <form action={`${base}/baixar`} method="get" className="rounded-2xl border border-gold/40 bg-surface p-4">
        <p className="text-sm font-semibold text-gold-light">Baixar histórico</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          {seletorInvestidor}
          <label className="flex flex-col gap-1 text-xs text-muted">
            O que baixar
            <select name="secao" defaultValue="tudo" className={CAMPO}>
              {Object.entries(SECOES_HISTORICO).map(([valor, rotulo]) => (
                <option key={valor} value={valor}>
                  {rotulo}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Período
            <select name="ano" defaultValue="" className={CAMPO}>
              <option value="">Todos os períodos</option>
              {anos.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" name="formato" value="pdf" className={BOTAO}>
            Baixar PDF
          </button>
          <button type="submit" name="formato" value="csv" className={BOTAO_2}>
            Baixar Excel (CSV)
          </button>
        </div>
        {investidores && (
          <p className="mt-2 text-xs text-muted">
            Com &ldquo;Todos os investidores&rdquo; o arquivo sai sempre em Excel (CSV), porque o PDF teria centenas de páginas.
          </p>
        )}
      </form>

      <form action={`${base}/informe`} method="get" className="rounded-2xl border border-gold/40 bg-surface p-4">
        <p className="text-sm font-semibold text-gold-light">Informe de Rendimentos (Imposto de Renda)</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          {seletorInvestidor}
          <label className="flex flex-col gap-1 text-xs text-muted">
            Ano-calendário
            <select name="ano" defaultValue={anos[0]} className={CAMPO}>
              {anos.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" name="formato" value="pdf" className={BOTAO}>
            Baixar informe (PDF)
          </button>
          {investidores && (
            <button type="submit" name="formato" value="csv" className={BOTAO_2}>
              Resumo em Excel (CSV)
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">
          O informe de 2026 soma o período no sistema anterior (IRT) quando esse histórico está publicado e conferido; o próprio PDF informa. O informe do ano em andamento sai como parcial. O definitivo, com o saldo de 31/12, fica disponível a partir de 1º de
          janeiro.
        </p>
      </form>
    </div>
  );
}
