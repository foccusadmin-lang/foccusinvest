import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { conferirIdentidade, comparar, lerCadastroIrt, nomesCompativeis, type ContaFoccus } from "@/lib/conferencia-irt";

const conta = (id: string, dados: Partial<ContaFoccus> = {}): ContaFoccus => ({
  id, nomes: [], email: `${id}@exemplo.com`, documentos: [], documentosRepresentante: [], telefones: [], ...dados,
});
const pessoa = conta("pf", { nomes: ["João da Silva Souza"], documentos: ["111.111.111-11"], telefones: ["(11) 98888-7777"] });
const empresa = conta("pj", { nomes: ["Souza Comércio"], documentos: ["22.222.222/0001-22"], documentosRepresentante: ["11111111111"] });
const contas = [pessoa, empresa, conta("outra", { nomes: ["Maria Lima"] })];

const irt = (dados = {}) => ({ nomes: ["João Souza"], emails: [], telefones: [], documentos: [], ...dados });

describe("conferência de identidade", () => {
  it("aceita o nome abreviado, mas não um primeiro nome solto", () => {
    expect(nomesCompativeis("João Souza", "joao da silva SOUZA")).toBe(true);
    expect(nomesCompativeis("João", "João da Silva Souza")).toBe(false);
  });

  it("confirma pelo CPF do titular, sem confundir com a empresa em que é representante", () => {
    const r = conferirIdentidade(irt({ documentos: ["11111111111"] }), contas);
    expect(r).toMatchObject({ userId: "pf", confirmado: true });
  });

  it("não escolhe quando CPF e e-mail apontam para contas diferentes", () => {
    const r = conferirIdentidade(irt({ documentos: ["11111111111"], emails: ["pj@exemplo.com"] }), contas);
    expect(r).toMatchObject({ userId: null, confirmado: false, candidatos: ["pf", "pj"] });
  });

  it("e-mail igual com CPF diferente pede conferência", () => {
    const r = conferirIdentidade(irt({ emails: ["PF@exemplo.com"], documentos: ["99999999999"] }), contas);
    expect(r).toMatchObject({ userId: "pf", confirmado: false });
    expect(r.motivo).toContain("CPF é diferente");
  });

  it("nome com telefone confirma (ignorando +55 e o nono dígito); nome sozinho só sugere", () => {
    expect(conferirIdentidade(irt({ telefones: ["5511988887777"] }), contas).confirmado).toBe(true);
    expect(conferirIdentidade(irt(), contas)).toMatchObject({ userId: "pf", confirmado: false, motivo: "só o nome bate" });
  });

  it("mostra o que bate e o que não bate", () => {
    expect(comparar(irt({ emails: ["x@y.com"] }), pessoa)).toEqual({
      documento: "sem dado", email: "diferente", telefone: "sem dado", nome: "igual",
    });
  });

  it("lê o CSV com mais de um valor no campo", () => {
    const linhas = lerCadastroIrt("login;nome;email;telefone;cpf_cnpj\nab1;A|A;a@x.com|b@x.com;(11) 91234-5678;123\n")!;
    expect(linhas[0]).toEqual({
      login: "AB1", nomes: ["A"], emails: ["a@x.com", "b@x.com"], telefones: ["11912345678"], documentos: [],
    });
  });
});
