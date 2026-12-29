import { describe, it, expect, vi, beforeEach } from "vitest";

// Prisma e sessão simulados: nada é lido nem gravado no banco.
const db = vi.hoisted(() => ({
  user: { findMany: vi.fn() },
  documentoLegado: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  cadastroIrt: { findUnique: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(),
}));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/auth", () => ({ auth }));

import { lerHistoricoIrt } from "@/lib/irt";
import { receberDocumentoIrt, receberCadastroIrt, entregarDocumentoIrt } from "@/lib/documentos-irt";
import { GET } from "@/app/painel/historico/irt/[id]/route";

const linha = (data: string, valor: string) =>
  `<tr><td>${data}, 10:00:00</td><td>Maria &amp; Silva (ABCMARIA)</td><td>plr_release</td><td class="positive">${valor}</td><td><span class="status-approved">Concluído</span></td><td>PLR liberado 🚀</td></tr>`;
const html = (linhas: string[], declarado = linhas.length) =>
  `<html><body><h1>IRT - Invest Right Time</h1><p><strong>Data de Geração:</strong> 31/07/2026, 19:00:00</p><p><strong>Total de Registros:</strong> ${declarado}</p><table><thead><tr><th>Data/Hora</th></tr></thead><tbody>${linhas.join("")}</tbody></table></body></html>`;
const exemplo = html([linha("30/07/2026", "+R$ 5,57"), linha("28/07/2025", "+R$ 1,00")]);

const usuario = (id: string, nome: string) => ({
  id, name: null, email: `${id}@exemplo.com`, pessoaFisica: { nomeCompleto: nome, cpf: null, telefone: null }, pessoaJuridica: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([usuario("u1", "María & Silva"), usuario("u2", "Outra Pessoa")]);
  db.documentoLegado.findUnique.mockResolvedValue(null);
  db.cadastroIrt.findUnique.mockResolvedValue(null);
});

describe("cadastro do IRT", () => {
  const csv = "\uFEFFlogin;nome;email;telefone;cpf_cnpj\nabcmaria;Maria;U2@Exemplo.com;;123.456.789-01\n";

  it("carrega e liga só os documentos sem investidor, pelo e-mail", async () => {
    db.documentoLegado.findMany.mockResolvedValue([{ id: "d1", nomeReferencia: "Apelido", loginIrt: "ABCMARIA" }]);
    expect((await receberCadastroIrt(Buffer.from(csv))).ok).toBe(true);
    expect(db.cadastroIrt.createMany.mock.calls[0][0].data[0]).toMatchObject({
      login: "ABCMARIA", emails: ["u2@exemplo.com"], documentos: ["12345678901"],
    });
    expect(db.documentoLegado.findMany.mock.calls[0][0].where).toEqual({ userId: null });
    expect(db.documentoLegado.update).toHaveBeenCalledWith({ where: { id: "d1" }, data: { userId: "u2" } });
  });

  it("recusa outro arquivo sem gravar nada", async () => {
    expect((await receberCadastroIrt(Buffer.from("Nome;Capital\nx;1"))).ok).toBe(false);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("leitura do histórico do IRT", () => {
  it("lê nome, código, período e linhas", () => {
    const h = lerHistoricoIrt(exemplo)!;
    expect([h.nome, h.login, h.linhas.length]).toEqual(["Maria & Silva", "ABCMARIA", 2]);
    expect(h.periodoInicio?.toISOString().slice(0, 10)).toBe("2025-07-28");
    expect(h.periodoFim?.toISOString().slice(0, 10)).toBe("2026-07-30");
    expect(h.linhas[0]).toMatchObject({ tipo: "plr_release", valor: "+R$ 5,57", status: "Concluído" });
  });

  it("recusa arquivo de outra origem ou incompleto", () => {
    expect(lerHistoricoIrt("<html><table></table></html>")).toBeNull();
    expect(lerHistoricoIrt(html([linha("30/07/2026", "+R$ 1,00")], 5))).toBeNull();
  });
});

describe("envio", () => {
  it("guarda sem publicar, sugerindo o investidor pelo nome (sem ligar pra acento)", async () => {
    const r = await receberDocumentoIrt("historico.html", Buffer.from(exemplo), "admin1");
    expect(r.ok).toBe(true);
    const { data } = db.documentoLegado.create.mock.calls[0][0];
    expect(data).toMatchObject({ userId: "u1", formato: "HTML", totalRegistros: 2, loginIrt: "ABCMARIA" });
    expect(data.publicado).toBeUndefined(); // o padrão do banco é false
  });

  it("com dois cadastros de mesmo nome não escolhe nenhum", async () => {
    db.user.findMany.mockResolvedValue([usuario("u1", "Maria & Silva"), usuario("u3", "Maria & Silva")]);
    await receberDocumentoIrt("historico.html", Buffer.from(exemplo), "admin1");
    expect(db.documentoLegado.create.mock.calls[0][0].data.userId).toBeNull();
  });

  it("recusa repetido, grande demais e tipo desconhecido", async () => {
    expect((await receberDocumentoIrt("a.html", Buffer.from("<html>oi</html>"), "admin1")).ok).toBe(false);
    expect((await receberDocumentoIrt("a.pdf", Buffer.alloc(4 * 1024 * 1024), "admin1")).ok).toBe(false);
    db.documentoLegado.findUnique.mockResolvedValue({ id: "x" });
    expect((await receberDocumentoIrt("a.html", Buffer.from(exemplo), "admin1")).ok).toBe(false);
    expect(db.documentoLegado.create).not.toHaveBeenCalled();
  });
});

describe("download", () => {
  const doc = { formato: "HTML", arquivo: new Uint8Array(Buffer.from(exemplo)), nomeReferencia: "Maria Silva" };
  const pedir = () => GET(new Request("http://x"), { params: Promise.resolve({ id: "d1" }) });

  it("entrega o HTML convertido em PDF, como anexo", async () => {
    const r = await entregarDocumentoIrt(doc);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toContain("attachment");
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("o investidor só recebe documento publicado e dele, pelo id da sessão", async () => {
    auth.mockResolvedValue({ user: { id: "u1", statusCadastro: "APROVADO" } });
    db.documentoLegado.findFirst.mockResolvedValue(doc);
    expect((await pedir()).status).toBe(200);
    expect(db.documentoLegado.findFirst).toHaveBeenCalledWith({ where: { id: "d1", userId: "u1", publicado: true } });

    db.documentoLegado.findFirst.mockResolvedValue(null); // documento de outra pessoa ou não publicado
    expect((await pedir()).status).toBe(404);
  });

  it("sem sessão ou sem cadastro aprovado não consulta nada", async () => {
    auth.mockResolvedValue(null);
    expect((await pedir()).status).toBe(401);
    auth.mockResolvedValue({ user: { id: "u1", statusCadastro: "PENDENTE" } });
    expect((await pedir()).status).toBe(404);
    expect(db.documentoLegado.findFirst).not.toHaveBeenCalled();
  });
});
