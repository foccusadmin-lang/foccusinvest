import { Logo } from "@/components/logo";
import { SummaryCard } from "./summary-card";
import { RendimentosChart, type PontoRendimento } from "./rendimentos-chart";
import { AcoesRapidas, type IndicadoDireto } from "./acoes-rapidas";
import { HeaderMenu } from "./header-menu";
import { ViewSwitcher } from "@/components/admin/view-switcher";
import { ConvidarAmigoButton } from "./convidar-amigo-button";
import { VitrineOperacao, type VitrineOperacaoProps } from "./vitrine-operacao";
import { PerfilOperacaoCard } from "./perfil-operacao-card";
import { SECOES_PAINEL_PADRAO, type SecoesPainel } from "@/lib/secoes-painel";
import type { BloqueioSaque } from "@/lib/bloqueio-saque";
import { RentabilidadeVsIndices, type PontoComparativoClient } from "./rentabilidade-vs-indices";
import { formatMoeda, formatData } from "@/lib/format";
import { IconWallet, IconTrendingUp, IconGift, IconVerified, IconUsers } from "@/components/icons";
import type { LiberacaoAtiva } from "@/lib/emergencia";

export type ResumoFinanceiro = {
  capitalPrincipal: number;
  capitalCarencia: number;
  capitalDisponivel: number;
  // Saldo em USDT — totalmente separado do capital em R$ acima, nunca somado no mesmo total.
  capitalPrincipalUsdt: number;
  capitalCarenciaUsdt: number;
  capitalDisponivelUsdt: number;
  aportesEmAnaliseUsdt: number;
  distribuicoesAcumuladas: number;
  distribuicoesDisponiveis: number;
  // Parte do disponível que PODE ser sacada: tira o PLR recebido por transferência de outro investidor
  // (esse só pode ser reaplicado). Bônus nunca é sacado — só reaplicado.
  rendimentoSacavel: number;
  rendimentoTransferidoDisponivel: number;
  bonusTransferidoDisponivel: number;
  // Capital em carência que entra no saque de emergência (sem os lotes de 120 dias).
  capitalCarenciaEmergencia: number;
  // Só o PLR (sem o incentivo de liderança, que tem valores próprios abaixo).
  plrAcumulado: number;
  plrDisponivel: number;
  bonusIndicacao: number;
  incentivoLiderancaAcumulado: number;
  incentivoLiderancaDisponivel: number;
  valoresReaplicados: number;
  valoresReaplicadosAutomaticamente: number;
  valoresEmProcessamento: number;
  saquesPendentes: number;
  aportesEmAnalise: number;
  totalDoacoes: number;
  rentabilidadePeriodo: number;
  proximaLiberacao: Date | null;
  historicoRendimentos: PontoRendimento[];
};

export type PainelUsuario = {
  primeiroNome: string;
  foto?: string | null;
  statusCadastro: string;
  codigoIndicacao?: string | null;
  moeda?: "BRL" | "USD" | "USDT";
  ehAdmin?: boolean;
  liberacaoEmergencial?: LiberacaoAtiva | null;
  primeiroAporteElegivelIndicacao?: boolean;
  codigoIndicadorFixo?: string | null;
  modoBonusIndicacao?: "MANUAL" | "AUTOMATICO";
  ehLider?: boolean;
  indicadosDiretos?: IndicadoDireto[];
  aplicacaoBensAtiva?: boolean;
  reaplicacaoAutomatica?: boolean;
  reaplicacaoAutomaticaServicoAtivo?: boolean;
  saqueEmergenciaServicoAtivo?: boolean;
  transferenciaServicoAtivo?: boolean;
  /** Saques pausados pelo admin, com a mensagem a mostrar. */
  bloqueioSaque?: BloqueioSaque;
};

const statusLabel: Record<string, { label: string; className: string }> = {
  INCOMPLETO: { label: "Cadastro incompleto", className: "bg-amber-500/15 text-amber-300" },
  PENDENTE: { label: "Em análise", className: "bg-sky-500/15 text-sky-300" },
  APROVADO: { label: "Verificado", className: "bg-emerald-500/15 text-emerald-300" },
  SUSPENSO: { label: "Suspenso", className: "bg-red-500/15 text-red-300" },
  REJEITADO: { label: "Rejeitado", className: "bg-red-500/15 text-red-300" },
};

