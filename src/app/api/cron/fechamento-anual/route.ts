import { NextResponse } from "next/server";
import { garantirFechamentoAnual } from "@/lib/fechamento-anual";

/** Grava o saldo de 31/12 de todos os investidores. Roda às 00h05 (Brasília) de 1 a 3 de janeiro
 *  (ver vercel.json); só a primeira execução do ano grava alguma coisa. */
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  const resultado = await garantirFechamentoAnual();
  return NextResponse.json({ ok: true, ...resultado });
}
