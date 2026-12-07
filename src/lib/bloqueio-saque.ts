/** Pausa de saques pedidos pelo investidor, ligada pelo admin (Painel administrativo). Vale pro
 *  saque de capital, de rendimentos (inclusive incentivo de liderança) e pro saque de emergência
 *  self-service. NÃO vale pro saque assistido pelo admin nem pra liberação de emergência que o
 *  admin concede caso a caso — são decisões do próprio admin. Sem imports de servidor: o modelo de
 *  mensagem também é usado na tela do admin. */

export type BloqueioSaque = {
  capital: boolean;
  rendimento: boolean;
  mensagem: string;
};

export const TAMANHO_MAXIMO_MENSAGEM_BLOQUEIO = 4000;

export const MENSAGEM_BLOQUEIO_GENERICA =
  "Os saques estão temporariamente pausados pela administração. Em breve você receberá uma atualização.";

/** Ponto de partida pro admin — os valores entre colchetes precisam ser preenchidos antes de
 *  salvar (a ação recusa colchetes), pra nunca publicar número em branco ou desatualizado. */
export const MODELO_MENSAGEM_BLOQUEIO = `Bom dia! Gostaria de compartilhar uma atualização importante e positiva sobre nossas operações.

Devido a uma movimentação atípica no mercado de ouro (XAU), nossa equipe técnica optou estrategicamente por pausar os saques temporariamente. Essa medida preserva a margem de segurança da conta e protege os contratos que seguem em aberto, evitando encerramentos precipitados.

A boa notícia é que o mercado já começou a se normalizar e nossa estratégia está surtindo efeito: reduzimos nossa exposição flutuante de US$ [VALOR ANTERIOR] para US$ [VALOR ATUAL]. Vale reforçar que esse valor não representa prejuízo realizado, mas sim operações em andamento, cujo resultado final ainda depende do mercado.

Seguimos monitorando o cenário em tempo real e assim que atingirmos a margem ideal de segurança, os saques serão normalizados. Agradecemos pela confiança e parceria!`;

export function bloqueioDaConfiguracao(config: {
  bloquearSaqueCapital: boolean;
  bloquearSaqueRendimento: boolean;
  mensagemSaqueBloqueado: string;
}): BloqueioSaque {
  return {
    capital: config.bloquearSaqueCapital,
    rendimento: config.bloquearSaqueRendimento,
    mensagem: config.mensagemSaqueBloqueado.trim() || MENSAGEM_BLOQUEIO_GENERICA,
  };
}

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const SOBRE_SAQUE =
  /\b(saque\w*|sacar\w*|saco|saquei|sacou|sacando|retirar\w*|retirada\w*|retiro|resgat\w*|bloque\w*)\b|\b(receber|liberar|tirar|transferir) (o |meu |o meu )?(dinheiro|valor)\b|\bpix\b.*\b(nao caiu|atrasad\w*|nao chegou)\b|\b(nao caiu|nao chegou)\b.*\bpix\b/;
const CITA_RENDIMENTO = /\b(rendimento\w*|plr|lucro\w*|incentivo)\b/;
const CITA_CAPITAL = /\b(capital|aporte\w*|principal|investimento|investido)\b/;

/** A pergunta do investidor é sobre um saque que está pausado? Se ele citar só o tipo que NÃO está
 *  pausado (ex: "posso sacar meu rendimento?" com só o capital pausado), responde o assistente. */
export function perguntaSobreSaqueBloqueado(texto: string, bloqueio: BloqueioSaque): boolean {
  if (!bloqueio.capital && !bloqueio.rendimento) return false;
  const t = normalizar(texto);
  if (!SOBRE_SAQUE.test(t)) return false;
  const rendimento = CITA_RENDIMENTO.test(t);
  const capital = CITA_CAPITAL.test(t);
  if (rendimento && !capital) return bloqueio.rendimento;
  if (capital && !rendimento) return bloqueio.capital;
  return true;
}

/** Instrução extra pro assistente durante a pausa — cobre perguntas de continuação ("e quando
 *  volta?") que não citam saque. */
export function avisoBloqueioParaAssistente(bloqueio: BloqueioSaque): string {
  if (!bloqueio.capital && !bloqueio.rendimento) return "";
  const quais =
    bloqueio.capital && bloqueio.rendimento ? "de capital e de rendimentos" : bloqueio.capital ? "de capital" : "de rendimentos";
  return `\n\nATENÇÃO — os saques ${quais} estão temporariamente pausados pela administração. Isso vale acima de qualquer regra de saque descrita antes. Se a pergunta tiver relação com saque, prazo, liberação ou bloqueio, responda apenas com a mensagem oficial abaixo, sem alterar números e sem acrescentar prazos, promessas ou explicações suas:\n"""\n${bloqueio.mensagem}\n"""`;
}
