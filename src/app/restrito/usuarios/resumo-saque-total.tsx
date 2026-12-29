import { formatMoeda } from "@/lib/format";
import { partesDaComposicao } from "@/lib/composicao-saque";
import type { SaldoParaSaqueTotal } from "@/lib/saque-total";

/** O que o saque total vai juntar, mostrado antes de o admin confirmar. */
export function ResumoSaqueTotal({ previa }: { previa: SaldoParaSaqueTotal | { error: string } | null }) {
  if (!previa) return <p className="mt-2 text-xs text-muted">Calculando o total...</p>;
  if ("error" in previa) return <p className="mt-2 text-xs text-red-400">{previa.error}</p>;

  return (
    <div className="mt-2 space-y-1 text-xs">
      {previa.total <= 0 && <p className="text-amber-300">Não há saldo livre pra sacar nessa conta.</p>}
      {partesDaComposicao(previa.composicao).map((p) => (
        <p key={p.rotulo} className="flex justify-between text-muted">
          <span>{p.rotulo}</span>
          <span>{formatMoeda(p.valor)}</span>
        </p>
      ))}
      <p className="flex justify-between border-t border-border pt-1 text-sm font-semibold text-foreground">
        <span>Total do Pix</span>
        <span>{formatMoeda(previa.total)}</span>
      </p>
      <p className="text-muted">
        Inclui o capital em carência sem a taxa de 15%, o bônus e o que o cliente recebeu por transferência.
      </p>
      {previa.emSaquesAbertos > 0 && (
        <p className="text-amber-300">
          Não entram {formatMoeda(previa.emSaquesAbertos)} que já estão em solicitações de saque abertas.
        </p>
      )}
      {previa.aportesEmAnalise > 0 && (
        <p className="text-amber-300">Não entram {formatMoeda(previa.aportesEmAnalise)} em aportes ainda em análise.</p>
      )}
      {previa.capitalUsdt > 0 && (
        <p className="text-amber-300">
          Não entram {formatMoeda(previa.capitalUsdt, "USDT")} de capital em USDT: o Pix só paga em reais.
        </p>
      )}
    </div>
  );
}
