import { ehSecaoHistorico, type SecaoHistorico } from "@/lib/historico-export";
import { anosDeInforme } from "@/lib/informe-rendimentos";

/** Lê e valida os parâmetros dos downloads. Ano vazio = todos os períodos. */
export function lerParametros(url: string) {
  const q = new URL(url).searchParams;
  const secaoTexto = q.get("secao") ?? "tudo";
  const anoTexto = q.get("ano") ?? "";
  const ano = Number(anoTexto);
  return {
    secao: (ehSecaoHistorico(secaoTexto) ? secaoTexto : "tudo") as SecaoHistorico,
    ano: anosDeInforme().includes(ano) ? ano : undefined,
    formato: q.get("formato") === "csv" ? ("csv" as const) : ("pdf" as const),
    userId: (q.get("userId") ?? "").trim() || undefined,
  };
}
