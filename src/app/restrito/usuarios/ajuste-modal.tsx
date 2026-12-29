"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatMoeda } from "@/lib/format";
import { calcularSaqueCarencia } from "@/lib/taxa-saque-carencia";
import { MoneyInput } from "@/components/ui/money-input";
import { ajustarSaldoUsuario, previaSaqueTotal } from "./ajuste-actions";
import { ResumoSaqueTotal } from "./resumo-saque-total";
import type { SaldoParaSaqueTotal } from "@/lib/saque-total";
import { LABEL_TIPO_CHAVE_PIX, type TipoChavePixForm } from "@/lib/pix-chave";

type Usuario = {
  id: string;
  nome: string;
  email: string;
  capital: number;
  rendimento: number;
  /** PLR puro (rendimento sem o incentivo de liderança) — o que dá pra reaplicar. Padrão: rendimento. */
  plrDisponivel?: number;
  bonus: number;
  incentivoLideranca?: number;
  ehLider?: boolean;
};

const TIPOS = [
  { valor: "CAPITAL", label: "Capital Principal" },
  { valor: "CAPITAL_CARENCIA", label: "Capital em carência (taxa de 15%)", soSaque: true },
  { valor: "RENDIMENTO", label: "PLR / Rendimento disponível" },
  { valor: "BONUS", label: "Bônus de indicação" },
  { valor: "INCENTIVO_LIDERANCA", label: "Incentivo de liderança", soLider: true },
] as const;


export function AjusteSaldoButton({ usuario }: { usuario: Usuario }) {
  const [aberto, setAberto] = useState(false);

  return (
    <>
      <button
        onClick={() => setAberto(true)}
        title="Ajustar saldo"
        className="flex h-8 w-8 items-center justify-center rounded-lg bg-gold/15 text-gold-light transition hover:bg-gold/25"
      >
        $
      </button>
      {aberto && <AjusteSaldoModal usuario={usuario} onClose={() => setAberto(false)} />}
    </>
  );
}

