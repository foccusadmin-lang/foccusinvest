import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { resumirIrt, conferirIrt, registrosNaFoccus } from "@/lib/informe-irt";
import type { HistoricoIrt } from "@/lib/irt";

const l = (dataHora: string, tipo: string, valor: string, descricao = "") => ({
  dataHora: `${dataHora}, 10:00:00`, tipo, valor, status: "Concluído", descricao,
});
// do mais novo pro mais antigo, como o IRT exporta
const historico = (linhas: HistoricoIrt["linhas"], login = "ABC"): HistoricoIrt => ({
  nome: "Teste", login, geradoEm: null, linhas, periodoInicio: null, periodoFim: null,
});

const base = historico([
  l("10/02/2026", "Reaplicações", "+R$ 30,00"),
  l("05/02/2026", "plr_release", "+R$ 30,00"),
  l("31/01/2026", "plr_daily_released", "+R$ 5,00"),
  l("30/01/2026", "PLR Diário", "+R$ 30,10"),
  l("23/01/2026", "Aplicações", "+R$ 200,00", "Aplicação rejeitada pelos administradores"),
  l("22/01/2026", "application_approved", "+R$ 1.000,00"),
]);

const em = (d: string) => new Date(`${d}T12:00:00-03:00`);
const aplicacao = (valor: number, data: string, origem = "AJUSTE_ADMIN", status = "CONFIRMADA") => ({
  valor, origem, status, moeda: "BRL", criadoEm: em(data),
});

describe("resumo do IRT", () => {
  it("não soma a liberação de novo nem a aplicação rejeitada", () => {
    const r = resumirIrt([base], 2026);
    expect(r.total).toMatchObject({ aportes: 1000, rendimentos: 35.1, reaplicado: 30 });
    expect(r.capitalFinal).toBe(1030);
    expect([r.capitalAnterior, r.disponivelAnterior]).toEqual([0, 0]);
    expect(r.meses.get(1)!.rendimentos).toBe(35.1);
    expect(r.meses.get(2)!.reaplicado).toBe(30);
  });

  it("a mesma conta exportada duas vezes conta uma; contas diferentes somam", () => {
    expect(resumirIrt([base, base], 2026).total.aportes).toBe(1000);
    expect(resumirIrt([base, historico(base.linhas, "OUTRA")], 2026).total.aportes).toBe(2000);
  });

  it("calcula 31/12/2025 e não inventa o disponível quando houve saque", () => {
    const antes = historico([
      l("20/12/2025", "PLR Diário", "+R$ 12,00"),
      l("01/12/2025", "admin_adjust_principal", "+R$ 500,00", "Ajuste administrativo: Definição para 500 no capital"),
      l("01/11/2025", "application_approved", "+R$ 100,00"),
    ]);
    expect(resumirIrt([antes], 2026)).toMatchObject({ capitalAnterior: 500, disponivelAnterior: 12 });
    const comSaque = historico([l("21/12/2025", "withdrawal_approved", "-R$ 5,00"), ...antes.linhas]);
    expect(resumirIrt([comSaque], 2026).disponivelAnterior).toBeNull();
  });
});

describe("dias registrados nos dois sistemas", () => {
  const irt = historico([
    l("30/07/2026", "PLR Diário", "+R$ 2,00"),
    l("29/07/2026", "referral_bonus_first", "+R$ 5,00"),
    l("29/07/2026", "Bônus de Indicação", "+R$ 7,00"),
    l("29/07/2026", "PLR Diário", "+R$ 3,00"),
    l("28/07/2026", "PLR Diário", "+R$ 1,00"),
  ]);
  const credito = (tipo: string, origem: string, valor: number, quando: string) => ({
    tipo, origem, valor, criadoEm: new Date(quando),
  });

  it("vale o da Foccus: tira o PLR do dia e o bônus de mesmo valor", () => {
    const naFoccus = registrosNaFoccus([
      credito("RENDIMENTO", "PLR manual 0.19% (admin)", 2.5, "2026-07-29T12:00:00-03:00"),
      credito("BONUS", "Indicação: 5% do primeiro aporte de x", 5, "2026-07-29T13:00:00-03:00"),
      credito("RENDIMENTO", "Ajuste manual (admin)", 9, "2026-07-30T13:00:00-03:00"), // não é rendimento
    ]);
    const r = resumirIrt([irt], 2026, naFoccus);
    expect(r.total).toMatchObject({ rendimentos: 3, bonus: 7 }); // ficam 28 e 30/07 e o outro bônus
    expect(r.diasDaFoccus).toEqual(["29/07/2026"]);
  });

  it("sem registro na Foccus o IRT é somado inteiro", () => {
    expect(resumirIrt([irt], 2026).total).toMatchObject({ rendimentos: 6, bonus: 12 });
  });
});

describe("conferência com a Foccus", () => {
  const resumo = resumirIrt([base], 2026);

  it("reconhece o capital lançado na migração", () => {
    const c = conferirIrt(resumo, [aplicacao(600, "2026-08-07"), aplicacao(430.5, "2026-08-07"), aplicacao(99, "2026-10-20", "REAPLICACAO")]);
    expect(c).toMatchObject({ soma: true, capitalFoccus: 1030.5, aviso: null });
  });

  it("ajuste desfeito e relançado não parece capital em dobro", () => {
    const c = conferirIrt(resumo, [
      aplicacao(1030, "2026-07-30", "AJUSTE_ADMIN", "RETIRADA"),
      aplicacao(100, "2026-08-07"),
      aplicacao(930, "2026-08-07"),
    ]);
    expect(c).toMatchObject({ capitalFoccus: 1030, aviso: null });
  });

  it("não entra sozinho se o capital do IRT aparece de novo como nova aplicação", () => {
    const c = conferirIrt(resumo, [aplicacao(1030, "2026-08-07"), aplicacao(1030, "2026-08-10", "NOVA_APLICACAO")]);
    expect(c.soma).toBe(false);
    expect(c.motivo).toContain("nova aplicação");
  });

  it("capital diferente só gera aviso: o histórico entra do mesmo jeito", () => {
    for (const aplicacoes of [[aplicacao(900, "2026-08-07")], []]) {
      const c = conferirIrt(resumo, aplicacoes);
      expect(c.soma).toBe(true);
      expect(c.aviso).toContain("diferente");
    }
  });
});
