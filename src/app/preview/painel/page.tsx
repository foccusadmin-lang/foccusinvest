import { PainelDashboard } from "@/components/painel/dashboard";
import { ultimasSextas } from "@/lib/datas";
import { janelaSaqueAberta } from "@/lib/janela-saque";
import { SECOES_PAINEL, SECOES_PAINEL_PADRAO } from "@/lib/secoes-painel";

// `?ocultar=perfilOperacao,comparativo` simula o admin desligando esses blocos na Vitrine de Operação.
// `?lider=1` simula um líder: PLR R$ 32,44 e incentivo R$ 48,05 em cartões separados.
export default async function PreviewPainelPage({
  searchParams,
}: {
  searchParams: Promise<{ ocultar?: string; lider?: string; bloqueado?: string }>;
}) {
  const { ocultar, lider, bloqueado } = await searchParams;
  const ehLider = lider === "1";
  const ocultos = new Set((ocultar ?? "").split(",").map((c) => c.trim()));
  const secoesPainel = { ...SECOES_PAINEL_PADRAO };
  for (const s of SECOES_PAINEL) if (ocultos.has(s.chave)) secoesPainel[s.chave] = false;

  const sextas = ultimasSextas(8);
  const valores = [42.1, 38.5, 51.2, 47.8, 60.3, 55.9, 64.1, 71.42];

  return (
    <PainelDashboard
      usuario={{
        primeiroNome: "Waldir",
        statusCadastro: "APROVADO",
        codigoIndicacao: "7K2QX-WALDIR",
        moeda: "BRL",
        modoBonusIndicacao: "MANUAL",
        ehLider,
        transferenciaServicoAtivo: true,
        bloqueioSaque:
          bloqueado === "1"
            ? { capital: true, rendimento: true, mensagem: "Saques pausados temporariamente.\n\nExemplo de comunicado do administrador." }
            : undefined,
      }}
      resumo={{
        capitalPrincipal: 4506.17,
        capitalCarencia: 1200,
        capitalDisponivel: 31.99,
        capitalPrincipalUsdt: 0,
        capitalCarenciaUsdt: 0,
        capitalDisponivelUsdt: 0,
        aportesEmAnaliseUsdt: 0,
        distribuicoesAcumuladas: valores.reduce((a, b) => a + b, 0),
        // Líder: o total de rendimento (PLR + incentivo) é 80,49, mas o cartão mostra só o PLR (32,44).
        distribuicoesDisponiveis: ehLider ? 80.49 : 71.42,
        rendimentoSacavel: ehLider ? 80.49 : 71.42,
        rendimentoTransferidoDisponivel: 0,
        bonusTransferidoDisponivel: 0,
        capitalCarenciaEmergencia: 0,
        plrAcumulado: valores.reduce((a, b) => a + b, 0),
        plrDisponivel: ehLider ? 32.44 : 71.42,
        bonusIndicacao: 0,
        incentivoLiderancaAcumulado: ehLider ? 218.14 : 0,
        incentivoLiderancaDisponivel: ehLider ? 48.05 : 0,
        valoresReaplicados: 103,
        valoresReaplicadosAutomaticamente: 103,
        valoresEmProcessamento: 0,
        saquesPendentes: 0,
        aportesEmAnalise: 0,
        totalDoacoes: 0,
        rentabilidadePeriodo: 1.6,
        proximaLiberacao: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        historicoRendimentos: sextas.map((data, i) => ({ data, valor: valores[i] })),
      }}
      janelaSaqueAberta={janelaSaqueAberta()}
      secoesPainel={secoesPainel}
      vitrineOperacao={{
        nome: "Estratégia WEM",
        moedas: "USD, EUR, XAU (Ouro)",
        ativa: true,
        esperadoMin: 1.5,
        esperadoMax: 4.0,
        acumulado: 4.57,
        ontem: 0.2,
        serieComparativo: [
          "2026-08-02", "2026-08-03", "2026-08-04", "2026-08-05", "2026-08-06",
          "2026-08-07", "2026-08-10", "2026-08-11", "2026-08-12", "2026-08-13",
          "2026-08-14", "2026-08-17", "2026-08-18", "2026-08-19", "2026-08-20",
        ].map((data, i) => ({
          data,
          acumulado: [0.2, 0.4, 0.6, 0.9, 1.1, 1.4, 1.7, 2.0, 2.3, 3.4, 3.7, 4.0, 4.3, 4.5, 4.57][i],
        })),
      }}
    />
  );
}
