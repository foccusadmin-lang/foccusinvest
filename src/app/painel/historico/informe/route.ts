import { auth } from "@/auth";
import { coletarInformes, informesParaPdf, anosDeInforme } from "@/lib/informe-rendimentos";
import { garantirFechamentoAnual } from "@/lib/fechamento-anual";
import { nomeDeArquivo, respostaPdf } from "@/lib/exportacao";
import { lerParametros } from "@/lib/parametros-download";

/** Informe de Rendimentos do PRÓPRIO investidor. */
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return new Response("Não autenticado.", { status: 401 });

  await garantirFechamentoAnual();
  const ano = lerParametros(request.url).ano ?? anosDeInforme()[0];
  const informes = await coletarInformes({ userId: session.user.id, ano });
  const nome = informes[0]?.nome ?? "investidor";
  return respostaPdf(`informe-de-rendimentos-${ano}-${nomeDeArquivo(nome)}.pdf`, await informesParaPdf(informes));
}
