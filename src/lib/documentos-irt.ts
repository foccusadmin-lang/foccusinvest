import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { lerHistoricoIrt, rotuloTipoIrt } from "@/lib/irt";
import { EscritorPdf, dataBr, nomeDeArquivo, respostaPdf } from "@/lib/exportacao";
import {
  conferirIdentidade,
  lerCadastroIrt,
  CABECALHO_CADASTRO,
  type ContaFoccus,
  type IdentidadeIrt,
} from "@/lib/conferencia-irt";

export const TAMANHO_MAXIMO_DOCUMENTO = 3 * 1024 * 1024;

/** Contas da Foccus com os dados usados na conferência. */
export async function contasParaConferencia(): Promise<ContaFoccus[]> {
  const usuarios = await prisma.user.findMany({
    where: { perfil: { in: ["USUARIO", "LIDER"] } },
    select: {
      id: true,
      name: true,
      email: true,
      pessoaFisica: { select: { nomeCompleto: true, cpf: true, telefone: true } },
      pessoaJuridica: { select: { razaoSocial: true, cnpj: true, cpfRepresentante: true, telefone: true } },
    },
  });
  const preenchidos = (...v: (string | null | undefined)[]) => v.filter((x): x is string => !!x);
  return usuarios.map((u) => ({
    id: u.id,
    email: u.email ?? "",
    nomes: preenchidos(u.pessoaFisica?.nomeCompleto, u.pessoaJuridica?.razaoSocial, u.name),
    documentos: preenchidos(u.pessoaFisica?.cpf, u.pessoaJuridica?.cnpj),
    documentosRepresentante: preenchidos(u.pessoaJuridica?.cpfRepresentante),
    telefones: preenchidos(u.pessoaFisica?.telefone, u.pessoaJuridica?.telefone),
  }));
}

/** O que se sabe de quem é o documento: o nome do arquivo mais o cadastro do IRT daquele código. */
export function identidadeDoDocumento(nomeReferencia: string, cadastro?: IdentidadeIrt | null): IdentidadeIrt {
  return {
    nomes: [nomeReferencia, ...(cadastro?.nomes ?? [])],
    emails: cadastro?.emails ?? [],
    telefones: cadastro?.telefones ?? [],
    documentos: cadastro?.documentos ?? [],
  };
}

export type ResultadoEnvio = { ok: boolean; mensagem: string };

/** Guarda o cadastro do IRT (CSV) e liga os documentos que ainda estão sem investidor. Quem já tem
 *  investidor não é trocado: a tela do admin aponta a divergência. */
export async function receberCadastroIrt(bytes: Buffer): Promise<ResultadoEnvio> {
  if (bytes.length > TAMANHO_MAXIMO_DOCUMENTO) return { ok: false, mensagem: "Arquivo acima de 3 MB." };
  const linhas = lerCadastroIrt(bytes.toString("utf8"));
  if (!linhas?.length) {
    return { ok: false, mensagem: `Não é o cadastro do IRT: a primeira linha precisa ser "${CABECALHO_CADASTRO}".` };
  }
  await prisma.$transaction([
    prisma.cadastroIrt.deleteMany({ where: { login: { in: linhas.map((l) => l.login) } } }),
    prisma.cadastroIrt.createMany({ data: linhas }),
  ]);

  const soltos = await prisma.documentoLegado.findMany({
    where: { userId: null },
    select: { id: true, nomeReferencia: true, loginIrt: true },
  });
  let ligados = 0;
  if (soltos.length) {
    const contas = await contasParaConferencia();
    const porLogin = new Map(linhas.map((l) => [l.login, l]));
    for (const doc of soltos) {
      const cadastro = porLogin.get(doc.loginIrt?.toUpperCase() ?? "");
      const { userId } = conferirIdentidade(identidadeDoDocumento(doc.nomeReferencia, cadastro), contas);
      if (!userId) continue;
      await prisma.documentoLegado.update({ where: { id: doc.id }, data: { userId } });
      ligados++;
    }
  }
  return {
    ok: true,
    mensagem: `Cadastro do IRT carregado: ${linhas.length} conta(s).` + (ligados ? ` ${ligados} documento(s) ligado(s).` : ""),
  };
}

/** Guarda um arquivo do IRT (HTML ou PDF) SEM publicar. O vínculo sugerido ainda precisa ser
 *  conferido pelo admin antes de o investidor enxergar o documento. */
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
  const cadastro = historico?.login
    ? await prisma.cadastroIrt.findUnique({ where: { login: historico.login.toUpperCase() } })
    : null;
  const conferencia = conferirIdentidade(identidadeDoDocumento(nomeReferencia, cadastro), await contasParaConferencia());
  const { userId } = conferencia;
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
  return {
    ok: true,
    mensagem: conferencia.confirmado
      ? "Enviado, com investidor confirmado."
      : userId
        ? "Enviado, com investidor sugerido (conferir)."
        : "Enviado, sem investidor.",
  };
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
