import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { coletarInformes, informesParaCsv, informesParaPdf, anosDeInforme } from "@/lib/informe-rendimentos";
import { garantirFechamentoAnual } from "@/lib/fechamento-anual";
import { nomeDeArquivo, respostaCsv, respostaPdf } from "@/lib/exportacao";
import { lerParametros } from "@/lib/parametros-download";

export const maxDuration = 60;

/** Informe de Rendimentos de um investidor (userId) ou de todos — só admin. */
export async function GET(request: Request) {
  const session = await auth();
  if (session?.user?.perfil !== "ADMIN") return new Response("Acesso negado.", { status: 403 });

  await garantirFechamentoAnual();
  const parametros = lerParametros(request.url);
  const ano = parametros.ano ?? anosDeInforme()[0];
  const informes = await coletarInformes({ userId: parametros.userId, ano });
  if (parametros.userId && informes.length === 0) return new Response("Investidor não encontrado.", { status: 404 });

  await prisma.logAuditoria.create({
    data: {
      userId: session.user.id,
      acao: "baixar_informe_rendimentos",
      detalhes: `${parametros.userId ? informes[0].email : "todos os investidores"} | ${ano}`,
    },
  });

  const sufixo = parametros.userId ? nomeDeArquivo(informes[0].nome) : "todos";
  const nome = `informe-de-rendimentos-${ano}-${sufixo}`;
  if (parametros.formato === "csv") return respostaCsv(`${nome}.csv`, informesParaCsv(informes));
  return respostaPdf(`${nome}.pdf`, await informesParaPdf(informes));
}
