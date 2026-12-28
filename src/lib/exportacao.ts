import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

/** Dados da empresa que aparecem nos documentos exportados (mesmos do contrato). */
export const EMPRESA = { razaoSocial: "FOCCUS SERVIÇOS COMBINADOS LTDA", cnpj: "66.148.465/0001-00", cidade: "Jandira/SP" };

const FUSO = "America/Sao_Paulo";

export function dataBr(data: Date): string {
  return data.toLocaleDateString("pt-BR", { timeZone: FUSO });
}

export function anoBrasilia(data: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric" }).format(data));
}

/** Intervalo [1º de janeiro 00h, 1º de janeiro do ano seguinte) no horário de Brasília. */
export function limitesDoAno(ano: number): { inicio: Date; fim: Date } {
  return { inicio: new Date(`${ano}-01-01T00:00:00-03:00`), fim: new Date(`${ano + 1}-01-01T00:00:00-03:00`) };
}

export function numeroBr(valor: number): string {
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function dinheiro(valor: number, moeda = "BRL"): string {
  return moeda === "BRL" ? `R$ ${numeroBr(valor)}` : `${moeda} ${numeroBr(valor)}`;
}

/** Uma linha de CSV pro Excel em pt-BR (separador ";"). Texto que começa com =, +, - ou @ ganha um
 *  apóstrofo pra planilha não executar como fórmula; número entra com vírgula decimal. */
export function linhaCsv(campos: (string | number)[]): string {
  return campos
    .map((campo) => {
      if (typeof campo === "number") return campo.toFixed(2).replace(".", ",");
      const seguro = /^[=+\-@\t\r]/.test(campo) ? `'${campo}` : campo;
      return /[";\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
    })
    .join(";");
}

/** Resposta de download CSV em streaming (BOM pra o Excel reconhecer os acentos). */
export function respostaCsv(nomeArquivo: string, linhas: (string | number)[][]): Response {
  const codificador = new TextEncoder();
  const corpo = new ReadableStream<Uint8Array>({
    start(controle) {
      controle.enqueue(codificador.encode("﻿"));
      for (let i = 0; i < linhas.length; i += 500) {
        controle.enqueue(codificador.encode(linhas.slice(i, i + 500).map(linhaCsv).join("\r\n") + "\r\n"));
      }
      controle.close();
    },
  });
  return new Response(corpo, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeArquivo}"`,
      "Cache-Control": "no-store",
    },
  });
}

export function respostaPdf(nomeArquivo: string, bytes: Uint8Array): Response {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomeArquivo}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Nome seguro pra arquivo (sem acento nem caractere especial). */
export function nomeDeArquivo(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 60) || "investidor"
  );
}

const LARGURA = 595.28; // A4
const ALTURA = 841.89;
const MARGEM = 40;

/** A fonte padrão do PDF só conhece o conjunto WinAnsi: qualquer outro caractere (emoji, por
 *  exemplo) derrubaria a geração inteira, então vira "?". */
function paraWinAnsi(texto: string): string {
  return texto
    .normalize("NFC")
    .replace(/[  ]/g, " ")
    .replace(/[^\x20-\x7e¡-ÿ–—‘’“”•…€]/g, "?");
}

/** Escritor simples de PDF A4: títulos, parágrafos e tabelas com quebra automática de página. */
export class EscritorPdf {
  private pagina!: PDFPage;
  private y = 0;

  private constructor(
    private readonly doc: PDFDocument,
    private readonly normal: PDFFont,
    private readonly negrito: PDFFont
  ) {}

  static async criar(): Promise<EscritorPdf> {
    const doc = await PDFDocument.create();
    const escritor = new EscritorPdf(
      doc,
      await doc.embedFont(StandardFonts.Helvetica),
      await doc.embedFont(StandardFonts.HelveticaBold)
    );
    return escritor;
  }

  novaPagina() {
    this.pagina = this.doc.addPage([LARGURA, ALTURA]);
    this.y = ALTURA - MARGEM;
  }

  private garantirEspaco(altura: number): boolean {
    if (this.pagina && this.y - altura >= MARGEM) return false;
    this.novaPagina();
    return true;
  }

