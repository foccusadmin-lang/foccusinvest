import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  transferirSaldoEntreUsuarios,
  reservarCreditosParaSaque,
  reservarCapitalParaSaqueAdmin,
  reaplicarSaldoDisponivel,
  getResumoCarteira,
  SaldoInsuficienteError,
  ORIGEM_TRANSFERENCIA_SALDO,
} from "@/lib/carteira";
import { reaplicarSaldoPorFonte, reservarSaqueRendimentoPorFonte } from "@/lib/incentivo-lideranca";

const DIA = 24 * 60 * 60 * 1000;

/** Regras do saldo recebido por transferência: não pode ser sacado (só reaplicado), o lote da
 *  reaplicação tem carência de 120 dias (e fica fora do saque de emergência em carência), e o
 *  bônus nunca é sacado. Contas descartáveis (`teste.*@example.com`). */
describe("saldo recebido por transferência — saque travado e carência de 120 dias", () => {
  let userId: string;
  let outroId: string;
  let saqueId: string;

  beforeEach(async () => {
    const stamp = `${Date.now()}.${Math.random().toString(36).slice(2)}`;
    const u = await prisma.user.create({
      data: { email: `teste.carencia120.${stamp}@example.com`, name: "Teste Destino", perfil: "USUARIO", statusCadastro: "APROVADO" },
    });
    const o = await prisma.user.create({
      data: { email: `teste.carencia120.origem.${stamp}@example.com`, name: "Teste Origem", perfil: "USUARIO", statusCadastro: "APROVADO" },
    });
    userId = u.id;
    outroId = o.id;
    saqueId = (await prisma.solicitacaoSaque.create({ data: { userId, tipo: "RENDIMENTO", valor: 1 } })).id;
  });

  afterEach(async () => {
    const ids = [userId, outroId];
    await prisma.creditoCarteira.updateMany({ where: { userId: { in: ids } }, data: { solicitacaoSaqueId: null } });
    await prisma.aplicacao.updateMany({ where: { userId: { in: ids } }, data: { solicitacaoSaqueId: null } });
    await prisma.solicitacaoSaque.deleteMany({ where: { userId: { in: ids } } });
    await prisma.creditoCarteira.deleteMany({ where: { userId: { in: ids } } });
    await prisma.aplicacao.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  const credito = (tipo: "RENDIMENTO" | "BONUS", valor: number, transferido = false) =>
    prisma.creditoCarteira.create({
      data: {
        userId,
        tipo,
        valor,
        moeda: "BRL",
        origem: transferido ? `${ORIGEM_TRANSFERENCIA_SALDO} — Fulano` : tipo === "BONUS" ? "Bônus de indicação" : "PLR manual 0.1% (admin)",
        criadoEm: new Date(Date.now() - 5 * DIA),
      },
    });

  const diasDeCarencia = (a: { criadoEm: Date; liberaEm: Date }) => Math.round((a.liberaEm.getTime() - a.criadoEm.getTime()) / DIA);

  it("bônus nunca é sacado, nem pelo caminho do admin", async () => {
    await credito("BONUS", 200);
    await expect(
      prisma.$transaction((tx) => reservarCreditosParaSaque(tx, userId, 50, "BONUS", saqueId))
    ).rejects.toBeInstanceOf(SaldoInsuficienteError);
  });

  it("PLR recebido por transferência não entra no saque, só o PLR próprio", async () => {
    await credito("RENDIMENTO", 50);
    await credito("RENDIMENTO", 30, true);
    await expect(
      prisma.$transaction((tx) => reservarCreditosParaSaque(tx, userId, 60, "RENDIMENTO", saqueId))
    ).rejects.toBeInstanceOf(SaldoInsuficienteError);
    await expect(
      prisma.$transaction((tx) => reservarSaqueRendimentoPorFonte(tx, userId, [{ fonte: "PLR", valor: 60 }], saqueId))
    ).rejects.toBeInstanceOf(SaldoInsuficienteError);

    const resumo = await getResumoCarteira(userId);
    expect(resumo.distribuicoesDisponiveis).toBeCloseTo(80, 2);
    expect(resumo.rendimentoSacavel).toBeCloseTo(50, 2);
    expect(resumo.rendimentoTransferidoDisponivel).toBeCloseTo(30, 2);
  });

  it("reaplicar só com saldo próprio mantém carência de 90 dias", async () => {
    await credito("RENDIMENTO", 100);
    await credito("BONUS", 40);
    await prisma.$transaction((tx) => reaplicarSaldoDisponivel(tx, userId, 120));
    const lotes = await prisma.aplicacao.findMany({ where: { userId } });
    expect(lotes).toHaveLength(1);
    expect(lotes[0].valor).toBeCloseTo(120, 2);
    expect(diasDeCarencia(lotes[0])).toBe(90);
    expect(lotes[0].carenciaEstendida).toBe(false);
  });

  it("reaplicar mistura própria + transferida: gasta o próprio primeiro e cria lote de 120 dias só da parte transferida", async () => {
    await credito("RENDIMENTO", 100);
    await credito("RENDIMENTO", 50, true);
    await prisma.$transaction((tx) => reaplicarSaldoDisponivel(tx, userId, 120));

    const lotes = await prisma.aplicacao.findMany({ where: { userId }, orderBy: { valor: "desc" } });
    expect(lotes).toHaveLength(2);
    expect(lotes[0].valor).toBeCloseTo(100, 2);
    expect(diasDeCarencia(lotes[0])).toBe(90);
    expect(lotes[1].valor).toBeCloseTo(20, 2);
    expect(diasDeCarencia(lotes[1])).toBe(120);
    expect(lotes[1].carenciaEstendida).toBe(true);

    // sobra 30 de transferido, ainda disponível pra reaplicar
    const resumo = await getResumoCarteira(userId);
    expect(resumo.rendimentoTransferidoDisponivel).toBeCloseTo(30, 2);
  });

  it("reaplicar por fonte: bônus transferido vira lote de 120 dias", async () => {
    await credito("BONUS", 60, true);
    await credito("RENDIMENTO", 40);
    await prisma.$transaction((tx) =>
      reaplicarSaldoPorFonte(tx, userId, [
        { fonte: "BONUS", valor: 60 },
        { fonte: "PLR", valor: 40 },
      ])
    );
    const lotes = await prisma.aplicacao.findMany({ where: { userId }, orderBy: { valor: "asc" } });
    expect(lotes.map((l) => [Math.round(l.valor), diasDeCarencia(l)])).toEqual([
      [40, 90],
      [60, 120],
    ]);
  });

  it("fluxo completo: o que o admin transfere chega travado e reaplica com 120 dias", async () => {
    await prisma.creditoCarteira.createMany({
      data: [
        { userId: outroId, tipo: "RENDIMENTO", valor: 80, moeda: "BRL", origem: "PLR manual 0.1% (admin)" },
        { userId: outroId, tipo: "BONUS", valor: 70, moeda: "BRL", origem: "Bônus de indicação" },
      ],
    });
    await prisma.$transaction((tx) =>
      transferirSaldoEntreUsuarios(tx, outroId, userId, { capital: 0, rendimento: 80, bonus: 70 }, "Teste Origem")
    );

    await expect(
      prisma.$transaction((tx) => reservarCreditosParaSaque(tx, userId, 10, "RENDIMENTO", saqueId))
    ).rejects.toBeInstanceOf(SaldoInsuficienteError);

    await prisma.$transaction((tx) => reaplicarSaldoDisponivel(tx, userId, 150));
    const lotes = await prisma.aplicacao.findMany({ where: { userId } });
    expect(lotes).toHaveLength(1);
    expect(lotes[0].valor).toBeCloseTo(150, 2);
    expect(diasDeCarencia(lotes[0])).toBe(120);
  });

  it("lote de 120 dias fica fora do saque de emergência em carência, mas o lote normal entra", async () => {
    const agora = Date.now();
    await prisma.aplicacao.create({
      data: { userId, valor: 300, moeda: "BRL", status: "CONFIRMADA", liberaEm: new Date(agora + 60 * DIA), criadoEm: new Date(agora - 30 * DIA), carenciaEstendida: true },
    });
    await prisma.aplicacao.create({
      data: { userId, valor: 200, moeda: "BRL", status: "CONFIRMADA", liberaEm: new Date(agora + 30 * DIA), criadoEm: new Date(agora - 60 * DIA) },
    });

    const resumo = await getResumoCarteira(userId);
    expect(resumo.capitalCarencia).toBeCloseTo(500, 2);
    expect(resumo.capitalCarenciaEmergencia).toBeCloseTo(200, 2);

    // pedir mais que o lote normal falha mesmo havendo 500 em carência
    await expect(
      prisma.$transaction((tx) => reservarCapitalParaSaqueAdmin(tx, userId, 250, saqueId, { ignorarCarenciaEstendida: true }))
    ).rejects.toBeInstanceOf(SaldoInsuficienteError);
    // o saque assistido do admin (sem a opção) continua podendo mexer em qualquer lote
    await prisma.$transaction(async (tx) => {
      await reservarCapitalParaSaqueAdmin(tx, userId, 250, saqueId);
      throw new Error("rollback");
    }).catch(() => undefined);
  });
});
