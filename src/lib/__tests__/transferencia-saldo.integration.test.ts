import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  transferirSaldoEntreUsuarios,
  getResumoCarteira,
  SaldoInsuficienteError,
  ORIGEM_TRANSFERENCIA_SALDO,
} from "@/lib/carteira";

/** Transferência entre investidores de capital, rendimento (PLR) e bônus, em qualquer combinação,
 *  parcial ou total — com contas descartáveis (`teste.*@example.com`). */
describe("transferirSaldoEntreUsuarios", () => {
  let origemId: string;
  let destinoId: string;
  const nada = { capital: 0, rendimento: 0, bonus: 0 };

  beforeEach(async () => {
    const stamp = `${Date.now()}.${Math.random().toString(36).slice(2)}`;
    const origem = await prisma.user.create({
      data: { email: `teste.transfsaldo.origem.${stamp}@example.com`, name: "Teste Origem", perfil: "LIDER", statusCadastro: "APROVADO" },
    });
    const destino = await prisma.user.create({
      data: { email: `teste.transfsaldo.destino.${stamp}@example.com`, name: "Teste Destino", perfil: "USUARIO", statusCadastro: "APROVADO" },
    });
    origemId = origem.id;
    destinoId = destino.id;

    await prisma.aplicacao.create({
      data: { userId: origemId, valor: 500, moeda: "BRL", status: "CONFIRMADA", liberaEm: new Date(Date.now() + 86400000) },
    });
    await prisma.creditoCarteira.createMany({
      data: [
        { userId: origemId, tipo: "RENDIMENTO", valor: 30, moeda: "BRL", origem: "PLR manual 0.1% (admin)", criadoEm: new Date("2020-01-01T15:00:00Z") },
        { userId: origemId, tipo: "RENDIMENTO", valor: 20, moeda: "BRL", origem: "PLR manual 0.1% (admin)", criadoEm: new Date("2020-01-02T15:00:00Z") },
        { userId: origemId, tipo: "RENDIMENTO", valor: 99, moeda: "BRL", origem: "Incentivo de liderança 0.1% (automático)", criadoEm: new Date("2020-01-03T15:00:00Z") },
        { userId: origemId, tipo: "BONUS", valor: 40, moeda: "BRL", origem: "Bônus de indicação" },
      ],
    });
  });

  afterEach(async () => {
    await prisma.creditoCarteira.deleteMany({ where: { userId: { in: [origemId, destinoId] } } });
    await prisma.aplicacao.deleteMany({ where: { userId: { in: [origemId, destinoId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [origemId, destinoId] } } });
  });

  const transferir = (valores: Partial<typeof nada>) =>
    prisma.$transaction((tx) =>
      transferirSaldoEntreUsuarios(tx, origemId, destinoId, { ...nada, ...valores }, "Teste Origem")
    );

  const livre = async (userId: string, tipo: "RENDIMENTO" | "BONUS", incentivo = false) => {
    const linhas = await prisma.creditoCarteira.findMany({ where: { userId, tipo, utilizadoEm: null, solicitacaoSaqueId: null } });
    return linhas
      .filter((l) => l.origem.startsWith("Incentivo") === incentivo)
      .reduce((a, l) => a + l.valor, 0);
  };

  it("transfere os três tipos de uma vez, parcial em cada um", async () => {
    await transferir({ capital: 200, rendimento: 35, bonus: 15 });

    const capOrigem = await prisma.aplicacao.aggregate({ where: { userId: origemId, status: "CONFIRMADA" }, _sum: { valor: true } });
    expect(capOrigem._sum.valor).toBeCloseTo(300, 2);
    const lote = await prisma.aplicacao.findFirstOrThrow({ where: { userId: destinoId, origem: "TRANSFERENCIA" } });
    expect(lote.valor).toBeCloseTo(200, 2);

    expect(await livre(origemId, "RENDIMENTO")).toBeCloseTo(15, 2); // 50 - 35
    expect(await livre(destinoId, "RENDIMENTO")).toBeCloseTo(35, 2);
    expect(await livre(origemId, "BONUS")).toBeCloseTo(25, 2); // 40 - 15
    expect(await livre(destinoId, "BONUS")).toBeCloseTo(15, 2);

    const credito = await prisma.creditoCarteira.findFirstOrThrow({ where: { userId: destinoId, tipo: "RENDIMENTO" } });
    expect(credito.origem).toBe(`${ORIGEM_TRANSFERENCIA_SALDO} — Teste Origem`);
  });

  it("transferência total de rendimento e de bônus zera o saldo da origem", async () => {
    await transferir({ rendimento: 50, bonus: 40 });
    expect(await livre(origemId, "RENDIMENTO")).toBeCloseTo(0, 2);
    expect(await livre(origemId, "BONUS")).toBeCloseTo(0, 2);
    expect(await livre(destinoId, "RENDIMENTO")).toBeCloseTo(50, 2);
    expect(await livre(destinoId, "BONUS")).toBeCloseTo(40, 2);
  });

  it("só PLR: o incentivo de liderança da origem nunca é tocado, nem pedindo mais que o PLR", async () => {
    await expect(transferir({ rendimento: 60 })).rejects.toBeInstanceOf(SaldoInsuficienteError); // PLR = 50
    expect(await livre(origemId, "RENDIMENTO", true)).toBeCloseTo(99, 2);
    expect(await livre(destinoId, "RENDIMENTO")).toBeCloseTo(0, 2);
  });

  it("preserva a data original do que sobra e do que saiu numa transferência parcial", async () => {
    await transferir({ rendimento: 40 }); // consome a linha de 30 inteira + 10 da de 20
    const linhas = await prisma.creditoCarteira.findMany({
      where: { userId: origemId, tipo: "RENDIMENTO", origem: { startsWith: "PLR" } },
      orderBy: { criadoEm: "asc" },
    });
    expect(linhas.map((l) => l.criadoEm.toISOString().slice(0, 10))).toEqual(["2020-01-01", "2020-01-02", "2020-01-02"]);
    expect(linhas.filter((l) => l.utilizadoEm === null).reduce((a, l) => a + l.valor, 0)).toBeCloseTo(10, 2);
  });

  it("tudo ou nada: se um dos tipos não tem saldo, nenhum é transferido", async () => {
    await expect(transferir({ capital: 100, rendimento: 10, bonus: 500 })).rejects.toBeInstanceOf(SaldoInsuficienteError);
    const capOrigem = await prisma.aplicacao.aggregate({ where: { userId: origemId, status: "CONFIRMADA" }, _sum: { valor: true } });
    expect(capOrigem._sum.valor).toBeCloseTo(500, 2);
    expect(await prisma.aplicacao.count({ where: { userId: destinoId } })).toBe(0);
    expect(await livre(origemId, "RENDIMENTO")).toBeCloseTo(50, 2);
    expect(await livre(destinoId, "RENDIMENTO")).toBeCloseTo(0, 2);
  });

  it("recusa transferência sem nenhum valor", async () => {
    await expect(transferir({})).rejects.toThrow(/pelo menos um/i);
  });

  it("o rendimento transferido aparece como PLR do destino, mas não conta como rendimento novo no gráfico", async () => {
    await transferir({ rendimento: 20 });
    const r = await getResumoCarteira(destinoId);
    expect(r.distribuicoesDisponiveis).toBeCloseTo(20, 2);
    expect(r.historicoRendimentos.reduce((a, p) => a + p.valor, 0)).toBeCloseTo(0, 2);
  });
});
