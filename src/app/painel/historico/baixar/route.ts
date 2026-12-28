import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { coletarHistorico, historicoParaCsv, historicoParaPdf, SECOES_HISTORICO } from "@/lib/historico-export";
import { nomeDeArquivo, respostaCsv, respostaPdf } from "@/lib/exportacao";
import { lerParametros } from "@/lib/parametros-download";

/** Histórico do PRÓPRIO investidor — o id vem só da sessão, nunca da URL. */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return new Response("Não autenticado.", { status: 401 });
  const userId = session.user.id;

  const { secao, ano, formato } = lerParametros(request.url);
  const linhas = await coletarHistorico({ userId, secao, ano });
  const nome = `historico-${secao}-${ano ?? "completo"}`;
  if (formato === "csv") return respostaCsv(`${nome}.csv`, historicoParaCsv(linhas));

  const usuario = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: selectIdentificacao });
  const investidor = identificar(usuario);
  const titulo = `${SECOES_HISTORICO[secao]}${ano ? ` — ${ano}` : ""}`;
  return respostaPdf(`${nome}-${nomeDeArquivo(investidor.nome)}.pdf`, await historicoParaPdf(investidor, linhas, titulo));
}
