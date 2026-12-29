"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  despublicarDocumentoIrt,
  enviarCadastroIrt,
  enviarDocumentoIrt,
  excluirDocumentoIrt,
  forcarInformeIrt,
  publicarDocumentosIrt,
  vincularDocumentoIrt,
} from "./actions";

export type DocumentoLinha = {
  id: string;
  nomeReferencia: string;
  loginIrt: string | null;
  registros: number | null;
  formato: string;
  publicado: boolean;
  investidor: string | null;
  aprovado: boolean;
  userId: string | null;
  /** Situação no Informe de Rendimentos; null = sem investidor ou arquivo em PDF. */
  informe: {
    soma: boolean;
    forcado: boolean;
    capitalIrt: number;
    capitalFoccus: number;
    motivo: string | null;
    aviso: string | null;
  } | null;
  /** Cadastro do IRT comparado com a conta da Foccus. */
  conferencia: {
    comCadastro: boolean;
    confirmado: boolean;
    sinais: Record<"documento" | "email" | "telefone" | "nome", "igual" | "diferente" | "sem dado"> | null;
    motivo: string | null;
    sugestao: { id: string; rotulo: string } | null;
    candidatos: string[];
  };
};

const SINAIS = { documento: "CPF/CNPJ", email: "e-mail", telefone: "telefone", nome: "nome" } as const;
const MARCAS = {
  igual: { marca: "✓", cor: "text-emerald-300" },
  diferente: { marca: "✗", cor: "text-amber-300" },
  "sem dado": { marca: "—", cor: "text-muted" },
} as const;

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const ABAS = {
  conferir: "A conferir",
  semInvestidor: "Sem investidor",
  publicados: "Publicados",
} as const;

const BOTAO = "rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-40";

