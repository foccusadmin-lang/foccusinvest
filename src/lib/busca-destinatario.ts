import { prisma } from "@/lib/prisma";
import { onlyDigits } from "@/lib/cpf-cnpj";

export type DestinatarioEncontrado = {
  id: string;
  nome: string;
  /** E-mail parcialmente escondido — o investidor confirma que achou a pessoa certa sem que a
   *  busca vire uma forma de descobrir e-mails de outros investidores. */
  emailMascarado: string;
};

export function mascararEmail(email: string): string {
  const [usuario, dominio] = email.split("@");
  if (!dominio) return "***";
  const visivel = usuario.slice(0, Math.min(2, usuario.length));
  return `${visivel}***@${dominio}`;
}

const MIN_CARACTERES = 3;
const MIN_CARACTERES_NOME = 4;
const MAX_RESULTADOS = 6;

/** Procura o investidor de destino de uma transferência pelo que o remetente digitou: nome, e-mail,
 *  ID, CPF/CNPJ ou chave Pix (de um saque que o destinatário já tenha pedido). Só devolve contas
 *  ativas (cadastro aprovado), nunca o próprio remetente, a carteira da empresa ou admins. E-mail,
 *  ID, documento e chave Pix só batem por igualdade exata; só o nome aceita trecho. */
export async function buscarDestinatarios(remetenteId: string, termoBruto: string): Promise<DestinatarioEncontrado[]> {
  const termo = termoBruto.trim();
  if (termo.length < MIN_CARACTERES) return [];

  const digitos = onlyDigits(termo);
  const ids = new Set<string>();

  // Chave Pix: compara com o que o destinatário já usou em pedidos de saque (original e normalizada).
  const variacoesPix = new Set<string>([termo, termo.toLowerCase()]);
  if (digitos.length >= 8) {
    variacoesPix.add(digitos);
    if (digitos.length === 10 || digitos.length === 11) variacoesPix.add(`+55${digitos}`);
    if (digitos.length === 12 || digitos.length === 13) variacoesPix.add(`+${digitos}`);
  }
  const porPix = await prisma.solicitacaoSaque.findMany({
    where: {
      OR: [
        { chavePixNormalizada: { in: [...variacoesPix] } },
        { chavePixOriginal: { in: [...variacoesPix] } },
      ],
    },
    select: { userId: true },
    distinct: ["userId"],
    take: 20,
  });
  porPix.forEach((s) => ids.add(s.userId));

  const filtroNome =
    termo.length >= MIN_CARACTERES_NOME
      ? [
          { name: { contains: termo, mode: "insensitive" as const } },
          { pessoaFisica: { nomeCompleto: { contains: termo, mode: "insensitive" as const } } },
          { pessoaJuridica: { razaoSocial: { contains: termo, mode: "insensitive" as const } } },
          { pessoaJuridica: { nomeFantasia: { contains: termo, mode: "insensitive" as const } } },
        ]
      : [];

  const candidatos = await prisma.user.findMany({
    where: {
      id: { not: remetenteId },
      statusCadastro: "APROVADO",
      perfil: { in: ["USUARIO", "LIDER"] },
      OR: [
        { id: termo },
        { email: { equals: termo, mode: "insensitive" } },
        ...(digitos.length === 11 ? [{ pessoaFisica: { cpf: { in: [digitos, termo] } } }] : []),
        ...(digitos.length === 14 ? [{ pessoaJuridica: { cnpj: { in: [digitos, termo] } } }] : []),
        ...(ids.size > 0 ? [{ id: { in: [...ids] } }] : []),
        ...filtroNome,
      ],
    },
    select: {
      id: true,
      email: true,
      name: true,
      pessoaFisica: { select: { nomeCompleto: true } },
      pessoaJuridica: { select: { razaoSocial: true, nomeFantasia: true } },
    },
    take: MAX_RESULTADOS,
    orderBy: { name: "asc" },
  });

  return candidatos.map((u) => ({
    id: u.id,
    nome: u.pessoaFisica?.nomeCompleto ?? u.pessoaJuridica?.nomeFantasia ?? u.pessoaJuridica?.razaoSocial ?? u.name ?? "Investidor",
    emailMascarado: mascararEmail(u.email),
  }));
}