export function PainelDashboard({
  usuario,
  resumo,
  janelaSaqueAberta,
  vitrineOperacao,
  comparativoRentabilidade,
  secoesPainel = SECOES_PAINEL_PADRAO,
}: {
  usuario: PainelUsuario;
  resumo: ResumoFinanceiro;
  janelaSaqueAberta: boolean;
  vitrineOperacao?: VitrineOperacaoProps | null;
  comparativoRentabilidade?: PontoComparativoClient[];
  /** Quais blocos o admin deixou visíveis (Vitrine de Operação → Exibição no painel). */
  secoesPainel?: SecoesPainel;
}) {
  const moeda = usuario.moeda ?? "BRL";
  // Líder vê PLR e incentivo em cartões separados; pra não-líder (que não tem o cartão de
  // incentivo) continua o total, pra não esconder rendimento que sobrou de uma fase anterior.
  const rendimentoExibido = usuario.ehLider ? resumo.plrDisponivel : resumo.distribuicoesDisponiveis;
  const rendimentoAcumuladoExibido = usuario.ehLider ? resumo.plrAcumulado : resumo.distribuicoesAcumuladas;
  const status = statusLabel[usuario.statusCadastro] ?? statusLabel.INCOMPLETO;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b border-border/80 bg-ink/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <Logo size={30} />
            {usuario.ehAdmin && <ViewSwitcher />}
          </div>
          <HeaderMenu
            primeiroNome={usuario.primeiroNome}
            foto={usuario.foto}
            codigoIndicacao={usuario.codigoIndicacao}
          />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted">Bem-vindo(a) de volta,</p>
            <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground sm:text-3xl">
              {usuario.primeiroNome}
            </h1>
          </div>
          <span
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${status.className}`}
          >
            {usuario.statusCadastro === "APROVADO" && (
              <IconVerified width={14} height={14} />
            )}
            {status.label}
          </span>
        </div>

        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Resumo
        </p>
        <section
          data-tour="resumo"
          className={`grid grid-cols-1 gap-4 sm:grid-cols-3 ${usuario.ehLider ? "lg:grid-cols-4" : ""}`}
        >
          <SummaryCard
            tone="gold"
            icon={<IconWallet width={18} height={18} />}
            label="Capital"
            value={formatMoeda(resumo.capitalPrincipal, moeda)}
            hint="Saldo principal ativo"
          />
          <SummaryCard
            tone="green"
            icon={<IconTrendingUp width={18} height={18} />}
            label="Rendimentos"
            value={formatMoeda(rendimentoExibido, moeda)}
            hint={
              resumo.valoresReaplicadosAutomaticamente > 0
                ? `Já reaplicado automaticamente: ${formatMoeda(resumo.valoresReaplicadosAutomaticamente, moeda)} (está no seu Capital)`
                : "Total disponível de todos os meses"
            }
          />
          <SummaryCard
            tone="purple"
            icon={<IconGift width={18} height={18} />}
            label="Bônus"
            value={formatMoeda(resumo.bonusIndicacao, moeda)}
            hint="Bônus de indicação"
          />
          {usuario.ehLider && (
            <SummaryCard
              tone="gold"
              icon={<IconUsers width={18} height={18} />}
              label="Incentivo de liderança"
              value={formatMoeda(resumo.incentivoLiderancaDisponivel, moeda)}
              hint="Disponível — já desconta saques e reaplicações"
            />
          )}
        </section>

        <section className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <MiniStat label="Disponível p/ saque" value={formatMoeda(resumo.capitalDisponivel, moeda)} />
          <MiniStat label="Em carência" value={formatMoeda(resumo.capitalCarencia, moeda)} />
          <MiniStat
            label="Rend. disponível"
            value={formatMoeda(rendimentoExibido, moeda)}
          />
          <MiniStat label="Reaplicado" value={formatMoeda(resumo.valoresReaplicados, moeda)} />
          <MiniStat
            label="Em processamento"
            value={formatMoeda(resumo.valoresEmProcessamento, moeda)}
          />
          <MiniStat label="Saques pendentes" value={formatMoeda(resumo.saquesPendentes, moeda)} />
          <MiniStat
            label="Aporte em análise"
            value={formatMoeda(resumo.aportesEmAnalise, moeda)}
          />
          {usuario.ehLider && (
            <MiniStat
              label="Incentivo de liderança (total)"
              value={formatMoeda(resumo.incentivoLiderancaAcumulado, moeda)}
            />
          )}
        </section>

        {(resumo.capitalPrincipalUsdt > 0 || resumo.aportesEmAnaliseUsdt > 0) && (
          <section className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <SummaryCard
              tone="gold"
              icon={<IconWallet width={18} height={18} />}
              label="Capital (USDT)"
              value={formatMoeda(resumo.capitalPrincipalUsdt, "USDT")}
              hint="Saldo separado do capital em R$ — não entra na mesma soma"
            />
            <MiniStat label="Disponível p/ saque (USDT)" value={formatMoeda(resumo.capitalDisponivelUsdt, "USDT")} />
            <MiniStat label="Em carência (USDT)" value={formatMoeda(resumo.capitalCarenciaUsdt, "USDT")} />
            {resumo.aportesEmAnaliseUsdt > 0 && (
              <MiniStat label="Aporte em análise (USDT)" value={formatMoeda(resumo.aportesEmAnaliseUsdt, "USDT")} />
            )}
          </section>
        )}

        <section className="mt-6 flex flex-col justify-between gap-4 rounded-2xl border border-border bg-surface p-5 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs uppercase tracking-wider text-muted">
              Rentabilidade do período
            </p>
            <p className="mt-1 text-xl font-semibold text-gold-light">
              {resumo.rentabilidadePeriodo > 0 ? "+" : ""}
              {resumo.rentabilidadePeriodo.toFixed(2)}%
            </p>
          </div>
          <div className="h-px w-full bg-border sm:h-10 sm:w-px" />
          <div>
            <p className="text-xs uppercase tracking-wider text-muted">
              Próxima data de liberação
            </p>
            <p className="mt-1 text-xl font-semibold text-foreground">
              {resumo.proximaLiberacao ? formatData(resumo.proximaLiberacao) : "—"}
            </p>
          </div>
          {usuario.codigoIndicacao && (
            <>
              <div className="h-px w-full bg-border sm:h-10 sm:w-px" />
              <div>
                <p className="text-xs uppercase tracking-wider text-muted">
                  Seu código de indicação
                </p>
                <p className="mt-1 text-xl font-semibold tracking-wide text-foreground">
                  {usuario.codigoIndicacao}
                </p>
              </div>
              <div className="h-px w-full bg-border sm:h-10 sm:w-px" />
              <ConvidarAmigoButton codigoIndicacao={usuario.codigoIndicacao} />
            </>
          )}
        </section>

        {(resumo.rendimentoTransferidoDisponivel > 0.005 || resumo.bonusTransferidoDisponivel > 0.005) && (
          <div className="mt-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-xs leading-relaxed text-sky-200">
            <span className="font-semibold text-sky-100">Saldo recebido por transferência:</span>{" "}
            {formatMoeda(resumo.rendimentoTransferidoDisponivel + resumo.bonusTransferidoDisponivel, moeda)} (
            {formatMoeda(resumo.rendimentoTransferidoDisponivel, moeda)} de rendimento e{" "}
            {formatMoeda(resumo.bonusTransferidoDisponivel, moeda)} de bônus) entram no seu saldo para reaplicar,
            mas não podem ser sacados. Ao reaplicar, esse valor vira um lote com carência de 120 dias e só
            poderá ser sacado depois desse prazo.
          </div>
        )}

        {usuario.codigoIndicacao && usuario.modoBonusIndicacao === "MANUAL" && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">
            <span className="font-semibold text-amber-100">Sobre o Bônus de Indicação:</span> é um
            programa de incentivo temporário oferecido pela administração da Foccus, ativado em
            períodos de grandes resultados no mercado financeiro. Quando o mercado apresenta
            grandes riscos, segundo a análise e estratégia dos nossos especialistas, o programa
            pode ficar temporariamente desativado — voltando a ser ativado assim que o mercado se
            estabilizar.
          </div>
        )}

        <p className="mb-3 mt-8 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
          Ações rápidas
        </p>
        <AcoesRapidas
          primeiroNome={usuario.primeiroNome}
          saldoParaReaplicar={resumo.distribuicoesDisponiveis + resumo.bonusIndicacao}
          bonusDisponivel={resumo.bonusIndicacao}
          janelaSaqueAberta={janelaSaqueAberta}
          verificado={usuario.statusCadastro === "APROVADO"}
          capitalPrincipal={resumo.capitalPrincipal}
          capitalDisponivel={resumo.capitalDisponivel}
          capitalCarencia={resumo.capitalCarencia}
          capitalCarenciaEmergencia={resumo.capitalCarenciaEmergencia}
          rendimentoSacavel={resumo.rendimentoSacavel}
          rendimentoDisponivel={resumo.distribuicoesDisponiveis}
          distribuicoesAcumuladas={rendimentoAcumuladoExibido}
          proximaLiberacao={resumo.proximaLiberacao}
          moeda={usuario.moeda ?? "BRL"}
          liberacaoEmergencial={usuario.liberacaoEmergencial ?? null}
          codigoIndicacao={usuario.codigoIndicacao ?? null}
          primeiroAporteElegivelIndicacao={usuario.primeiroAporteElegivelIndicacao ?? true}
          codigoIndicadorFixo={usuario.codigoIndicadorFixo ?? null}
          ehLider={usuario.ehLider ?? false}
          indicadosDiretos={usuario.indicadosDiretos ?? []}
          incentivoLiderancaDisponivel={resumo.incentivoLiderancaDisponivel}
          incentivoLiderancaAcumulado={resumo.incentivoLiderancaAcumulado}
          aplicacaoBensAtiva={usuario.aplicacaoBensAtiva ?? true}
          reaplicacaoAutomatica={usuario.reaplicacaoAutomatica ?? false}
          reaplicacaoAutomaticaServicoAtivo={usuario.reaplicacaoAutomaticaServicoAtivo ?? false}
          saqueEmergenciaServicoAtivo={usuario.saqueEmergenciaServicoAtivo ?? false}
          transferenciaServicoAtivo={usuario.transferenciaServicoAtivo ?? false}
          bloqueioSaque={usuario.bloqueioSaque}
        />

        {vitrineOperacao && (secoesPainel.estrategia || secoesPainel.comparativo) && (
          <VitrineOperacao
            {...vitrineOperacao}
            mostrarEstrategia={secoesPainel.estrategia}
            mostrarComparativo={secoesPainel.comparativo}
          />
        )}

        {secoesPainel.perfilOperacao && (
          <PerfilOperacaoCard
            retornoDiario={
              vitrineOperacao && vitrineOperacao.serieComparativo.length > 0 ? vitrineOperacao.ontem : null
            }
            dataReferencia={vitrineOperacao?.serieComparativo.at(-1)?.data ?? null}
          />
        )}

        {(secoesPainel.evolucaoRendimentos ||
          (secoesPainel.rentabilidadeIndices && !!comparativoRentabilidade?.length)) && (
          <p className="mb-3 mt-10 text-xs font-semibold uppercase tracking-[0.15em] text-muted">
            Atividade
          </p>
        )}
        {secoesPainel.evolucaoRendimentos && (
          <RendimentosChart pontos={resumo.historicoRendimentos} moeda={moeda} />
        )}

        {secoesPainel.rentabilidadeIndices && comparativoRentabilidade && comparativoRentabilidade.length > 0 && (
          <div className="mt-4">
            <RentabilidadeVsIndices pontos={comparativoRentabilidade} />
          </div>
        )}
      </main>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-surface-2 p-3">
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}