export function DocumentosIrt({
  documentos,
  investidores,
  contasNoCadastro,
}: {
  documentos: DocumentoLinha[];
  investidores: { id: string; rotulo: string }[];
  contasNoCadastro: number;
}) {
  const [aba, setAba] = useState<keyof typeof ABAS>("conferir");
  const [busca, setBusca] = useState("");
  const [progresso, setProgresso] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [pendente, iniciar] = useTransition();
  const router = useRouter();

  const grupos = {
    conferir: documentos.filter((d) => !d.publicado && d.investidor),
    semInvestidor: documentos.filter((d) => !d.publicado && !d.investidor),
    publicados: documentos.filter((d) => d.publicado),
  };
  const termo = busca.trim().toLowerCase();
  const visiveis = grupos[aba].filter(
    (d) => !termo || `${d.nomeReferencia} ${d.investidor ?? ""} ${d.loginIrt ?? ""}`.toLowerCase().includes(termo)
  );
  const publicaveis = visiveis.filter((d) => !d.publicado && d.aprovado && d.conferencia.confirmado);
  const foraDoInforme = documentos.filter((d) => d.informe && !d.informe.soma && !d.informe.forcado).length;

  async function enviarCadastro(arquivo: File | undefined) {
    if (!arquivo) return;
    setProgresso("Carregando o cadastro do IRT...");
    const dados = new FormData();
    dados.set("arquivo", arquivo);
    try {
      setProgresso((await enviarCadastroIrt(dados)).mensagem);
    } catch {
      setProgresso("Falha ao carregar o cadastro, tente de novo.");
    }
    router.refresh();
  }

  async function enviar(arquivos: FileList | null) {
    if (!arquivos?.length) return;
    const lista = Array.from(arquivos).filter((a) => /\.(html?|pdf)$/i.test(a.name));
    const problemas: string[] = [];
    let enviados = 0;
    for (let i = 0; i < lista.length; i++) {
      setProgresso(`Enviando ${i + 1} de ${lista.length}...`);
      const dados = new FormData();
      dados.set("arquivo", lista[i]);
      try {
        const r = await enviarDocumentoIrt(dados);
        if (r.ok) enviados++;
        else problemas.push(`${lista[i].name}: ${r.mensagem}`);
      } catch {
        problemas.push(`${lista[i].name}: falha no envio, tente de novo.`);
      }
    }
    setProgresso(`${enviados} de ${lista.length} arquivo(s) enviado(s).`);
    setAvisos(problemas);
    router.refresh();
  }

  function executar(acao: () => Promise<unknown>) {
    iniciar(async () => {
      await acao();
      router.refresh();
    });
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-2xl border border-gold/40 bg-surface p-4">
        <p className="text-sm font-semibold text-gold-light">1. Cadastro do IRT (CSV)</p>
        <p className="mt-1 text-xs text-muted">
          Traz CPF/CNPJ, e-mail e telefone de cada código do IRT, pra conferir de quem é cada histórico.{" "}
          {contasNoCadastro ? `Carregado: ${contasNoCadastro} conta(s).` : "Ainda não foi carregado."}
        </p>
        <input
          type="file"
          accept=".csv"
          onChange={(e) => enviarCadastro(e.target.files?.[0])}
          className="mt-3 block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-gold/15 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-gold-light"
        />
      </div>

      <div className="rounded-2xl border border-gold/40 bg-surface p-4">
        <p className="text-sm font-semibold text-gold-light">2. Enviar históricos (HTML ou PDF)</p>
        <p className="mt-1 text-xs text-muted">
          Pode selecionar todos os arquivos de uma vez. Cada um é ligado ao investidor pelo CPF/CNPJ, e-mail,
          telefone e nome; os que não baterem você escolhe na lista.
        </p>
        <input
          type="file"
          multiple
          accept=".html,.htm,.pdf"
          onChange={(e) => enviar(e.target.files)}
          className="mt-3 block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-gold file:px-4 file:py-2 file:text-sm file:font-semibold file:text-black"
        />
        {progresso && <p className="mt-2 text-sm text-foreground">{progresso}</p>}
        {avisos.length > 0 && (
          <ul className="mt-2 max-h-40 overflow-y-auto text-xs text-amber-300">
            {avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(ABAS) as (keyof typeof ABAS)[]).map((chave) => (
          <button
            key={chave}
            type="button"
            onClick={() => setAba(chave)}
            className={`${BOTAO} ${aba === chave ? "bg-gold text-black" : "bg-gold/15 text-gold-light"}`}
          >
            {ABAS[chave]} ({grupos[chave].length})
          </button>
        ))}
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome, e-mail ou código..."
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-foreground outline-none focus:border-gold/60"
        />
        {aba === "conferir" && (
          <button
            type="button"
            disabled={pendente || publicaveis.length === 0}
            onClick={() => {
              if (
                window.confirm(
                  `Publicar ${publicaveis.length} documento(s) com os dados conferidos? Cada investidor passa a ver o arquivo ligado a ele.`
                )
              ) {
                executar(() => publicarDocumentosIrt(publicaveis.map((d) => d.id)));
              }
            }}
            className={`${BOTAO} bg-emerald-500 text-black`}
          >
            Publicar os {publicaveis.length} conferidos
          </button>
        )}
      </div>

      <p className="text-xs text-muted">
        O Informe de Rendimentos de 2026 registra as movimentações do IRT de quem está publicado. Nada disso altera
        saldo: o valor que veio do IRT é o ajuste que já está na Foccus.{" "}
        {foraDoInforme > 0 && `${foraDoInforme} documento(s) ficam fora do informe até você conferir.`}
      </p>

      <datalist id="investidores-irt">
        {investidores.map((i) => (
          <option key={i.id} value={i.rotulo} />
        ))}
      </datalist>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-surface-2 text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Nome no arquivo</th>
              <th className="px-4 py-3">Investidor na Foccus</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visiveis.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-muted">
                  Nenhum documento aqui.
                </td>
              </tr>
            )}
            {visiveis.map((d) => (
              <tr key={d.id} className="bg-surface">
                <td className="px-4 py-3">
                  <p className="font-medium text-foreground">{d.nomeReferencia}</p>
                  <p className="text-xs text-muted">
                    {d.loginIrt ?? d.formato}
                    {d.registros ? ` · ${d.registros} registros` : ""}
                  </p>
                </td>
                <td className="px-4 py-3">
                  <input
                    key={`${d.id}:${d.investidor ?? ""}`}
                    list="investidores-irt"
                    defaultValue={d.investidor ?? ""}
                    disabled={d.publicado || pendente}
                    placeholder="Digite o nome ou e-mail..."
                    onChange={(e) => {
                      const escolhido = investidores.find((i) => i.rotulo === e.target.value);
                      if (escolhido) executar(() => vincularDocumentoIrt(d.id, escolhido.id));
                      else if (e.target.value === "" && d.investidor) executar(() => vincularDocumentoIrt(d.id, null));
                    }}
                    className="w-full min-w-72 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-foreground outline-none focus:border-gold/60 disabled:opacity-70"
                  />
                  <div className="mt-1 text-xs">
                    {d.conferencia.sinais && (
                      <p className="flex flex-wrap gap-x-3">
                        {(Object.keys(SINAIS) as (keyof typeof SINAIS)[]).map((campo) => {
                          const { marca, cor } = MARCAS[d.conferencia.sinais![campo]];
                          return (
                            <span key={campo} className={cor}>
                              {SINAIS[campo]} {marca}
                            </span>
                          );
                        })}
                      </p>
                    )}
                    {d.conferencia.motivo && <p className="text-amber-300">Conferir: {d.conferencia.motivo}.</p>}
                    {d.conferencia.candidatos.length > 0 && (
                      <p className="text-muted">Possíveis: {d.conferencia.candidatos.join(" | ")}</p>
                    )}
                    {d.conferencia.sugestao && !d.publicado && (
                      <button
                        type="button"
                        disabled={pendente}
                        onClick={() => executar(() => vincularDocumentoIrt(d.id, d.conferencia.sugestao!.id))}
                        className="font-semibold text-gold-light underline disabled:opacity-40"
                      >
                        Usar {d.conferencia.sugestao.rotulo}
                      </button>
                    )}
                  </div>
                  {d.investidor && !d.aprovado && (
                    <p className="mt-1 text-xs text-amber-300">Cadastro ainda não aprovado: não dá pra publicar.</p>
                  )}
                  {d.informe && d.userId && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <span className={d.informe.soma ? "text-emerald-300" : "text-amber-300"}>
                        {d.informe.soma
                          ? "Informe: entra"
                          : `Informe: ${d.informe.forcado ? "somado por você" : "não entra"} (${d.informe.motivo})`}
                        {(d.informe.motivo ?? d.informe.aviso) &&
                          ` · capital IRT ${reais(d.informe.capitalIrt)}, Foccus ${reais(d.informe.capitalFoccus)}`}
                      </span>
                      {!d.informe.soma && (
                        <button
                          type="button"
                          disabled={pendente}
                          onClick={() => {
                            const forcar = !d.informe!.forcado;
                            if (!forcar || window.confirm(`Somar o IRT no informe de "${d.nomeReferencia}" mesmo sem conferir sozinho?`)) {
                              executar(() => forcarInformeIrt(d.userId!, forcar));
                            }
                          }}
                          className="font-semibold text-gold-light underline disabled:opacity-40"
                        >
                          {d.informe.forcado ? "Deixar de somar" : "Somar mesmo assim"}
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-2">
                    <a href={`/restrito/documentos-irt/${d.id}`} className={`${BOTAO} bg-sky-500/15 text-sky-300`}>
                      Conferir
                    </a>
                    {d.publicado ? (
                      <button
                        type="button"
                        disabled={pendente}
                        onClick={() => executar(() => despublicarDocumentoIrt(d.id))}
                        className={`${BOTAO} bg-amber-500/15 text-amber-300`}
                      >
                        Despublicar
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={pendente || !d.aprovado}
                          onClick={() => {
                            if (
                              d.conferencia.confirmado ||
                              window.confirm(`Os dados de "${d.nomeReferencia}" não foram confirmados sozinhos. Publicar mesmo assim?`)
                            ) {
                              executar(() => publicarDocumentosIrt([d.id]));
                            }
                          }}
                          className={`${BOTAO} bg-emerald-500/15 text-emerald-300`}
                        >
                          Publicar
                        </button>
                        <button
                          type="button"
                          disabled={pendente}
                          onClick={() => {
                            if (window.confirm(`Excluir o documento de "${d.nomeReferencia}"?`)) {
                              executar(() => excluirDocumentoIrt(d.id));
                            }
                          }}
                          className={`${BOTAO} bg-red-500/15 text-red-300`}
                        >
                          Excluir
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
