"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatMoeda } from "@/lib/format";
import { MoneyInput } from "@/components/ui/money-input";
import type { DestinatarioEncontrado } from "@/lib/busca-destinatario";
import { buscarDestinoTransferencia, transferirParaInvestidor } from "./actions";

type Tipo = "CAPITAL" | "RENDIMENTO" | "BONUS";
type Saldos = { capital: number; rendimento: number; bonus: number };

const TIPOS: { tipo: Tipo; campo: keyof Saldos; rotulo: string; dica: string }[] = [
  { tipo: "CAPITAL", campo: "capital", rotulo: "Capital disponível", dica: "só o capital fora de carência; vira um lote novo com carência de 90 dias pra quem recebe" },
  { tipo: "RENDIMENTO", campo: "rendimento", rotulo: "Rendimento (PLR)", dica: "não inclui incentivo de liderança nem PLR que você recebeu por transferência" },
  { tipo: "BONUS", campo: "bonus", rotulo: "Bônus", dica: "não inclui bônus que você recebeu por transferência" },
];

function paraNumero(texto: string): number {
  return Number(texto.replace(/\./g, "").replace(",", ".")) || 0;
}

function paraTexto(valor: number): string {
  return (Math.floor(valor * 100) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function TransferenciaInvestidorForm({ saldos }: { saldos: Saldos }) {
  const [termo, setTermo] = useState("");
  const [resultados, setResultados] = useState<DestinatarioEncontrado[] | null>(null);
  const [erroBusca, setErroBusca] = useState<string | null>(null);
  const [destino, setDestino] = useState<DestinatarioEncontrado | null>(null);
  const [buscando, iniciarBusca] = useTransition();
  const [selecionados, setSelecionados] = useState<Tipo[]>([]);
  const [valores, setValores] = useState<Record<Tipo, string>>({ CAPITAL: "", RENDIMENTO: "", BONUS: "" });
  const [state, action, pending] = useActionState(transferirParaInvestidor, undefined);
  const router = useRouter();
  const processado = useRef(false);

  useEffect(() => {
    if (state?.sucesso && !processado.current) {
      processado.current = true;
      router.refresh();
      setSelecionados([]);
      setValores({ CAPITAL: "", RENDIMENTO: "", BONUS: "" });
      setDestino(null);
      setResultados(null);
      setTermo("");
    }
    if (state?.error) processado.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function buscar(e?: React.FormEvent) {
    e?.preventDefault();
    setErroBusca(null);
    iniciarBusca(async () => {
      const r = await buscarDestinoTransferencia(termo);
      if (r.error) {
        setErroBusca(r.error);
        setResultados(null);
      } else {
        setResultados(r.resultados ?? []);
      }
    });
  }

  function alternarTipo(tipo: Tipo) {
    processado.current = false;
    setSelecionados((atual) => (atual.includes(tipo) ? atual.filter((t) => t !== tipo) : [...atual, tipo]));
  }

  const linhas = TIPOS.filter((t) => selecionados.includes(t.tipo)).map((t) => {
    const disponivel = saldos[t.campo];
    const valor = paraNumero(valores[t.tipo]);
    return { ...t, disponivel, valor, excede: valor > disponivel + 0.005 };
  });
  const podeEnviar = !!destino && linhas.length > 0 && linhas.every((l) => l.valor > 0 && !l.excede) && !pending;

  function confirmarEnvio(e: React.FormEvent<HTMLFormElement>) {
    if (!destino || !podeEnviar) {
      e.preventDefault();
      return;
    }
    const itens = linhas.map((l) => `• ${l.rotulo}: ${formatMoeda(l.valor)}`).join("\n");
    const ok = window.confirm(
      `Confirma transferir para "${destino.nome}" (${destino.emailMascarado})?\n\n${itens}\n\nEssa ação não pode ser desfeita.`
    );
    if (!ok) e.preventDefault();
  }

  const haPlrOuBonus = linhas.some((l) => l.tipo !== "CAPITAL");

  return (
    <div className="mt-6 space-y-4">
      {state?.sucesso && (
        <p className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">{state.sucesso}</p>
      )}
      {state?.error && (
        <p className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{state.error}</p>
      )}

      <section className="rounded-2xl border border-border bg-surface p-4">
        <p className="text-sm font-medium text-foreground/90">1. Quem vai receber</p>
        {destino ? (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
            <div>
              <p className="font-semibold text-foreground">{destino.nome}</p>
              <p className="text-xs text-muted">{destino.emailMascarado}</p>
            </div>
            <button
              type="button"
              onClick={() => setDestino(null)}
              className="rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold text-muted hover:bg-white/15"
            >
              Trocar
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={buscar} className="mt-2 flex flex-wrap gap-2">
              <input
                value={termo}
                onChange={(e) => setTermo(e.target.value)}
                type="text"
                placeholder="Nome, e-mail, ID ou chave Pix do destinatário"
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
              />
              <button
                type="submit"
                disabled={buscando || termo.trim().length < 3}
                className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-50"
              >
                {buscando ? "Buscando..." : "Buscar"}
              </button>
            </form>
            {erroBusca && <p className="mt-2 text-xs text-red-400">{erroBusca}</p>}
            {resultados && resultados.length === 0 && (
              <p className="mt-2 text-xs text-muted">
                Nenhum investidor ativo encontrado. Confira o dado digitado (e-mail, ID e chave Pix precisam estar
                completos; pelo nome, digite ao menos 4 letras).
              </p>
            )}
            {resultados && resultados.length > 0 && (
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                {resultados.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 p-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">{r.nome}</p>
                      <p className="text-xs text-muted">{r.emailMascarado}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDestino(r)}
                      className="rounded-lg bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      Selecionar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <form action={action} onSubmit={confirmarEnvio} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
        <input type="hidden" name="destinoUserId" value={destino?.id ?? ""} />
        <p className="text-sm font-medium text-foreground/90">2. O que transferir (marque um, dois ou os três)</p>
        <div className="space-y-2">
          {TIPOS.map((t) => {
            const marcado = selecionados.includes(t.tipo);
            const disponivel = saldos[t.campo];
            const linha = linhas.find((l) => l.tipo === t.tipo);
            return (
              <div key={t.tipo} className={`rounded-lg border px-3 py-2 ${marcado ? "border-gold/50 bg-surface-2" : "border-border bg-surface-2"}`}>
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="tipos"
                    value={t.tipo}
                    checked={marcado}
                    disabled={disponivel <= 0}
                    onChange={() => alternarTipo(t.tipo)}
                    className="accent-gold"
                  />
                  <span className="font-medium text-foreground">{t.rotulo}</span>
                  <span className="text-xs text-muted">você tem {formatMoeda(disponivel)}</span>
                </label>
                {marcado && (
                  <div className="mt-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <MoneyInput
                        name={`valor_${t.tipo}`}
                        value={valores[t.tipo]}
                        onValueChange={(v) => setValores((a) => ({ ...a, [t.tipo]: v }))}
                        placeholder="0,00"
                        required
                        className="w-40 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
                      />
                      <button
                        type="button"
                        onClick={() => setValores((a) => ({ ...a, [t.tipo]: paraTexto(disponivel) }))}
                        className="rounded-lg bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
                      >
                        Total
                      </button>
                    </div>
                    <p className={`mt-1 text-xs ${linha?.excede ? "text-red-400" : "text-muted"}`}>
                      {linha?.excede ? "Passa do seu saldo disponível." : t.dica}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {haPlrOuBonus && (
          <p className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs leading-relaxed text-sky-200">
            Rendimento e bônus transferidos chegam disponíveis na hora pra quem recebe, mas não podem ser sacados:
            só reaplicados. O lote da reaplicação tem carência de 120 dias, e só depois disso poderá ser sacado.
          </p>
        )}

        <button
          type="submit"
          disabled={!podeEnviar}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-50"
        >
          {pending ? "Transferindo..." : "Confirmar transferência"}
        </button>
      </form>
    </div>
  );
}
