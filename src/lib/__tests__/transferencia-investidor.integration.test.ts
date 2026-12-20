import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { transferirSaldoEntreUsuarios, SaldoInsuficienteError, ORIGEM_TRANSFERENCIA_SALDO } from "@/lib/carteira";
import { buscarDestinatarios, mascararEmail } from "@/lib/busca-destinatario";

const DIA = 24 * 60 * 60 * 1000;

/** Transferência feita pelo próprio investidor (serviço "Transferência entre usuários") e a busca
 *  do destinatário por nome, e-mail, ID, CPF ou chave Pix. Contas descartáveis @example.com. */
describe("transferência entre investidores (serviço) e busca de destinatário", () => {
  let remetenteId: string;
  let destinoId: string;
  let emailDestino: string;
  let cpfDestino: string;
  const nada = { capital: 0, rendimento: 0, bonus: 0 };
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  beforeEach(async () => {
    emailDestino = `teste.transfinv.destino.${stamp}@example.com`;
    const remetente = await prisma.user.create({
      data: { email: `teste.transfinv.rem.${stamp}@example.com`, name: "Remetente Teste", perfil: "USUARIO", statusCadastro: "APROVADO" },
    });
    const destino = await prisma.user.create({
      data: { email: emailDestino, name: "Zuleica Xavantina Teste", perfil: "USUARIO", statusCadastro: "APROVADO" },
    });
    remetenteId = remetente.id;
    destinoId = destino.id;
    cpfDestino = `9${stamp}`.replace(/\D/g, "").padEnd(11, "0").slice(0, 11);
    await prisma.pessoaFisica.create({
      data: { userId: destinoId, nomeCompleto: "Zuleica Xavantina Teste", cpf: cpfDestino, dataNascimento: new Date("1990-01-01") },
    });

    const agora = Date.now();
    await prisma.aplicacao.createMany({
      data: [
        // liberado
        { userId: remetenteId, valor: 400, moeda: "BRL", status: "CONFIRMADA", criadoEm: new Date(agora - 200 * DIA), liberaEm: new Date(agora - 100 * DIA) },
        // em carência
        { userId: remetenteId, valor: 900, moeda: "BRL", status: "CONFIRMADA", criadoEm: new Date(agora - 10 * DIA), liberaEm: new Date(agora + 80 * DIA) },
      ],
    });
    await prisma.creditoCarteira.createMany({
      data: [
        { userId: remetenteId, tipo: "RENDIMENTO", valor: 50, moeda: "BRL", origem: "PLR manual 0.1% (admin)" },
        { userId: remetenteId, tipo: "RENDIMENTO", valor: 25, moeda: "BRL", origem: `${ORIGEM_TRANSFERENCIA_SALDO} — Alguém` },
        { userId: remetenteId, tipo: "BONUS", valor: 30, moeda: "BRL", origem: "Bônus de indicação" },
      ],
    });
  });

  afterEach(async () => {
    const ids = [remetenteId, destinoId];
    await prisma.solicitacaoSaque.deleteMany({ where: { userId: { in: ids } } });
    await prisma.creditoCarteira.deleteMany({ where: { userId: { in: ids } } });
    await prisma.aplicacao.deleteMany({ where: { userId: { in: ids } } });
    await prisma.pessoaFisica.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  const transferir = (valores: Partial<typeof nada>) =>
    prisma.$transaction((tx) =>
      transferirSaldoEntreUsuarios(tx, remetenteId, destinoId, { ...nada, ...valores }, "Remetente Teste", { porInvestidor: true })
    );

  it("transfere capital liberado, PLR e bônus próprios; o lote do destino é marcado como transferência entre usuários", async () => {
    await transferir({ capital: 150, rendimento: 20, bonus: 30 });
    const lote = await prisma.aplicacao.findFirstOrThrow({ where: { userId: destinoId } });
    expect(lote.valor).toBeCloseTo(150, 2);
    expect(lote.origem).toBe("TRANSFERENCIA_ENTRE_USUARIOS");
    const cred = await prisma.creditoCarteira.findMany({ where: { userId: destinoId } });
    expect(cred.map((c) => [c.tipo, c.valor]).sort()).toEqual([["BONUS", 30], ["RENDIMENTO", 20]]);
  });

  it("não deixa transferir capital em carência", async () => {
    await expect(transferir({ capital: 500 })).rejects.toBeInstanceOf(SaldoInsuficienteError); // só 400 liberado
    expect(await prisma.aplicacao.count({ where: { userId: destinoId } })).toBe(0);
    const emCarencia = await prisma.aplicacao.findFirstOrThrow({ where: { userId: remetenteId, valor: 900 } });
    expect(emCarencia.valor).toBe(900);
  });

  it("não repassa o PLR que o próprio remetente recebeu por transferência", async () => {
    await expect(transferir({ rendimento: 60 })).rejects.toBeInstanceOf(SaldoInsuficienteError); // próprio = 50
    await transferir({ rendimento: 50 });
    const restante = await prisma.creditoCarteira.findMany({ where: { userId: remetenteId, tipo: "RENDIMENTO", utilizadoEm: null } });
    expect(restante.map((c) => c.origem)).toEqual([`${ORIGEM_TRANSFERENCIA_SALDO} — Alguém`]);
  });

  describe("buscarDestinatarios", () => {
    it("acha por e-mail (sem diferenciar maiúsculas), por ID, por CPF e por nome parcial", async () => {
      const porEmail = await buscarDestinatarios(remetenteId, emailDestino.toUpperCase());
      expect(porEmail.map((r) => r.id)).toEqual([destinoId]);
      expect(porEmail[0].emailMascarado).toBe(mascararEmail(emailDestino));
      expect(porEmail[0].emailMascarado).not.toContain("transfinv");

      expect((await buscarDestinatarios(remetenteId, destinoId)).map((r) => r.id)).toEqual([destinoId]);
      expect((await buscarDestinatarios(remetenteId, cpfDestino)).map((r) => r.id)).toEqual([destinoId]);
      expect((await buscarDestinatarios(remetenteId, "xavantina")).map((r) => r.id)).toEqual([destinoId]);
    });

    it("acha pela chave Pix que o destinatário já usou num saque", async () => {
      await prisma.solicitacaoSaque.create({
        data: {
          userId: destinoId,
          tipo: "RENDIMENTO",
          valor: 10,
          chavePixOriginal: "(11) 98888-7777",
          chavePixNormalizada: "+5511988887777",
          chavePixTipo: "TELEFONE",
        },
      });
      expect((await buscarDestinatarios(remetenteId, "11988887777")).map((r) => r.id)).toEqual([destinoId]);
      expect((await buscarDestinatarios(remetenteId, "+5511988887777")).map((r) => r.id)).toEqual([destinoId]);
    });

    it("não devolve o próprio remetente, conta não aprovada nem termo curto/parcial de e-mail", async () => {
      expect(await buscarDestinatarios(remetenteId, `teste.transfinv.rem.${stamp}@example.com`)).toEqual([]);
      await prisma.user.update({ where: { id: destinoId }, data: { statusCadastro: "PENDENTE" } });
      expect(await buscarDestinatarios(remetenteId, emailDestino)).toEqual([]);
      await prisma.user.update({ where: { id: destinoId }, data: { statusCadastro: "APROVADO" } });
      expect(await buscarDestinatarios(remetenteId, "ab")).toEqual([]);
      expect(await buscarDestinatarios(remetenteId, "teste.transfinv.destino")).toEqual([]); // e-mail só por igualdade
    });
  });
});
