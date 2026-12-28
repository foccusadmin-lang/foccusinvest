import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { identificar, selectIdentificacao } from "@/lib/identificacao";
import { coletarHistorico, historicoParaCsv, historicoParaPdf, SECOES_HISTORICO } from "@/lib/historico-export";
import { nomeDeArquivo, respostaCsv, respostaPdf } from "@/lib/exportacao";
import { lerParametros } from "@/lib/parametros-download";

export const maxDuration = 60;

/** Histórico de um investidor (userId) ou de todos — só admin. O geral sai sempre em CSV. */
export async function GET(request: Request) {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return new Response("Acesso negado.", { status: 403 });

  const { secao, ano, formato, userId } = lerParametros(request.url);
  const usuario = userId
    ? await prisma.user.findUnique({ where: { id: userId }, select: selectIdentificacao })
    : null;
  if (userId && !usuario) return new Response("Investidor não encontrado.", { status: 404 });
  const investidor = usuario ? identificar(usuario) : null;

  const linhas = await coletarHistorico({ userId, secao, ano });
  await prisma.logAuditoria.create({
    data: {
      userId: session.user.id,
      acao: "baixar_historico",
      detalhes: `${investidor?.email ?? "todos os investidores"} | ${SECOES_HISTORICO[secao]} | ${ano ?? "todos os períodos"}`,
    },
  });

  const nome = `historico-${secao}-${ano ?? "completo"}-${investidor ? nomeDeArquivo(investidor.nome) : "geral"}`;
  if (formato === "csv" || !investidor) return respostaCsv(`${nome}.csv`, historicoParaCsv(linhas));
  const titulo = `${SECOES_HISTORICO[secao]}${ano ? ` — ${ano}` : ""}`;
  return respostaPdf(`${nome}.pdf`, await historicoParaPdf(investidor, linhas, titulo));
}
