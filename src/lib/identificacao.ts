export type UsuarioIdentificavel = {
  name: string | null;
  email: string;
  pessoaFisica: { nomeCompleto: string; cpf: string } | null;
  pessoaJuridica: { razaoSocial: string; cnpj: string } | null;
};

export const selectIdentificacao = {
  name: true,
  email: true,
  pessoaFisica: { select: { nomeCompleto: true, cpf: true } },
  pessoaJuridica: { select: { razaoSocial: true, cnpj: true } },
} as const;

export function identificar(u: UsuarioIdentificavel): { nome: string; documento: string; email: string } {
  const cpf = u.pessoaFisica?.cpf?.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  const cnpj = u.pessoaJuridica?.cnpj?.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  return {
    nome: u.pessoaFisica?.nomeCompleto ?? u.pessoaJuridica?.razaoSocial ?? u.name ?? u.email,
    documento: cpf ?? cnpj ?? "",
    email: u.email,
  };
}
