"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatMoeda } from "@/lib/format";
import { MoneyInput } from "@/components/ui/money-input";
import { transferirSaldo } from "./actions";

export type UsuarioTransferencia = {
  id: string;
  nome: string;
  email: string;
  capital: number;
  rendimento: number;
  bonus: number;
};

type Tipo = "CAPITAL" | "RENDIMENTO" | "BONUS";

const TIPOS: { tipo: Tipo; campo: "capital" | "rendimento" | "bonus"; rotulo: string; dica: string }[] = [
  { tipo: "CAPITAL", campo: "capital", rotulo: "Capital", dica: "vira um lote novo com carência de 90 dias no destino" },
  { tipo: "RENDIMENTO", campo: "rendimento", rotulo: "Rendimento (PLR)", dica: "fica disponível na hora no destino; não inclui incentivo de liderança" },
  { tipo: "BONUS", campo: "bonus", rotulo: "Bônus", dica: "fica disponível na hora no destino" },
];

function paraNumero(texto: string): number {
  return Number(texto.replace(/\./g, "").replace(",", ".")) || 0;
}

function paraTexto(valor: number): string {
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function TransferenciaForm({ usuarios }: { usuarios: UsuarioTransferencia[] }) {
  const [busca, setBusca] = useState("");
  const [origemId, setOrigemId] = useState<string | null>(null);
  const [destinoId, setDestinoId] = useState<string | null>(null);
  const [selecionados, setSelecionados] = useState<Tipo[]>([]);
  const [valores, setValores] = useState<Record<Tipo, string>>({ CAPITAL: "", RENDIMENTO: "", BONUS: "" });
  const [state, action, pending] = useActionState(transferirSaldo, undefined);
  const router = useRouter();
  const processado = useRef(false);

  useEffect(() => {
    if (state?.sucesso && !processado.current) {
      processado.current = true;
      router.refresh();
      setSelecionados([]);
      setValores({ CAPITAL: "", RENDIMENTO: "", BONUS: "" });
    }
    if (state?.error) processado.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return usuarios;
    return usuarios.filter(
      (u) => u.nome.toLowerCase().includes(termo) || u.email.toLowerCase().includes(termo)
    );
  }, [usuarios, busca]);

  const origem = usuarios.find((u) => u.id === origemId) ?? null;
  const destino = usuarios.find((u) => u.id === destinoId) ?? null;

  function alternarTipo(tipo: Tipo) {
    processado.current = false;
    setSelecionados((atual) => (atual.includes(tipo) ? atual.filter((t) => t !== tipo) : [...atual, tipo]));
  }

  const linhas = TIPOS.filter((t) => selecionados.includes(t.tipo)).map((t) => {
    const disponivel = origem ? origem[t.campo] : 0;
    const valor = paraNumero(valores[t.tipo]);
    return { ...t, disponivel, valor, excede: !!origem && valor > disponivel + 0.005 };
  });
  const algumInvalido = linhas.some((l) => l.valor <= 0 || l.excede);
  const podeEnviar = !!origem && !!destino && linhas.length > 0 && !algumInvalido && !pending;

  function confirmarEnvio(e: React.FormEvent<HTMLFormElement>) {
    if (!origem || !destino || !podeEnviar) {
      e.preventDefault();
      return;
    }
    const itens = linhas.map((l) => `• ${l.rotulo}: ${formatMoeda(l.valor)}`).join("\n");
    const confirmado = window.confirm(
      `Confirma transferir de "${origem.nome}" (${origem.email}) para "${destino.nome}" (${destino.email})?\n\n${itens}\n\nEssa ação não pode ser desfeita.`
    );
    if (!confirmado) e.preventDefault();
  }

  return (
    <div className="mt-6 space-y-4">
      {state?.sucesso && (
        <p className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
          {state.sucesso}
        </p>
      )}
      {state?.error && (
        <p className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
          {state.error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SelecaoResumo titulo="Origem" usuario={origem} tom="red" onLimpar={() => setOrigemId(null)} />
        <SelecaoResumo titulo="Destino" usuario={destino} tom="emerald" onLimpar={() => setDestinoId(null)} />
      </div>

      <form action={action} onSubmit={confirmarEnvio} className="space-y-3 rounded-2xl border border-border bg-surface p-4">
        <input type="hidden" name="origemUserId" value={origemId ?? ""} />
        <input type="hidden" name="destinoUserId" value={destinoId ?? ""} />

        <p className="text-sm font-medium text-foreground/90">O que transferir (marque um, dois ou os três)</p>
        <div className="space-y-2">
          {TIPOS.map((t) => {
            const marcado = selecionados.includes(t.tipo);
            const disponivel = origem ? origem[t.campo] : 0;
            const linha = linhas.find((l) => l.tipo === t.tipo);
            return (
              <div
                key={t.tipo}
                className={`rounded-lg border px-3 py-2 ${marcado ? "border-gold/50 bg-surface-2" : "border-border bg-surface-2"}`}
              >
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="tipos"
                    value={t.tipo}
                    checked={marcado}
                    onChange={() => alternarTipo(t.tipo)}
                    className="accent-gold"
                  />
                  <span className="font-medium text-foreground">{t.rotulo}</span>
                  <span className="text-xs text-muted">
                    {origem ? `disponível na origem: ${formatMoeda(disponivel)}` : "escolha a origem"}
                  </span>
                </label>
                {marcado && (
                  <div className="mt-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <MoneyInput
                        name={`valor_${t.tipo}`}
                        value={valores[t.tipo]}
                        onValueChange={(v) => setValores((atual) => ({ ...atual, [t.tipo]: v }))}
                        placeholder="0,00"
                        required
                        className="w-40 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
                      />
                      <button
                        type="button"
                        disabled={!origem || disponivel <= 0}
                        onClick={() => setValores((atual) => ({ ...atual, [t.tipo]: paraTexto(disponivel) }))}
                        className="rounded-lg bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-40"
                      >
                        Total
                      </button>
                    </div>
                    <p className={`mt-1 text-xs ${linha?.excede ? "text-red-400" : "text-muted"}`}>
                      {linha?.excede ? "Passa do saldo disponível na origem." : t.dica}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="submit"
          disabled={!podeEnviar}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-50"
        >
          {pending ? "Transferindo..." : "Confirmar transferência"}
        </button>
      </form>

      <div>
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          type="text"
          placeholder="Buscar por nome ou e-mail..."
          className="w-full max-w-md rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
        />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-surface-2 text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Investidor</th>
              <th className="px-4 py-3">Capital</th>
              <th className="px-4 py-3">Rendimento (PLR)</th>
              <th className="px-4 py-3">Bônus</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtrados.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted">
                  Nenhum investidor ativo encontrado.
                </td>
              </tr>
            ) : (
              filtrados.map((u) => (
                <tr key={u.id} className="bg-surface">
                  <td className="px-4 py-3">
                    <p className="font-medium text-foreground">{u.nome}</p>
                    <p className="text-xs text-muted">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 font-semibold text-foreground">{formatMoeda(u.capital)}</td>
                  <td className="px-4 py-3 text-foreground">{formatMoeda(u.rendimento)}</td>
                  <td className="px-4 py-3 text-foreground">{formatMoeda(u.bonus)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setOrigemId(u.id)}
                        disabled={destinoId === u.id}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                          origemId === u.id
                            ? "bg-red-500 text-black"
                            : "bg-red-500/15 text-red-300 hover:bg-red-500/25"
                        }`}
                      >
                        Origem
                      </button>
                      <button
                        type="button"
                        onClick={() => setDestinoId(u.id)}
                        disabled={origemId === u.id}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                          destinoId === u.id
                            ? "bg-emerald-500 text-black"
                            : "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                        }`}
                      >
                        Destino
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SelecaoResumo({
  titulo,
  usuario,
  tom,
  onLimpar,
}: {
  titulo: string;
  usuario: UsuarioTransferencia | null;
  tom: "red" | "emerald";
  onLimpar: () => void;
}) {
  const cores =
    tom === "red"
      ? "border-red-500/30 bg-red-500/10 text-red-300"
      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";

  return (
    <div className={`rounded-2xl border p-4 ${cores}`}>
      <p className="text-xs font-semibold uppercase tracking-wider">{titulo}</p>
      {usuario ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <div>
            <p className="font-semibold text-foreground">{usuario.nome}</p>
            <p className="text-xs text-muted">{usuario.email}</p>
            <p className="mt-1 text-sm font-semibold">{formatMoeda(usuario.capital)} de capital</p>
            <p className="text-xs">
              {formatMoeda(usuario.rendimento)} de rendimento · {formatMoeda(usuario.bonus)} de bônus
            </p>
          </div>
          <button
            type="button"
            onClick={onLimpar}
            className="shrink-0 rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold text-muted hover:bg-white/15"
          >
            Trocar
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">Selecione na lista abaixo.</p>
      )}
    </div>
  );
}
