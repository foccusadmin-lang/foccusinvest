import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  perguntaSobreSaqueBloqueado,
  bloqueioDaConfiguracao,
  MODELO_MENSAGEM_BLOQUEIO,
  MENSAGEM_BLOQUEIO_GENERICA,
} from "@/lib/bloqueio-saque";

// Nada aqui toca a configuração real (compartilhada com produção): banco e config são simulados.
const m = vi.hoisted(() => ({
  config: { bloquearSaqueCapital: false, bloquearSaqueRendimento: false, mensagemSaqueBloqueado: "" },
  upsert: vi.fn(),
  mensagens: vi.fn(),
  saqueCreate: vi.fn(),
  gemini: vi.fn(),
}));
vi.mock("@/lib/configuracao", () => ({ getConfiguracao: async () => m.config }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/gemini", () => ({ perguntarGemini: m.gemini, GeminiIndisponivelError: class extends Error {} }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    configuracaoSistema: { upsert: m.upsert },
    logAuditoria: { create: vi.fn() },
    user: { findUnique: vi.fn(async () => ({ id: "u1", name: "Maria", perfil: "USUARIO", statusCadastro: "APROVADO" })) },
    mensagemGuia: { createMany: m.mensagens },
    solicitacaoSaque: { create: m.saqueCreate },
    $transaction: vi.fn(),
  },
}));

const ambos = { capital: true, rendimento: true, mensagem: "AVISO OFICIAL" };

async function entrarComo(perfil: "ADMIN" | "USUARIO") {
  const { auth } = await import("@/auth");
  // @ts-expect-error — mock simplificado
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1", perfil, statusCadastro: "APROVADO" } });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.config = { bloquearSaqueCapital: false, bloquearSaqueRendimento: false, mensagemSaqueBloqueado: "" };
});

describe("perguntaSobreSaqueBloqueado", () => {
  it("reconhece as perguntas sobre saque", () => {
    for (const p of [
      "Porque não está sacando?",
      "o que aconteceu com o saque",
      "Por que está bloqueado?",
      "quando posso sacar meu dinheiro",
      "não consigo retirar",
      "quero resgatar",
      "meu pix não caiu",
      "quando vão liberar meu dinheiro?",
    ]) {
      expect(perguntaSobreSaqueBloqueado(p, ambos), p).toBe(true);
    }
  });

  it("não intercepta outros assuntos", () => {
    for (const p of ["quanto rendeu essa semana?", "como faço um aporte?", "o que é o plano de liderança"]) {
      expect(perguntaSobreSaqueBloqueado(p, ambos), p).toBe(false);
    }
  });

  it("sem bloqueio, nunca intercepta", () => {
    expect(perguntaSobreSaqueBloqueado("quero sacar", { ...ambos, capital: false, rendimento: false })).toBe(false);
  });

  it("citando só o tipo liberado, quem responde é o assistente", () => {
    const soCapital = { ...ambos, rendimento: false };
    expect(perguntaSobreSaqueBloqueado("posso sacar meu rendimento?", soCapital)).toBe(false);
    expect(perguntaSobreSaqueBloqueado("posso sacar meu capital?", soCapital)).toBe(true);
    expect(perguntaSobreSaqueBloqueado("posso sacar?", soCapital)).toBe(true);
  });
});

describe("mensagem", () => {
  it("usa a genérica se o admin não escreveu nada", () => {
    expect(bloqueioDaConfiguracao({ bloquearSaqueCapital: true, bloquearSaqueRendimento: false, mensagemSaqueBloqueado: "  " }).mensagem).toBe(
      MENSAGEM_BLOQUEIO_GENERICA
    );
  });
});

