import { describe, it, expect, vi, beforeEach } from "vitest";

// Prisma simulado: este teste não abre conexão nem grava nada no banco.
const db = vi.hoisted(() => ({
  user: { findMany: vi.fn() },
  aplicacao: { findMany: vi.fn(), groupBy: vi.fn() },
  creditoCarteira: { findMany: vi.fn(), groupBy: vi.fn() },
  solicitacaoSaque: { findMany: vi.fn(), groupBy: vi.fn() },
  saldoAnual: { findMany: vi.fn(), count: vi.fn(), createMany: vi.fn() },
  documentoLegado: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { coletarHistorico, historicoParaCsv, historicoParaPdf } from "@/lib/historico-export";
import { coletarInformes, informesParaPdf, informesParaCsv } from "@/lib/informe-rendimentos";
import { garantirFechamentoAnual, anoAFechar } from "@/lib/fechamento-anual";
import { linhaCsv } from "@/lib/exportacao";
import { ORIGEM_TRANSFERENCIA_SALDO } from "@/lib/carteira";

const agora = new Date("2026-12-20T12:00:00-03:00");
const em = (data: string) => new Date(`${data}T12:00:00-03:00`);

const usuario = {
  id: "u1",
  name: "Teste 🚀",
  email: "teste@example.com",
  pessoaFisica: { nomeCompleto: "Teste Informe 🚀", cpf: "12345678901" },
  pessoaJuridica: null,
};
const aplicacao = (valor: number, origem: string, data: string) => ({
  userId: "u1", valor, moeda: "BRL", origem, status: "CONFIRMADA", criadoEm: em(data), liberaEm: em("2027-03-01"),
});
const credito = (tipo: string, valor: number, origem: string, data: string) => ({
  userId: "u1", tipo, valor, origem, moeda: "BRL", criadoEm: em(data),
});

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([usuario]);
  db.documentoLegado.findMany.mockResolvedValue([]);
  db.aplicacao.findMany.mockResolvedValue([
    aplicacao(1000, "NOVA_APLICACAO", "2026-08-10"),
    aplicacao(200, "REAPLICACAO", "2026-09-10"),
  ]);
  db.creditoCarteira.findMany.mockResolvedValue([
    // o mesmo lançamento dividido em dois pedaços
    credito("RENDIMENTO", 30, "PLR manual 0.1% (admin)", "2026-10-01"),
    credito("RENDIMENTO", 20, "PLR manual 0.1% (admin)", "2026-10-01"),
    credito("RENDIMENTO", 7, "Incentivo de liderança 0.1% (automático)", "2026-10-02"),
    credito("BONUS", 40, "Indicação: Fulano (abc)", "2026-10-03"),
    credito("RENDIMENTO", 11, `${ORIGEM_TRANSFERENCIA_SALDO} — Beltrano`, "2026-10-04"),
    credito("RENDIMENTO", 5, "Ajuste manual (admin)", "2026-10-05"),
  ]);
  const saque = (tipo: string, valor: number, pago: string, taxaAntecipacao: number | null = null) => ({
    userId: "u1", tipo, valor, taxaAntecipacao, moeda: "BRL", status: "PAGO", emergencial: false,
    criadoEm: em(pago), processadoEm: null, pagoEm: em(pago),
  });
  db.solicitacaoSaque.findMany.mockResolvedValue([
    saque("RENDIMENTO", 30, "2026-10-09"),
    saque("CAPITAL", 85, "2026-11-06", 15),
    saque("RENDIMENTO", 999, "2025-12-30"), // pago fora do ano
  ]);
  db.saldoAnual.findMany.mockResolvedValue([]);
  db.saldoAnual.count.mockResolvedValue(0);
  db.saldoAnual.createMany.mockResolvedValue({ count: 1 });
  db.aplicacao.groupBy.mockResolvedValue([{ userId: "u1", moeda: "BRL", _sum: { valor: 1200 } }]);
  db.creditoCarteira.groupBy.mockResolvedValue([
    { userId: "u1", tipo: "RENDIMENTO", _sum: { valor: 43 } },
    { userId: "u1", tipo: "BONUS", _sum: { valor: 40 } },
  ]);
  db.solicitacaoSaque.groupBy.mockResolvedValue([{ userId: "u1", _sum: { valor: 9 } }]);
});

describe("Informe de Rendimentos", () => {
  it("separa PLR, incentivo, bônus, transferência e ajuste, e só soma saques pagos no ano", async () => {
    const [i] = await coletarInformes({ userId: "u1", ano: 2026 }, agora);
    expect(i.documento).toBe("123.456.789-01");
    expect(i.plr).toBeCloseTo(50, 2);
    expect(i.incentivo).toBeCloseTo(7, 2);
    expect(i.bonus).toBeCloseTo(40, 2);
    expect(i.recebidoPorTransferencia).toBeCloseTo(11, 2);
    expect(i.ajustes).toBeCloseTo(5, 2);
    expect(i.aportes).toBeCloseTo(1000, 2);
    expect(i.reaplicado).toBeCloseTo(200, 2);
    expect(i.saquesRendimento).toBeCloseTo(30, 2);
    expect(i.saquesCapital).toBeCloseTo(85, 2);
    expect(i.taxas).toBeCloseTo(15, 2);
    expect(i.saldoFechado).toBe(false);
    expect(i.saldos).toEqual({ capital: 1200, capitalUsdt: 0, rendimento: 43, bonus: 40, aReceber: 9 });
  });

  it("ano encerrado usa o fechamento gravado, nunca o saldo de agora", async () => {
    db.saldoAnual.findMany.mockResolvedValue([
      { userId: "u1", ano: 2025, capital: 123, capitalUsdt: 0, rendimento: 4, bonus: 0, aReceber: 0 },
    ]);
    db.saldoAnual.count.mockResolvedValue(1);
    const [i] = await coletarInformes({ userId: "u1", ano: 2025 }, agora);
    expect(i.saldoFechado).toBe(true);
    expect(i.saldos?.capital).toBe(123);
    expect(db.aplicacao.groupBy).not.toHaveBeenCalled();
  });

  it("ano encerrado sem fechamento fica sem saldo (não inventa com o de agora)", async () => {
    const [i] = await coletarInformes({ userId: "u1", ano: 2025 }, agora);
    expect(i.saldos).toBeNull();
  });

  it("gera PDF mesmo com emoji no nome e CSV com as colunas alinhadas", async () => {
    const informes = await coletarInformes({ userId: "u1", ano: 2026 }, agora);
    const pdf = await informesParaPdf(informes);
    expect(Buffer.from(pdf.slice(0, 4)).toString()).toBe("%PDF");
    const csv = informesParaCsv(informes);
    expect(csv[1]).toHaveLength(csv[0].length);
  });
});

describe("download do histórico", () => {
  it("junta os pedaços do mesmo lançamento e gera CSV e PDF", async () => {
    const linhas = await coletarHistorico({ userId: "u1", secao: "tudo" });
    expect(linhas.filter((l) => l.descricao.startsWith("PLR")).map((l) => l.valor)).toEqual([50]);
    expect(linhas.filter((l) => l.categoria === "Saque").every((l) => l.valor < 0)).toBe(true);
    expect(historicoParaCsv(linhas)).toHaveLength(linhas.length + 1);
    const pdf = await historicoParaPdf({ nome: "Teste 🚀", documento: "", email: "a@example.com" }, linhas, "Histórico");
    expect(Buffer.from(pdf.slice(0, 4)).toString()).toBe("%PDF");
  });

  it("consulta só o que a seção pede e só o investidor pedido", async () => {
    await coletarHistorico({ userId: "u1", secao: "bonus", ano: 2026 });
    expect(db.aplicacao.findMany).not.toHaveBeenCalled();
    expect(db.solicitacaoSaque.findMany).not.toHaveBeenCalled();
    expect(db.creditoCarteira.findMany.mock.calls[0][0].where).toMatchObject({
      userId: "u1",
      tipo: "BONUS",
      criadoEm: { gte: new Date("2026-01-01T00:00:00-03:00"), lt: new Date("2027-01-01T00:00:00-03:00") },
    });
  });

  it("o CSV não vira fórmula no Excel", () => {
    expect(linhaCsv(["=1+1", "a;b", -2.5])).toBe(`'=1+1;"a;b";-2,50`);
  });
});

describe("fechamento anual", () => {
  it("só age de 1 a 3 de janeiro, no horário de Brasília", () => {
    expect(anoAFechar(new Date("2027-01-01T00:05:00-03:00"))).toBe(2026);
    expect(anoAFechar(new Date("2027-01-03T23:00:00-03:00"))).toBe(2026);
    expect(anoAFechar(new Date("2027-01-04T00:05:00-03:00"))).toBeNull();
    expect(anoAFechar(new Date("2026-12-31T23:30:00-03:00"))).toBeNull();
  });

  it("grava o saldo uma única vez", async () => {
    const virada = new Date("2027-01-01T00:05:00-03:00");
    await garantirFechamentoAnual(virada);
    expect(db.saldoAnual.createMany).toHaveBeenCalledWith({
      data: [{ userId: "u1", ano: 2026, capital: 1200, capitalUsdt: 0, rendimento: 43, bonus: 40, aReceber: 9 }],
      skipDuplicates: true,
    });

    db.saldoAnual.createMany.mockClear();
    db.saldoAnual.count.mockResolvedValue(1);
    await garantirFechamentoAnual(virada);
    expect(db.saldoAnual.createMany).not.toHaveBeenCalled();
  });

  it("não grava nada fora da janela", async () => {
    await garantirFechamentoAnual(agora);
    expect(db.saldoAnual.createMany).not.toHaveBeenCalled();
  });
});

describe("Informe combinado com o IRT", () => {
  const html = `<h1>IRT - Invest Right Time</h1><table><tr><td>22/01/2026, 10:00:00</td><td>Teste (ABC)</td><td>application_approved</td><td>+R$ 500,00</td><td>Concluído</td><td>ok</td></tr></table>`;
  const documento = (informeForcado = false) => ({ userId: "u1", arquivo: new Uint8Array(Buffer.from(html)), informeForcado });
  const migrado = (valor: number) =>
    db.aplicacao.findMany.mockResolvedValue([aplicacao(valor, "AJUSTE_ADMIN", "2026-08-07")]);

  it("registra o documento publicado sem somar capital, e gera o PDF", async () => {
    migrado(500);
    db.documentoLegado.findMany.mockResolvedValue([documento()]);
    const informes = await coletarInformes({ userId: "u1", ano: 2026 }, agora);
    expect(informes[0].irt?.total.aportes).toBe(500);
    expect(informes[0].aportes).toBe(0); // o capital migrado não vira aporte novo
    expect(db.documentoLegado.findMany.mock.calls[0][0].where).toMatchObject({ userId: "u1", publicado: true });
    expect(Buffer.from(await informesParaPdf(informes)).subarray(0, 4).toString()).toBe("%PDF");
    expect(informesParaCsv(informes)[1]).toContain("somado");
  });

  it("capital diferente não impede o registro", async () => {
    migrado(10);
    db.documentoLegado.findMany.mockResolvedValue([documento()]);
    const [i] = await coletarInformes({ userId: "u1", ano: 2026 }, agora);
    expect([i.irt?.total.aportes, i.irtPendente]).toEqual([500, false]);
  });

  it("com o mesmo capital como nova aplicação só entra se o admin mandar", async () => {
    db.aplicacao.findMany.mockResolvedValue([aplicacao(500, "NOVA_APLICACAO", "2026-08-07")]);
    db.documentoLegado.findMany.mockResolvedValue([documento()]);
    const [i] = await coletarInformes({ userId: "u1", ano: 2026 }, agora);
    expect([i.irt, i.irtPendente]).toEqual([null, true]);

    db.documentoLegado.findMany.mockResolvedValue([documento(true)]);
    expect((await coletarInformes({ userId: "u1", ano: 2026 }, agora))[0].irt?.total.aportes).toBe(500);
  });
});
