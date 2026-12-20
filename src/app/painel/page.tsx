import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { PainelDashboard } from "@/components/painel/dashboard";
import { getResumoCarteira } from "@/lib/carteira";
import { janelaSaqueAberta } from "@/lib/janela-saque";
import { obterLiberacaoAtivaDoUsuario } from "@/lib/emergencia";
import { getConfiguracao } from "@/lib/configuracao";
import { obterVitrineOperacaoAtiva } from "@/lib/estrategia";
import { obterComparativoRentabilidade } from "@/lib/indices-mercado";
import { usuarioTemServicoAtivo } from "@/lib/servicos-contratacao";
import { secoesDaConfiguracao } from "@/lib/secoes-painel";
import { bloqueioDaConfiguracao } from "@/lib/bloqueio-saque";

export default async function PainelPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    include: {
      pessoaFisica: true,
      pessoaJuridica: true,
      indicadoPor: { select: { codigoIndicacao: true } },
    },
  });
  if (!user) redirect("/login");

  // Checa os dados de verdade (CPF/CNPJ cadastrado), não só o status — uma conta pode ter
  // sido criada por outro caminho (ex: admin cria por e-mail) sem nunca preencher isso, e o
  // status sozinho não pega esse caso. Sem dado, cadastro obrigatório antes de mais nada.
  if (session.user.perfil !== "ADMIN" && !user.pessoaFisica && !user.pessoaJuridica) {
    redirect("/onboarding/cadastro");
  }

  const primeiroNome =
    user.pessoaFisica?.nomeCompleto.split(" ")[0] ??
    user.pessoaJuridica?.nomeFantasia ??
    user.name?.split(" ")[0] ??
    "Usuário";

  const resumo = await getResumoCarteira(user.id);
  const liberacaoEmergencial = await obterLiberacaoAtivaDoUsuario(user.id);
  const reaplicacaoAutomaticaServicoAtivo = await usuarioTemServicoAtivo(user.id, "REAPLICACAO_AUTOMATICA");
  const saqueEmergenciaServicoAtivo = await usuarioTemServicoAtivo(user.id, "SAQUE_EMERGENCIA");
  const transferenciaServicoAtivo = await usuarioTemServicoAtivo(user.id, "TRANSFERENCIA_USUARIOS");
  const configuracao = await getConfiguracao();
  const secoesPainel = secoesDaConfiguracao(configuracao);
  // Só busca o que de fato vai ser exibido (a vitrine alimenta Estratégia, Comparativo e o Perfil
  // de operação; o comparativo com índices só serve ao bloco de Rentabilidade versus índices).
  const vitrineOperacao =
    secoesPainel.estrategia || secoesPainel.comparativo || secoesPainel.perfilOperacao
      ? await obterVitrineOperacaoAtiva()
      : null;
  const comparativoRentabilidade = secoesPainel.rentabilidadeIndices
    ? await obterComparativoRentabilidade(6)
    : [];

  const aportesAnteriores = await prisma.aplicacao.count({
    where: {
      userId: user.id,
      origem: "NOVA_APLICACAO",
      status: { in: ["CONFIRMADA", "SAQUE_SOLICITADO", "RETIRADA"] },
    },
  });

  const ehLider = session.user.perfil === "LIDER";
  const indicadosDiretos = ehLider
    ? (
        await prisma.user.findMany({
          where: { indicadoPorId: user.id },
          include: { pessoaFisica: true, pessoaJuridica: true },
          orderBy: { createdAt: "desc" },
        })
      ).map((u) => ({
        id: u.id,
        nome: u.pessoaFisica?.nomeCompleto ?? u.pessoaJuridica?.razaoSocial ?? u.name ?? u.email,
        email: u.email,
        statusCadastro: u.statusCadastro,
        criadoEm: u.createdAt,
      }))
    : [];

  return (
    <PainelDashboard
      usuario={{
        primeiroNome,
        foto: user.image,
        statusCadastro: user.statusCadastro,
        codigoIndicacao: user.codigoIndicacao,
        moeda: "BRL",
        ehAdmin: session.user.perfil === "ADMIN",
        liberacaoEmergencial,
        primeiroAporteElegivelIndicacao: aportesAnteriores === 0,
        codigoIndicadorFixo: user.indicadoPor?.codigoIndicacao ?? null,
        modoBonusIndicacao: configuracao.modoBonusIndicacao,
        ehLider,
        indicadosDiretos,
        aplicacaoBensAtiva: configuracao.aplicacaoBensAtiva,
        reaplicacaoAutomatica: user.reaplicacaoAutomatica,
        reaplicacaoAutomaticaServicoAtivo,
        saqueEmergenciaServicoAtivo,
        transferenciaServicoAtivo,
        bloqueioSaque: bloqueioDaConfiguracao(configuracao),
      }}
      resumo={resumo}
      janelaSaqueAberta={janelaSaqueAberta()}
      secoesPainel={secoesPainel}
      vitrineOperacao={
        vitrineOperacao
          ? {
              ...vitrineOperacao,
              serieComparativo: vitrineOperacao.serieComparativo.map((p) => ({
                data: p.data.toISOString().slice(0, 10),
                acumulado: p.acumulado,
              })),
            }
          : null
      }
      comparativoRentabilidade={comparativoRentabilidade.map((p) => ({
        mes: p.mes.toISOString().slice(0, 10),
        foccus: p.foccus,
        foccusOrigem: p.foccusOrigem,
        valores: p.valores,
      }))}
    />
  );
}
