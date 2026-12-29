/** Confere de quem é cada histórico do IRT comparando o cadastro de lá com o da Foccus, por CPF/CNPJ,
 *  e-mail, telefone e nome (o código do IRT não é o código de indicação da Foccus). Só cálculo. */
import { normalizarNome } from "@/lib/migracao";

export type IdentidadeIrt = { nomes: string[]; emails: string[]; telefones: string[]; documentos: string[] };
export type CadastroIrtLinha = IdentidadeIrt & { login: string };

export type ContaFoccus = {
  id: string;
  nomes: string[];
  email: string;
  /** CPF da pessoa física ou CNPJ da empresa: identifica o titular da conta. */
  documentos: string[];
  /** CPF do representante de uma conta de empresa: a mesma pessoa costuma ter também a conta dela. */
  documentosRepresentante: string[];
  telefones: string[];
};

export type Sinal = "igual" | "diferente" | "sem dado";
export type Comparacao = { documento: Sinal; email: Sinal; telefone: Sinal; nome: Sinal };

export type ResultadoConferencia = {
  userId: string | null;
  /** true = dá pra confiar no vínculo sem olhar um a um. */
  confirmado: boolean;
  /** Por que não está confirmado; null quando está. */
  motivo: string | null;
  /** Contas envolvidas quando os dados apontam pra mais de uma. */
  candidatos: string[];
};

const digitos = (v: string) => v.replace(/\D/g, "");

export const normalizarEmail = (v: string) => v.trim().toLowerCase();

/** DDD + 8 últimos dígitos: ignora o +55 e o nono dígito. */
export function normalizarTelefone(v: string): string {
  const d = digitos(v).replace(/^55(?=\d{10,11}$)/, "");
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : "";
}

/** Iguais, ou um é o outro abreviado ("Emerson Ribeiro" e "Emerson da Silva Ribeiro"). */
export function nomesCompativeis(a: string, b: string): boolean {
  const [x, y] = [a, b].map((n) => normalizarNome(n).split(" ").filter(Boolean));
  const [curto, longo] = x.length <= y.length ? [x, y] : [y, x];
  return curto.length >= 2 ? curto.every((p) => longo.includes(p)) : x.join(" ") === y.join(" ");
}

function sinal(deLa: string[], daqui: string[], bate: (a: string, b: string) => boolean = (a, b) => a === b): Sinal {
  if (!deLa.length || !daqui.length) return "sem dado";
  return deLa.some((a) => daqui.some((b) => bate(a, b))) ? "igual" : "diferente";
}

export function comparar(irt: IdentidadeIrt, conta: ContaFoccus): Comparacao {
  return {
    documento: sinal(
      irt.documentos.map(digitos).filter(Boolean),
      [...conta.documentos, ...conta.documentosRepresentante].map(digitos).filter(Boolean)
    ),
    email: sinal(irt.emails.map(normalizarEmail).filter(Boolean), [normalizarEmail(conta.email)]),
    telefone: sinal(
      irt.telefones.map(normalizarTelefone).filter(Boolean),
      conta.telefones.map(normalizarTelefone).filter(Boolean)
    ),
    nome: sinal(irt.nomes.filter(Boolean), conta.nomes.filter(Boolean), nomesCompativeis),
  };
}

export function conferirIdentidade(irt: IdentidadeIrt, contas: ContaFoccus[]): ResultadoConferencia {
  const docs = new Set(irt.documentos.map(digitos).filter(Boolean));
  const emails = new Set(irt.emails.map(normalizarEmail).filter(Boolean));
  const comparadas = contas.map((conta) => ({ conta, c: comparar(irt, conta) }));
  const resultado = (
    userId: string | null,
    motivo: string | null,
    candidatos: string[] = []
  ): ResultadoConferencia => ({ userId, confirmado: userId !== null && motivo === null, motivo, candidatos });

  // 1. CPF/CNPJ do próprio titular ou e-mail de acesso: identificam a conta.
  const fortes = comparadas.filter(
    ({ conta }) => conta.documentos.some((d) => docs.has(digitos(d))) || emails.has(normalizarEmail(conta.email))
  );
  if (fortes.length > 1) {
    return resultado(null, "CPF/CNPJ e e-mail apontam para contas diferentes", fortes.map((f) => f.conta.id));
  }
  if (fortes.length === 1) {
    const [{ conta, c }] = fortes;
    return resultado(conta.id, c.documento === "diferente" ? "o e-mail é igual, mas o CPF é diferente" : null);
  }

  // 2. Sem eles, um dado só não basta: precisa do nome junto com o CPF do representante ou o telefone.
  const nomeIgual = comparadas.filter(({ c }) => c.nome === "igual");
  const comApoio = nomeIgual.filter(({ c }) => c.documento === "igual" || c.telefone === "igual");
  if (comApoio.length === 1) {
    const [{ conta, c }] = comApoio;
    return resultado(conta.id, c.documento === "diferente" ? "nome e telefone iguais, mas o CPF é diferente" : null);
  }
  if (comApoio.length > 1 || nomeIgual.length > 1) {
    const varias = comApoio.length > 1 ? comApoio : nomeIgual;
    return resultado(null, "mais de uma conta com esses dados", varias.map((v) => v.conta.id));
  }
  if (nomeIgual.length === 1) return resultado(nomeIgual[0].conta.id, "só o nome bate");

  for (const [campo, motivo] of [["documento", "só o CPF do representante bate"], ["telefone", "só o telefone bate"]] as const) {
    const achadas = comparadas.filter(({ c }) => c[campo] === "igual");
    if (achadas.length === 1) return resultado(achadas[0].conta.id, motivo);
    if (achadas.length > 1) return resultado(null, "mais de uma conta com esses dados", achadas.map((a) => a.conta.id));
  }
  return resultado(null, "nenhum dado bate com as contas da Foccus");
}

export const CABECALHO_CADASTRO = "login;nome;email;telefone;cpf_cnpj";

/** Lê o CSV do cadastro do IRT. Mais de um valor no mesmo campo vem separado por "|".
 *  null = o arquivo não tem o cabeçalho esperado. */
export function lerCadastroIrt(texto: string): CadastroIrtLinha[] | null {
  const [cabecalho, ...linhas] = texto.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (cabecalho?.trim().toLowerCase() !== CABECALHO_CADASTRO) return null;
  const valores = (campo = "") => [...new Set(campo.split("|").map((v) => v.trim()).filter(Boolean))];
  const porLogin = new Map<string, CadastroIrtLinha>();
  for (const linha of linhas) {
    const [login, nome, email, telefone, documento] = linha.split(";");
    const chave = login?.trim().toUpperCase();
    if (!chave) continue;
    porLogin.set(chave, {
      login: chave,
      nomes: valores(nome),
      emails: valores(email).map(normalizarEmail),
      telefones: valores(telefone).map(digitos).filter((t) => t.length >= 10),
      documentos: valores(documento).map(digitos).filter((d) => d.length === 11 || d.length === 14),
    });
  }
  return [...porLogin.values()];
}
