import { describe, it, expect, vi } from "vitest";
import {
  comRetentativaDeConexao,
  ehFalhaDeConexaoTransitoria,
  ehOperacaoDeLeitura,
} from "@/lib/retentativa-conexao";

const erro = (code: string, message = "x") => Object.assign(new Error(message), { code });

describe("ehFalhaDeConexaoTransitoria", () => {
  it("pooler lotado (EMAXCONN) e banco inalcançável repetem, até em escrita", () => {
    expect(ehFalhaDeConexaoTransitoria(erro("P2039", "(EMAXCONN) max client connections reached"), false)).toBe(true);
    expect(ehFalhaDeConexaoTransitoria(erro("P2024"), false)).toBe(true);
    expect(ehFalhaDeConexaoTransitoria(erro("P1001"), false)).toBe(true);
    expect(ehFalhaDeConexaoTransitoria(new Error("Can't reach database server at x"), false)).toBe(true);
  });

  it("conexão que caiu no meio só repete leitura (a escrita pode ter sido aplicada)", () => {
    expect(ehFalhaDeConexaoTransitoria(erro("P1017"), true)).toBe(true);
    expect(ehFalhaDeConexaoTransitoria(erro("P1017"), false)).toBe(false);
    expect(ehFalhaDeConexaoTransitoria(new Error("Connection terminated unexpectedly"), true)).toBe(true);
    expect(ehFalhaDeConexaoTransitoria(new Error("Connection terminated unexpectedly"), false)).toBe(false);
  });

  it("erro de dados/lógica nunca repete (ex: violação de unicidade)", () => {
    expect(ehFalhaDeConexaoTransitoria(erro("P2002", "Unique constraint failed"), true)).toBe(false);
    expect(ehFalhaDeConexaoTransitoria(new Error("qualquer outro erro"), true)).toBe(false);
  });
});

describe("comRetentativaDeConexao", () => {
  it("repete até conseguir", async () => {
    const fn = vi.fn().mockRejectedValueOnce(erro("P2039")).mockRejectedValueOnce(erro("P2039")).mockResolvedValue("ok");
    await expect(comRetentativaDeConexao(fn, { somenteLeitura: true, esperaMs: 1 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("desiste depois das tentativas e devolve o erro original", async () => {
    const fn = vi.fn().mockRejectedValue(erro("P2039"));
    await expect(comRetentativaDeConexao(fn, { somenteLeitura: true, tentativas: 3, esperaMs: 1 })).rejects.toMatchObject({ code: "P2039" });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("erro que não é de conexão sobe na primeira, sem repetir", async () => {
    const fn = vi.fn().mockRejectedValue(erro("P2002"));
    await expect(comRetentativaDeConexao(fn, { somenteLeitura: false, esperaMs: 1 })).rejects.toMatchObject({ code: "P2002" });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("ehOperacaoDeLeitura", () => {
  it("reconhece leituras e escritas do Prisma", () => {
    for (const op of ["findUnique", "findFirst", "findMany", "count", "aggregate", "groupBy"]) expect(ehOperacaoDeLeitura(op)).toBe(true);
    for (const op of ["create", "update", "upsert", "delete", "createMany", "updateMany"]) expect(ehOperacaoDeLeitura(op)).toBe(false);
  });
});
