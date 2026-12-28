import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { resumirIrt, conferirIrt } from "@/lib/informe-irt";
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
const aplicacao = (valor: number, data: string, origem = "AJUSTE_ADMIN") => ({ valor, origem, moeda: "BRL", criadoEm: em(data) });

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

describe("conferência com a Foccus", () => {
  const resumo = resumirIrt([base], 2026);

  it("fecha quando o capital lançado na migração é o mesmo", () => {
    const c = conferirIrt(resumo, [aplicacao(600, "2026-08-07"), aplicacao(430.5, "2026-08-07"), aplicacao(99, "2026-10-20", "REAPLICACAO")], []);
    expect(c).toMatchObject({ fecha: true, capitalFoccus: 1030.5 });
  });

  it("não soma sozinho se o capital do IRT aparece de novo como nova aplicação", () => {
    const c = conferirIrt(resumo, [aplicacao(1030, "2026-08-07"), aplicacao(1030, "2026-08-10", "NOVA_APLICACAO")], []);
    expect(c.motivo).toContain("nova aplicação");
  });

  it("não fecha com capital diferente, sem capital ou com rendimento duplicado no período", () => {
    expect(conferirIrt(resumo, [aplicacao(900, "2026-08-07")], []).fecha).toBe(false);
    expect(conferirIrt(resumo, [], []).fecha).toBe(false);
    const credito = { origem: "PLR manual 0.1% (admin)", criadoEm: em("2026-07-29") };
    expect(conferirIrt(resumo, [aplicacao(1030, "2026-08-07")], [credito]).motivo).toContain("antes de 31/07");
  });
});