function AjusteSaldoModal({ usuario, onClose }: { usuario: Usuario; onClose: () => void }) {
  const [state, action, pending] = useActionState(ajustarSaldoUsuario, undefined);
  const [operacao, setOperacao] = useState<"ADICIONAR" | "DEFINIR" | "APAGAR" | "SAQUE" | "REAPLICAR">("ADICIONAR");
  const [tipos, setTipos] = useState<string[]>([]);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [chavePix, setChavePix] = useState("");
  const [chavePixTipo, setChavePixTipo] = useState<TipoChavePixForm | "">("");
  const [querTotal, setQuerTotal] = useState(false);
  const [previa, setPrevia] = useState<SaldoParaSaqueTotal | { error: string } | null>(null);
  const saqueTotal = operacao === "SAQUE" && querTotal;
  const totalPrevisto = previa && !("error" in previa) ? previa.total : 0;
  const router = useRouter();
  const processado = useRef(false);

  const plrDisponivel = usuario.plrDisponivel ?? usuario.rendimento;
  const mostraIncentivo = usuario.ehLider || (usuario.incentivoLideranca ?? 0) > 0;

  const tiposDisponiveis = TIPOS.filter(
    (t) =>
      (!("soLider" in t && t.soLider) || usuario.ehLider) &&
      (!("soSaque" in t && t.soSaque) || operacao === "SAQUE") &&
      // Reaplicar vale só pro PLR disponível.
      (operacao !== "REAPLICAR" || t.valor === "RENDIMENTO")
  );

  useEffect(() => {
    if (state?.sucesso && !processado.current) {
      processado.current = true;
      router.refresh();
      const timeout = setTimeout(onClose, 1800);
      return () => clearTimeout(timeout);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  async function marcarSaqueTotal(marcado: boolean) {
    setQuerTotal(marcado);
    setPrevia(null);
    if (!marcado) return;
    try {
      setPrevia(await previaSaqueTotal(usuario.id));
    } catch {
      setPrevia({ error: "Não foi possível calcular o total agora. Desmarque e marque de novo." });
    }
  }

  function toggleTipo(valor: string) {
    setTipos((atual) =>
      atual.includes(valor) ? atual.filter((t) => t !== valor) : [...atual, valor]
    );
  }

  // "Capital em carência" só existe em Saque — sair dessa operação com ele marcado deixaria o
  // checkbox escondido mas ainda contando no estado (o input nem existe mais no DOM pra
  // desmarcar sozinho no submit).
  function mudarOperacao(nova: typeof operacao) {
    setOperacao(nova);
    if (nova === "REAPLICAR") {
      setTipos(["RENDIMENTO"]);
      return;
    }
    if (nova !== "SAQUE") setTipos((atual) => atual.filter((t) => t !== "CAPITAL_CARENCIA"));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-lg font-semibold text-foreground">Ajuste de saldo</h3>

        <div className="mt-3 rounded-xl border border-border bg-surface-2 p-4">
          <p className="font-semibold text-foreground">{usuario.nome}</p>
          <p className="text-xs text-muted">{usuario.email}</p>
          <div
            className={`mt-3 grid gap-2 text-center text-xs ${mostraIncentivo ? "grid-cols-4" : "grid-cols-3"}`}
          >
            <div>
              <p className="text-muted">Capital</p>
              <p className="font-semibold text-emerald-300">{formatMoeda(usuario.capital)}</p>
            </div>
            <div>
              <p className="text-muted">PLR disp.</p>
              <p className="font-semibold text-gold-light">{formatMoeda(plrDisponivel)}</p>
            </div>
            <div>
              <p className="text-muted">Bônus</p>
              <p className="font-semibold text-fuchsia-300">{formatMoeda(usuario.bonus)}</p>
            </div>
            {mostraIncentivo && (
              <div>
                <p className="text-muted">Incentivo</p>
                <p className="font-semibold text-gold-light">
                  {formatMoeda(usuario.incentivoLideranca ?? 0)}
                </p>
              </div>
            )}
          </div>
        </div>

        {state?.sucesso ? (
          <p className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            {state.sucesso}
          </p>
        ) : (
          <form
            action={action}
            onSubmit={(e) => {
              if (operacao === "APAGAR") {
                const labels = tipos
                  .map((t) => TIPOS.find((item) => item.valor === t)?.label ?? t)
                  .join(", ");
                if (!confirm(`Zerar ${labels} de ${usuario.nome}? Essa ação não pode ser desfeita.`)) {
                  e.preventDefault();
                }
              }
              if (operacao === "REAPLICAR") {
                const digitado = valores["RENDIMENTO"] ?? "";
                if (
                  !confirm(
                    `Reaplicar R$ ${digitado} do PLR disponível de ${usuario.nome}? Vira um novo lote de capital com carência de 90 dias e não pode ser desfeito.`
                  )
                ) {
                  e.preventDefault();
                }
              }
              if (saqueTotal) {
                if (
                  !confirm(
                    `Confirma o saque TOTAL de ${formatMoeda(totalPrevisto)} de ${usuario.nome} pra chave Pix "${chavePix}"? Junta todo o saldo livre numa solicitação só, sem a taxa de 15%.`
                  )
                ) {
                  e.preventDefault();
                }
              } else if (operacao === "SAQUE") {
                const labels = tipos
                  .map((t) => TIPOS.find((item) => item.valor === t)?.label ?? t)
                  .join(", ");
                if (
                  !confirm(
                    `Confirma o saque de ${labels} de ${usuario.nome} pra chave Pix "${chavePix}"? Essa ação não pode ser desfeita.`
                  )
                ) {
                  e.preventDefault();
                }
              }
            }}
            className="mt-4 space-y-4"
          >
            <input type="hidden" name="userId" value={usuario.id} />
            <input type="hidden" name="operacao" value={operacao} />

            <div>
              <span className="mb-1 block text-sm font-medium text-foreground/90">
                Tipo de operação
              </span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <button
                  type="button"
                  onClick={() => mudarOperacao("ADICIONAR")}
                  className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                    operacao === "ADICIONAR"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-white/5 text-muted"
                  }`}
                >
                  + Adicionar
                </button>
                <button
                  type="button"
                  onClick={() => mudarOperacao("DEFINIR")}
                  className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                    operacao === "DEFINIR"
                      ? "bg-sky-500/20 text-sky-300"
                      : "bg-white/5 text-muted"
                  }`}
                >
                  $ Definir
                </button>
                <button
                  type="button"
                  onClick={() => mudarOperacao("SAQUE")}
                  className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                    operacao === "SAQUE"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-white/5 text-muted"
                  }`}
                >
                  ↓ Saque
                </button>
                <button
                  type="button"
                  onClick={() => mudarOperacao("REAPLICAR")}
                  className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                    operacao === "REAPLICAR"
                      ? "bg-violet-500/20 text-violet-300"
                      : "bg-white/5 text-muted"
                  }`}
                >
                  ↻ Reaplicar
                </button>
                <button
                  type="button"
                  onClick={() => mudarOperacao("APAGAR")}
                  className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                    operacao === "APAGAR" ? "bg-red-500/20 text-red-300" : "bg-white/5 text-muted"
                  }`}
                >
                  ✕ Apagar
                </button>
              </div>
              {operacao === "REAPLICAR" && (
                <p className="mt-2 text-xs text-muted">
                  Reaplica o PLR disponível do cliente como um novo lote de capital (carência de 90
                  dias), como se ele mesmo tivesse reaplicado — mas sem o valor mínimo de R$ 100,00:
                  pode ser qualquer valor a partir de R$ 0,01, até o PLR disponível. Não mexe no
                  bônus nem no incentivo de liderança.
                </p>
              )}
              {operacao === "SAQUE" && (
                <p className="mt-2 text-xs text-muted">
                  Use pra ajudar quem tem dificuldade de sacar sozinho no app. Ignora a carência
                  do Capital (libera antes do prazo) e não tem restrição de dia ou horário — só
                  segue o modo automático/manual configurado. &ldquo;Capital em carência&rdquo;
                  você digita o valor que sai do capital do cliente e a taxa de 15% é descontada
                  dele (R$ 500 → taxa de R$ 75, saem R$ 500 do capital e o Pix é de R$ 425).
                  Os 15% retidos viram fundo de caixa, creditados na conta da Foccus Administradora.
                </p>
              )}
            </div>

            {operacao === "SAQUE" && (
              <div
                className={`rounded-lg border px-3 py-2 ${saqueTotal ? "border-amber-400/60 bg-amber-500/10" : "border-border bg-surface-2"}`}
              >
                <label className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={querTotal}
                    onChange={(e) => marcarSaqueTotal(e.target.checked)}
                    className="accent-gold"
                  />
                  Saque total da conta (uma única solicitação)
                </label>
                {saqueTotal && (
                  <>
                    <input type="hidden" name="saqueTotal" value="1" />
                    <input type="hidden" name="totalConfirmado" value={totalPrevisto} />
                    <ResumoSaqueTotal previa={previa} />
                  </>
                )}
              </div>
            )}

            {!saqueTotal && (
            <div>
              <span className="mb-1 block text-sm font-medium text-foreground/90">
                {operacao === "APAGAR"
                  ? "Selecione os tipos de saldo pra zerar"
                  : "Selecione os tipos de saldo e o valor de cada um"}
              </span>
              <div className="space-y-2">
                {tiposDisponiveis.map((t) => {
                  const selecionado = tipos.includes(t.valor);
                  return (
                    <div
                      key={t.valor}
                      className={`rounded-lg border px-3 py-2 transition ${
                        selecionado ? "border-gold/50 bg-surface-2" : "border-border bg-surface-2"
                      }`}
                    >
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="tipos"
                          value={t.valor}
                          checked={selecionado}
                          onChange={() => toggleTipo(t.valor)}
                          className="accent-gold"
                        />
                        {t.label}
                      </label>
                      {selecionado && operacao !== "APAGAR" && (
                        <>
                          <MoneyInput
                            name={`valor_${t.valor}`}
                            value={valores[t.valor] ?? ""}
                            onValueChange={(v) => setValores((atual) => ({ ...atual, [t.valor]: v }))}
                            placeholder="0,00"
                            required
                            className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
                          />
                          {operacao === "REAPLICAR" && t.valor === "RENDIMENTO" && (
                            <div className="mt-1.5 flex items-center justify-between text-xs text-muted">
                              <span>Disponível pra reaplicar: {formatMoeda(plrDisponivel)}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setValores((atual) => ({
                                    ...atual,
                                    RENDIMENTO: plrDisponivel.toLocaleString("pt-BR", {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    }),
                                  }))
                                }
                                className="rounded-md bg-sky-500/15 px-2 py-1 font-semibold text-sky-300 hover:bg-sky-500/25"
                              >
                                Máximo
                              </button>
                            </div>
                          )}
                          {t.valor === "CAPITAL_CARENCIA" &&
                            (() => {
                              const digitado = Number((valores[t.valor] ?? "").replace(/\./g, "").replace(",", ".")) || 0;
                              if (digitado <= 0) return null;
                              const { valorBruto, taxa, valorLiquido } = calcularSaqueCarencia(digitado);
                              return (
                                <p className="mt-1.5 text-xs text-amber-300/90">
                                  Desconta {formatMoeda(valorBruto)} do capital do cliente · Pix gerado: {formatMoeda(valorLiquido)}{" "}
                                  (taxa de 15% {formatMoeda(taxa)})
                                </p>
                              );
                            })()}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              {operacao === "DEFINIR" && tipos.length > 0 && (
                <span className="mt-2 block text-xs text-muted">
                  &ldquo;Definir&rdquo; ajusta o saldo pra esse valor exato — pode aumentar ou diminuir.
                  A redução só usa saldo livre (não reservado num saque em andamento).
                </span>
              )}
              {operacao === "APAGAR" && tipos.length > 0 && (
                <span className="mt-2 block text-xs text-red-300/90">
                  Isso zera o saldo livre desses tipos pra esse usuário — use se um lançamento
                  foi feito pra pessoa errada. Não afeta valores já reservados num saque em
                  andamento.
                </span>
              )}
            </div>
            )}

            {operacao === "SAQUE" && (
              <>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-foreground/90">Tipo da chave Pix</span>
                  <select
                    name="chavePixTipo"
                    value={chavePixTipo}
                    onChange={(e) => setChavePixTipo(e.target.value as TipoChavePixForm)}
                    required
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-foreground outline-none focus:border-amber-400/60"
                  >
                    <option value="" disabled>
                      Selecione...
                    </option>
                    {(Object.keys(LABEL_TIPO_CHAVE_PIX) as TipoChavePixForm[]).map((t) => (
                      <option key={t} value={t}>
                        {LABEL_TIPO_CHAVE_PIX[t]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-foreground/90">
                    Chave Pix (pra onde o valor vai)
                  </span>
                  <input
                    name="chavePix"
                    type="text"
                    value={chavePix}
                    onChange={(e) => setChavePix(e.target.value)}
                    placeholder="Valor da chave escolhida acima"
                    required
                    className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-foreground outline-none focus:border-amber-400/60"
                  />
                </label>
              </>
            )}

            {state?.error && <p className="text-sm text-red-400">{state.error}</p>}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-xl border border-border/60 py-3 text-sm font-semibold text-muted hover:text-foreground"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  pending ||
                  (saqueTotal ? totalPrevisto <= 0 : tipos.length === 0) ||
                  (operacao === "SAQUE" && (!chavePix.trim() || !chavePixTipo))
                }
                className={`flex-1 rounded-xl py-3 text-sm font-semibold disabled:opacity-50 ${
                  operacao === "APAGAR"
                    ? "bg-red-500/80 text-white hover:bg-red-500"
                    : operacao === "SAQUE"
                      ? "bg-amber-500/90 text-black hover:bg-amber-500"
                      : operacao === "REAPLICAR"
                        ? "bg-violet-500/90 text-white hover:bg-violet-500"
                        : "bg-gradient-to-br from-[#f2d675] via-[#d4af37] to-[#93731f] text-black"
                }`}
              >
                {pending
                  ? "Processando..."
                  : operacao === "ADICIONAR"
                    ? "Adicionar valores"
                    : operacao === "DEFINIR"
                      ? "Definir valores"
                      : operacao === "SAQUE"
                        ? saqueTotal
                          ? "Sacar tudo"
                          : "Realizar saque"
                        : operacao === "REAPLICAR"
                          ? "Reaplicar PLR"
                          : "Apagar valores"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