describe("pedido de saque com bloqueio ligado", () => {
  it("capital e emergência de carência devolvem a mensagem e não criam nada", async () => {
    m.config = { bloquearSaqueCapital: true, bloquearSaqueRendimento: false, mensagemSaqueBloqueado: "AVISO OFICIAL" };
    await entrarComo("USUARIO");
    const { solicitarSaqueCapital, solicitarSaqueEmergenciaCarencia } = await import("@/app/painel/actions");
    const f = new FormData();
    f.set("valor", "100,00");
    await expect(solicitarSaqueCapital(undefined, f)).resolves.toEqual({ error: "AVISO OFICIAL" });
    await expect(solicitarSaqueEmergenciaCarencia(undefined, f)).resolves.toEqual({ error: "AVISO OFICIAL" });
    expect(m.saqueCreate).not.toHaveBeenCalled();
  });

  it("rendimento (inclusive por fonte) devolve a mensagem", async () => {
    m.config = { bloquearSaqueCapital: false, bloquearSaqueRendimento: true, mensagemSaqueBloqueado: "AVISO OFICIAL" };
    await entrarComo("USUARIO");
    const { solicitarSaqueRendimento, solicitarSaqueRendimentoPorFonte } = await import("@/app/painel/actions");
    const f = new FormData();
    f.set("valor", "100,00");
    await expect(solicitarSaqueRendimento(undefined, f)).resolves.toEqual({ error: "AVISO OFICIAL" });
    await expect(solicitarSaqueRendimentoPorFonte(undefined, f)).resolves.toEqual({ error: "AVISO OFICIAL" });
    expect(m.saqueCreate).not.toHaveBeenCalled();
  });

  it("o chat responde com a mensagem do admin, sem chamar a IA", async () => {
    m.config = { bloquearSaqueCapital: true, bloquearSaqueRendimento: true, mensagemSaqueBloqueado: "AVISO OFICIAL" };
    await entrarComo("USUARIO");
    const { enviarMensagemGuia } = await import("@/app/painel/guia-actions");
    const r = await enviarMensagemGuia([{ role: "user", texto: "o que aconteceu com meu saque?" }]);
    expect(r).toEqual({ resposta: "AVISO OFICIAL" });
    expect(m.gemini).not.toHaveBeenCalled();
    expect(m.mensagens).toHaveBeenCalled();
  });
});

describe("definirBloqueioSaque", () => {
  const form = (capital: string, mensagem: string) => {
    const f = new FormData();
    f.set("bloquearSaqueCapital", capital);
    f.set("bloquearSaqueRendimento", "0");
    f.set("mensagemSaqueBloqueado", mensagem);
    return f;
  };
  const acao = async () => (await import("@/app/restrito/painel/config-actions")).definirBloqueioSaque;

  it("só admin", async () => {
    await entrarComo("USUARIO");
    const r = await (await acao())(undefined, form("1", "x"));
    expect(r?.error).toBeDefined();
    expect(m.upsert).not.toHaveBeenCalled();
  });

  it("não bloqueia sem mensagem nem com o modelo por preencher", async () => {
    await entrarComo("ADMIN");
    expect((await (await acao())(undefined, form("1", "  ")))?.error).toMatch(/mensagem/i);
    expect((await (await acao())(undefined, form("1", MODELO_MENSAGEM_BLOQUEIO)))?.error).toMatch(/colchetes/i);
    expect(m.upsert).not.toHaveBeenCalled();
  });

  it("grava o bloqueio e a mensagem; liberar não exige mensagem", async () => {
    await entrarComo("ADMIN");
    const preenchida = MODELO_MENSAGEM_BLOQUEIO.replace("[VALOR ANTERIOR]", "761 mil").replace("[VALOR ATUAL]", "432 mil");
    expect((await (await acao())(undefined, form("1", preenchida)))?.sucesso).toMatch(/capital/);
    expect(m.upsert.mock.calls[0][0].update).toEqual({
      bloquearSaqueCapital: true,
      bloquearSaqueRendimento: false,
      mensagemSaqueBloqueado: preenchida,
    });
    expect((await (await acao())(undefined, form("0", "")))?.sucesso).toMatch(/liberados/i);
  });
});
