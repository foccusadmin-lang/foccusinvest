import { describe, it, expect, vi, beforeEach } from "vitest";

// Prisma simulado: nada é lido nem gravado no banco.
const db = vi.hoisted(() => ({
  aplicacao: { findMany: vi.fn(), updateMany: vi.fn() },
  creditoCarteira: { findMany: vi.fn(), updateMany: vi.fn() },
  solicitacaoSaque: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  distribuicaoParticipante: { findMany: vi.fn() },
  logAuditoria: { create: vi.fn() },
  user: { findUnique: vi.fn() },
  $transaction: vi.fn(),
}));
const config = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/configuracao", () => ({ getConfiguracao: config }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { saldoParaSaqueTotal, realizarSaqueTotal } from "@/lib/saque-total";
import { dividirSaque } from "@/lib/composicao-saque";
import { calcularTotaisSaque } from "@/lib/saques-totais";
import { aprovarSaque, recusarSaque } from "@/app/restrito/saques/actions";

const lote = (id: string, valor: number, moeda = "BRL", status = "CONFIRMADA") => ({ id, valor, moeda, status });
const credito = (id: string, valor: number, tipo: string, origem: string) => ({ id, valor, tipo, origem });
const pedido = { userId: "u1", chavePixTexto: "cliente@exemplo.com", chavePixTipo: "EMAIL" };

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.distribuicaoParticipante.findMany.mockResolvedValue([]);
  db.aplicacao.findMany.mockResolvedValue([
    lote("a1", 1000),
    lote("a2", 500), // em carência: entra igual, sem taxa
    lote("a3", 50, "USDT"),
    lote("a4", 70, "BRL", "AGUARDANDO_APROVACAO"),
  ]);
  db.creditoCarteira.findMany.mockResolvedValue([
    credito("c1", 30.111, "RENDIMENTO", "PLR manual 0.2% (admin)"),
    credito("c2", 12.5, "RENDIMENTO", "Incentivo de liderança 0.1% (automático)"),
    credito("c3", 40, "BONUS", "Indicação: 5% do primeiro aporte"),
  ]);
  db.solicitacaoSaque.findMany.mockResolvedValue([{ valor: 25 }]);
  db.solicitacaoSaque.findUnique.mockResolvedValue(null);
  db.solicitacaoSaque.create.mockResolvedValue({ id: "s1" });
  db.aplicacao.updateMany.mockResolvedValue({ count: 2 });
  db.creditoCarteira.updateMany.mockResolvedValue({ count: 3 });
  db.user.findUnique.mockResolvedValue({ name: "Cliente", email: "cliente@exemplo.com" });
  config.mockResolvedValue({
    modoSaqueCapital: "MANUAL", modoSaqueRendimento: "AUTOMATICO",
    saquePagaMesmaSexta: false, cidadePagamentoPix: "OSASCO",
  });
});

describe("saque total da conta", () => {
  it("junta capital (com carência), PLR, incentivo e bônus, sem taxa", async () => {
    expect(await saldoParaSaqueTotal("u1")).toEqual({
      composicao: { capital: 1500, plr: 30.11, incentivo: 12.5, bonus: 40 },
      total: 1582.61,
      capitalUsdt: 50,
      emSaquesAbertos: 25,
      aportesEmAnalise: 70,
    });
  });

  it("cria uma única solicitação e reserva tudo", async () => {
    const r = await realizarSaqueTotal({ ...pedido, totalConfirmado: 1582.61 });
    expect(r).toMatchObject({ total: 1582.61 });
    expect(db.solicitacaoSaque.create).toHaveBeenCalledTimes(1);
    expect(db.solicitacaoSaque.create.mock.calls[0][0].data).toMatchObject({
      tipo: "TOTAL", valor: 1582.61, status: "SOLICITADO",
      composicao: { capital: 1500, plr: 30.11, incentivo: 12.5, bonus: 40 },
    });
    expect(db.aplicacao.updateMany.mock.calls[0][0]).toEqual({
      where: { id: { in: ["a1", "a2"] }, status: "CONFIRMADA" },
      data: { status: "SAQUE_SOLICITADO", solicitacaoSaqueId: "s1" },
    });
    expect(db.creditoCarteira.updateMany.mock.calls[0][0].data).toEqual({ solicitacaoSaqueId: "s1" });
  });

  it("não faz nada se o saldo mudou depois da conferência", async () => {
    const r = await realizarSaqueTotal({ ...pedido, totalConfirmado: 1500 });
    expect(r).toHaveProperty("erro");
    expect(db.solicitacaoSaque.create).not.toHaveBeenCalled();
  });

  it("desfaz se outro saque pegou alguma linha no meio", async () => {
    db.aplicacao.updateMany.mockResolvedValue({ count: 1 });
    expect(await realizarSaqueTotal({ ...pedido, totalConfirmado: 1582.61 })).toHaveProperty("erro");
  });
});

describe("aprovar e recusar", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "admin1", perfil: "ADMIN" } });
    db.solicitacaoSaque.update.mockResolvedValue({ id: "s1", tipo: "TOTAL" });
  });

  it("aprovar debita capital e créditos", async () => {
    await aprovarSaque("s1");
    expect(db.aplicacao.updateMany).toHaveBeenCalledWith({ where: { solicitacaoSaqueId: "s1" }, data: { status: "RETIRADA" } });
    expect(db.creditoCarteira.updateMany).toHaveBeenCalled();
  });

  it("recusar devolve capital e créditos", async () => {
    await recusarSaque("s1", "teste");
    expect(db.aplicacao.updateMany).toHaveBeenCalledWith({
      where: { solicitacaoSaqueId: "s1" }, data: { status: "CONFIRMADA", solicitacaoSaqueId: null },
    });
    expect(db.creditoCarteira.updateMany).toHaveBeenCalledWith({
      where: { solicitacaoSaqueId: "s1" }, data: { solicitacaoSaqueId: null, utilizadoEm: null },
    });
  });
});

describe("relatórios", () => {
  const saque = { tipo: "TOTAL" as const, valor: 100, composicao: { capital: 60, plr: 20, incentivo: 5, bonus: 15 } };

  it("repartem o total entre capital, rendimento e bônus", () => {
    expect(dividirSaque(saque)).toEqual({ capital: 60, rendimento: 25, bonus: 15 });
    expect(calcularTotaisSaque([saque])).toMatchObject({ capital: 60, rendimento: 40, geral: 100 });
  });
});
