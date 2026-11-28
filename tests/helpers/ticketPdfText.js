import { PDFDocument, StandardFontEmbedder, StandardFonts, decodePDFRawStream } from 'pdf-lib';

const WINDOWS_1252 = new TextDecoder('windows-1252');
const TOKEN_PATTERN =
  /\/(\S+)\s+([\d.]+) Tf\s*\d+ TL\s*1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]+)>\s*Tj/gu;

const FONT_WIDTHS = {
  regular: StandardFontEmbedder.for(StandardFonts.Helvetica),
  bold: StandardFontEmbedder.for(StandardFonts.HelveticaBold)
};

/** Decodifica los strings hexadecimales WinAnsi que escribe pdf-lib. */
export function decodeWinAnsi(hex) {
  return WINDOWS_1252.decode(Buffer.from(hex, 'hex'));
}

export function measurePdfText(text, size, weight = 'regular') {
  return FONT_WIDTHS[weight].widthOfTextAtSize(text, size);
}

/**
 * Carga un PDF generado sin alterar su metadata y devuelve páginas con los
 * tokens de texto (posición PDF, tamaño, fuente y contenido decodificado).
 */
export async function readGeneratedPdf(bytes) {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = [];

  for (let index = 0; index < document.getPageCount(); index += 1) {
    const page = document.getPage(index);
    const references = page.node.Contents();
    let operators = '';
    for (let refIndex = 0; refIndex < references.size(); refIndex += 1) {
      const stream = document.context.lookup(references.get(refIndex));
      if (stream) {
        operators += Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
      }
    }

    const tokens = Array.from(operators.matchAll(TOKEN_PATTERN), (match) => ({
      font: match[1],
      size: Number(match[2]),
      x: Number(match[3]),
      y: Number(match[4]),
      hex: match[5],
      text: decodeWinAnsi(match[5])
    }));

    pages.push({
      width: page.getWidth(),
      height: page.getHeight(),
      operators,
      tokens,
      text: tokens.map((token) => token.text),
      joinedText: tokens.map((token) => token.text).join('\n')
    });
  }

  return { document, pages, allText: pages.flatMap((page) => page.text).join('\n') };
}