  private cortar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string {
    let t = paraWinAnsi(texto);
    if (fonte.widthOfTextAtSize(t, tamanho) <= largura) return t;
    while (t.length > 1 && fonte.widthOfTextAtSize(`${t}…`, tamanho) > largura) t = t.slice(0, -1);
    return `${t}…`;
  }

  private escrever(texto: string, x: number, fonte: PDFFont, tamanho: number, cor: RGB = rgb(0, 0, 0)) {
    this.pagina.drawText(texto, { x, y: this.y, size: tamanho, font: fonte, color: cor });
  }

  /** Parágrafo com quebra de linha por palavra. */
  texto(conteudo: string, opcoes: { tamanho?: number; negrito?: boolean; cinza?: boolean } = {}) {
    const tamanho = opcoes.tamanho ?? 9;
    const fonte = opcoes.negrito ? this.negrito : this.normal;
    const cor = opcoes.cinza ? rgb(0.35, 0.35, 0.35) : rgb(0, 0, 0);
    const linhas: string[] = [];
    let atual = "";
    for (const palavra of paraWinAnsi(conteudo).split(" ")) {
      const tentativa = atual ? `${atual} ${palavra}` : palavra;
      if (atual && fonte.widthOfTextAtSize(tentativa, tamanho) > LARGURA - MARGEM * 2) {
        linhas.push(atual);
        atual = palavra;
      } else atual = tentativa;
    }
    if (atual) linhas.push(atual);
    for (const linha of linhas) {
      this.garantirEspaco(tamanho + 4);
      this.y -= tamanho;
      this.escrever(linha, MARGEM, fonte, tamanho, cor);
      this.y -= 4;
    }
  }

  espaco(altura = 8) {
    this.y -= altura;
  }

  secao(titulo: string) {
    this.garantirEspaco(60);
    this.y -= 12;
    this.texto(titulo, { tamanho: 11, negrito: true });
    this.pagina.drawLine({
      start: { x: MARGEM, y: this.y },
      end: { x: LARGURA - MARGEM, y: this.y },
      thickness: 0.7,
      color: rgb(0.2, 0.2, 0.2),
    });
    this.y -= 4;
  }

  /** Par "rótulo ........ valor", com o valor alinhado à direita. */
  item(rotulo: string, valor: string, negrito = false) {
    this.garantirEspaco(14);
    this.y -= 9;
    const fonte = negrito ? this.negrito : this.normal;
    const v = paraWinAnsi(valor);
    this.escrever(this.cortar(rotulo, fonte, 9, 340), MARGEM, fonte, 9);
    this.escrever(v, LARGURA - MARGEM - fonte.widthOfTextAtSize(v, 9), fonte, 9);
    this.y -= 5;
  }

  tabela(colunas: { titulo: string; largura: number; direita?: boolean }[], linhas: string[][], emNegrito: number[] = []) {
    const desenhar = (celulas: string[], fonte: PDFFont) => {
      this.y -= 8;
      let x = MARGEM;
      colunas.forEach((coluna, i) => {
        const t = this.cortar(celulas[i] ?? "", fonte, 8, coluna.largura - 6);
        this.escrever(t, coluna.direita ? x + coluna.largura - 6 - fonte.widthOfTextAtSize(t, 8) : x, fonte, 8);
        x += coluna.largura;
      });
      this.y -= 5;
    };
    const cabecalho = () => desenhar(colunas.map((c) => c.titulo), this.negrito);
    this.garantirEspaco(30);
    cabecalho();
    linhas.forEach((linha, i) => {
      if (this.garantirEspaco(14)) cabecalho();
      desenhar(linha, emNegrito.includes(i) ? this.negrito : this.normal);
    });
  }

  async salvar(): Promise<Uint8Array> {
    const paginas = this.doc.getPages();
    paginas.forEach((pagina, i) => {
      const rodape = `Página ${i + 1} de ${paginas.length}`;
      pagina.drawText(rodape, {
        x: LARGURA - MARGEM - this.normal.widthOfTextAtSize(rodape, 7),
        y: 22,
        size: 7,
        font: this.normal,
        color: rgb(0.4, 0.4, 0.4),
      });
    });
    return this.doc.save();
  }
}
