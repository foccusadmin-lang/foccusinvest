/** Falhas em que a consulta nem chegou a rodar no banco (sem conexão disponível, pooler lotado,
 *  banco inalcançável) — repetir é seguro mesmo numa escrita. P2024: pool esgotado · P2039/EMAXCONN:
 *  pooler do Supabase sem vaga · P1001/P1002: banco inalcançável / timeout ao conectar. */
const CODIGOS_SEM_EXECUCAO = new Set(["P2024", "P2039", "P1001", "P1002"]);
/** Conexão que caiu no meio (P1008 timeout, P1017 servidor fechou a conexão): só repete leitura. */
const CODIGOS_CONEXAO_CAIU = new Set(["P1008", "P1017"]);

function textoDoErro(e: unknown): string {
  return e instanceof Error ? `${e.message} ${(e as { cause?: { message?: string } }).cause?.message ?? ""}` : String(e);
}

export function ehFalhaDeConexaoTransitoria(e: unknown, somenteLeitura: boolean): boolean {
  const code = typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined;
  if (code && CODIGOS_SEM_EXECUCAO.has(code)) return true;
  if (/EMAXCONN|max client connections|Can't reach database server/i.test(textoDoErro(e))) return true;
  if (somenteLeitura) {
    if (code && CODIGOS_CONEXAO_CAIU.has(code)) return true;
    if (/Connection terminated|ECONNRESET|timeout exceeded when trying to connect/i.test(textoDoErro(e))) return true;
  }
  return false;
}

/** Repete `fn` quando falha por conexão passageira com o banco (até `tentativas`, com espera
 *  crescente). Usado no login, onde uma falha dessas aparecia pro usuário como "problema de
 *  configuração do servidor". */
export async function comRetentativaDeConexao<T>(
  fn: () => Promise<T>,
  { somenteLeitura, tentativas = 3, esperaMs = 300 }: { somenteLeitura: boolean; tentativas?: number; esperaMs?: number }
): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await fn();
    } catch (e) {
      if (tentativa >= tentativas || !ehFalhaDeConexaoTransitoria(e, somenteLeitura)) throw e;
      console.error(`Falha de conexão com o banco (tentativa ${tentativa}/${tentativas}), tentando de novo:`, e);
      await new Promise((r) => setTimeout(r, esperaMs * tentativa));
    }
  }
}

const OPERACOES_LEITURA = /^(find|count|aggregate|groupBy)/;

export function ehOperacaoDeLeitura(operacao: string): boolean {
  return OPERACOES_LEITURA.test(operacao);
}
