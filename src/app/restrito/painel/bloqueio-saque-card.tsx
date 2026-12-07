"use client";

import { useActionState, useState } from "react";
import { definirBloqueioSaque } from "./config-actions";
import { MODELO_MENSAGEM_BLOQUEIO, TAMANHO_MAXIMO_MENSAGEM_BLOQUEIO } from "@/lib/bloqueio-saque";

export function BloqueioSaqueCard({
  capitalBloqueado,
  rendimentoBloqueado,
  mensagemAtual,
}: {
  capitalBloqueado: boolean;
  rendimentoBloqueado: boolean;
  mensagemAtual: string;
}) {
  const [state, action, pending] = useActionState(definirBloqueioSaque, undefined);
  const [capital, setCapital] = useState(capitalBloqueado);
  const [rendimento, setRendimento] = useState(rendimentoBloqueado);
  const [mensagem, setMensagem] = useState(mensagemAtual);

  const algumBloqueadoAgora = capitalBloqueado || rendimentoBloqueado;

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const quais = [capital && "capital", rendimento && "rendimentos"].filter(Boolean).join(" e ");
        const texto = quais
          ? `Bloquear o saque de ${quais} para TODOS os investidores? Eles passam a ver a sua mensagem ao tentar sacar.`
          : "Liberar os saques para todos os investidores?";
        if ((quais || algumBloqueadoAgora) && !confirm(texto)) e.preventDefault();
      }}
      className={`mb-3 rounded-2xl border p-4 ${
        algumBloqueadoAgora ? "border-red-500/50 bg-red-500/10" : "border-border bg-surface"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-semibold text-foreground">Bloqueio de Saques</span>
        <span className={`text-xs font-semibold ${algumBloqueadoAgora ? "text-red-300" : "text-emerald-300"}`}>
          {algumBloqueadoAgora
            ? `Bloqueado agora: ${[capitalBloqueado && "capital", rendimentoBloqueado && "rendimentos"].filter(Boolean).join(" e ")}`
            : "Saques liberados"}
        </span>
      </div>

      <input type="hidden" name="bloquearSaqueCapital" value={capital ? "1" : "0"} />
      <input type="hidden" name="bloquearSaqueRendimento" value={rendimento ? "1" : "0"} />
      <div className="mt-3 flex flex-wrap gap-5 text-sm text-foreground">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={capital} onChange={(e) => setCapital(e.target.checked)} className="h-4 w-4 accent-red-500" />
          Bloquear saque de capital
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={rendimento} onChange={(e) => setRendimento(e.target.checked)} className="h-4 w-4 accent-red-500" />
          Bloquear saque de rendimento
        </label>
      </div>

      <label className="mt-3 block text-sm">
        <span className="mb-1 flex flex-wrap items-center justify-between gap-2 text-muted">
          Mensagem que o cliente vê enquanto o saque estiver bloqueado
          <button
            type="button"
            onClick={() => {
              if (!mensagem.trim() || confirm("Substituir o texto atual pelo modelo?")) setMensagem(MODELO_MENSAGEM_BLOQUEIO);
            }}
            className="rounded-md bg-sky-500/15 px-2 py-1 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
          >
            Usar modelo
          </button>
        </span>
        <textarea
          name="mensagemSaqueBloqueado"
          value={mensagem}
          onChange={(e) => setMensagem(e.target.value)}
          maxLength={TAMANHO_MAXIMO_MENSAGEM_BLOQUEIO}
          rows={8}
          placeholder="Escreva o comunicado aos investidores..."
          className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-black hover:brightness-110 disabled:opacity-50"
        >
          {pending ? "Salvando..." : "Salvar"}
        </button>
        {state?.error && <span className="text-xs text-red-400">{state.error}</span>}
        {state?.sucesso && <span className="text-xs text-emerald-400">{state.sucesso}</span>}
      </div>

      <p className="mt-3 text-xs text-muted">
        Vale para os pedidos de saque feitos pelo próprio cliente, inclusive o saque de emergência pelo
        serviço contratado. O saque assistido e a liberação de emergência que você concede continuam
        funcionando, e pedidos já feitos continuam na fila de Saques. A mensagem também responde o
        cliente que perguntar sobre saque no chat.
      </p>
    </form>
  );
}
