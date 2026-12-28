import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { normalizarNome } from "@/lib/migracao";
import { lerHistoricoIrt, rotuloTipoIrt } from "@/lib/irt";
import { EscritorPdf, dataBr, nomeDeArquivo, respostaPdf } from "@/lib/exportacao";

export const TAMANHO_MAXIMO_DOCUMENTO = 3 * 1024 * 1024;

/** Sugere o investidor pelo nome: só quando EXATAMENTE um cadastro tem aquele nome. */
export async function sugerirInvestidorPorNome(nome: string): Promise<string | null> {
  const alvo = normalizarNome(nome);
  const usuarios = await prisma.user.findMany({
    where: { perfil: { in: ["USUARIO", "LIDER"] } },
    select: {
      id: true,
      name: true,
      pessoaFisica: { select: { nomeCompleto: true } },
      pessoaJuridica: { select: { razaoSocial: true } },
    },
  });
  const iguais = usuarios.filter((u) =>
    [u.pessoaFisica?.nomeCompleto, u.pessoaJuridica?.razaoSocial, u.name].some((n) => n && normalizarNome(n) === alvo)
  );
  return iguais.length === 1 ? iguais[0].id : null;
}

export type ResultadoEnvio = { ok: boolean; mensagem: string };

/** Guarda um arquivo do IRT (HTML ou PDF) SEM publicar. O vínculo sugerido pelo nome ainda precisa
 *  ser conferido pelo admin antes de o investidor enxergar o documento. */
export async function receberDocumentoIrt(arquivoNome: string, bytes: Buffer, adminId: string): Promise<ResultadoEnvio> {
  if (bytes.length === 0) return { ok: false, mensagem: "Arquivo vazio." };
  if (bytes.length > TAMANHO_MAXIMO_DOCUMENTO) return { ok: false, mensagem: "Arquivo acima de 3 MB." };

  const ehPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  const historico = ehPdf ? null : lerHistoricoIrt(bytes.toString("utf8"));
  if (!ehPdf && !historico) {
    return { ok: false, mensagem: "Não é um PDF nem um histórico completo do IRT em HTML." };
  }

  const hash = createHash("sha256").update(bytes).digest("hex");
  if (await prisma.documentoLegado.findUnique({ where: { hash }, select: { id: true } })) {
    return { ok: false, mensagem: "Esse arquivo já tinha sido enviado." };
  }

  const nomeReferencia = historico?.nome ?? arquivoNome.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
  const userId = await sugerirInvestidorPorNome(nomeReferencia);
  await prisma.documentoLegado.create({
    data: {
      userId,
      nomeReferencia,
      loginIrt: historico?.login ?? null,
      periodoInicio: historico?.periodoInicio ?? null,
      periodoFim: historico?.periodoFim ?? null,
      totalRegistros: historico?.linhas.length ?? null,
      formato: ehPdf ? "PDF" : "HTML",
      arquivo: new Uint8Array(bytes),
      arquivoNome,
      hash,
      enviadoPorId: adminId,
    },
  });
  return { ok: true, mensagem: userId ? "Enviado, com investidor sugerido pelo nome." : "Enviado, sem investidor." };
}

/** Entrega o documento como PDF. O HTML original nunca é servido ao navegador (rodaria como página
 *  do próprio site): o conteúdo dele é reescrito em PDF. */
export async function entregarDocumentoIrt(doc: {
  formato: string;
  arquivo: Uint8Array;
  nomeReferencia: string;
}): Promise<Response> {
  const nomeSaida = `historico-irt-${nomeDeArquivo(doc.nomeReferencia)}.pdf`;
  if (doc.formato === "PDF") return respostaPdf(nomeSaida, new Uint8Array(doc.arquivo));

  const historico = lerHistoricoIrt(Buffer.from(doc.arquivo).toString("utf8"));
  if (!historico) return new Response("Não foi possível ler este documento.", { status: 500 });

  const pdf = await EscritorPdf.criar();
  pdf.novaPagina();
  pdf.texto("IRT - Invest Right Time", { tamanho: 14, negrito: true });
  pdf.texto("Histórico Completo de Movimentações (sistema anterior)", { tamanho: 11 });
  pdf.espaco();
  pdf.texto(`${historico.nome ?? doc.nomeReferencia}${historico.login ? ` (${historico.login})` : ""}`, { negrito: true });
  pdf.texto(
    `Gerado pelo IRT em ${historico.geradoEm ?? "data não informada"} · ${historico.linhas.length} registro(s)` +
      (historico.periodoInicio && historico.periodoFim
        ? ` · de ${dataBr(historico.periodoInicio)} a ${dataBr(historico.periodoFim)}`
        : ""),
    { cinza: true }
  );
  pdf.texto("Documento informativo: reprodução em PDF do arquivo original do IRT. Não altera saldos na Foccus Invest.", {
    tamanho: 8,
    cinza: true,
  });
  pdf.espaco();
  pdf.tabela(
    [
      { titulo: "Data/Hora", largura: 92 },
      { titulo: "Tipo", largura: 108 },
      { titulo: "Valor", largura: 70, direita: true },
      { titulo: "Status", largura: 58 },
      { titulo: "Descrição", largura: 187 },
    ],
    historico.linhas.map((l) => [l.dataHora, rotuloTipoIrt(l.tipo), l.valor, l.status, l.descricao])
  );
  return respostaPdf(nomeSaida, await pdf.salvar());
}
