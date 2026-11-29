import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { TicketLayoutError } from './ticketLayout.js';

/**
 * Adaptador PDF en memoria (I3, diseño §6 y §9). No escribe en disco, no
 * consulta MongoDB, no hace HTTP ni USB y no modifica ventas ni inventario.
 * Devuelve una `Uint8Array`; la persistencia y las cabeceras HTTP son de I4.
 */

/** Metadata estable y mínima: sin reloj, entorno, rutas ni datos de usuario. */
export const DEFAULT_TICKET_METADATA_POLICY = Object.freeze({
  titlePrefix: 'Ticket',
  subject: 'Comprobante no fiscal',
  author: '',
  creator: 'MiniMarket API',
  producer: 'MiniMarket API',
  keywords: Object.freeze([])
});

const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);

/**
 * Fusiona la política recibida con la predeterminada y valida que sea un objeto.
 *
 * @param {object|undefined} policy - Política de metadata opcional.
 * @returns {object} Política completa lista para aplicar al documento.
 * @throws {TicketLayoutError} si se entrega una política que no es un objeto.
 */
function resolvePolicy(policy) {
  if (policy !== undefined && (!policy || typeof policy !== 'object' || Array.isArray(policy))) {
    throw new TicketLayoutError('La política de metadata no es válida', [
      { field: 'metadataPolicy', message: 'Debe ser un objeto' }
    ]);
  }
  return { ...DEFAULT_TICKET_METADATA_POLICY, ...(policy ?? {}) };
}

/**
 * Comprueba que el layout tenga páginas con dimensiones y líneas utilizables.
 *
 * @param {object} layout - Layout producido por `buildTicketLayout`.
 * @throws {TicketLayoutError} si faltan páginas, número de venta o datos de página.
 */
function assertPageGeometry(layout) {
  if (!layout || !Array.isArray(layout.pages) || typeof layout.saleNumber !== 'string') {
    throw new TicketLayoutError('El layout del ticket no es válido', [
      { field: 'layout', message: 'Faltan páginas o número de venta' }
    ]);
  }
  for (const page of layout.pages) {
    if (!Number.isFinite(page.widthPt) || !Number.isFinite(page.heightPt) || !Array.isArray(page.lines)) {
      throw new TicketLayoutError('El layout del ticket no es válido', [
        { field: 'layout.pages', message: 'Dimensiones o líneas inválidas' }
      ]);
    }
  }
}

/**
 * Calcula la X inicial de un texto, centrándolo respecto del ancho de página.
 * Si la línea no está centrada, conserva la X que ya trae.
 *
 * @param {object} line - Línea con `align` y `x`.
 * @param {number} width - Ancho del texto a dibujar.
 * @param {number} pageWidth - Ancho de la página.
 * @returns {number} Coordenada X de inicio.
 */
function horizontalX(line, width, pageWidth) {
  if (line.align === 'center') {
    return (pageWidth - width) / 2;
  }
  return line.x;
}

/**
 * Dibuja en la página una regla o el texto de una línea del layout.
 * Convierte la posición medida desde arriba a la coordenada PDF desde abajo.
 *
 * @param {object} page - Página de pdf-lib sobre la que dibujar.
 * @param {object} line - Línea del layout con posición y contenido.
 * @param {number} pageHeight - Altura de la página.
 * @param {number} pageWidth - Ancho de la página.
 * @param {{regular: object, bold: object}} fonts - Fuentes incrustadas en el documento.
 * @throws {TicketLayoutError} si la línea no tiene texto o no se puede codificar.
 */
function drawLine(page, line, pageHeight, pageWidth, fonts) {
  if (line.type === 'rule') {
    const centerFromTop = line.top + line.lineHeight / 2;
    page.drawRectangle({
      x: line.x,
      y: pageHeight - centerFromTop - line.thickness / 2,
      width: Math.max(0, line.rightX - line.x),
      height: line.thickness,
      color: BLACK,
      borderColor: BLACK,
      borderWidth: 0
    });
    return;
  }

  const font = line.weight === 'bold' ? fonts.bold : fonts.regular;
  const baselineY = pageHeight - line.baseline;
  if (typeof line.text !== 'string') {
    throw new TicketLayoutError('Línea de texto sin contenido', [
      { field: line.id, message: 'Texto ausente' }
    ]);
  }
  const text = line.text;

  let encodeError;
  try {
    font.encodeText(text);
    if (line.rightText) {
      font.encodeText(line.rightText);
    }
  } catch {
    encodeError = true;
  }
  if (encodeError) {
    throw new TicketLayoutError('El contenido del ticket contiene un carácter no representable', [
      { field: line.id, message: 'Carácter no cubierto por la fuente térmica WinAnsi' }
    ]);
  }

  const width = font.widthOfTextAtSize(text, line.size);
  page.drawText(text, {
    x: horizontalX(line, width, pageWidth),
    y: baselineY,
    size: line.size,
    font,
    color: BLACK
  });

  if (line.rightText) {
    const rightWidth = font.widthOfTextAtSize(line.rightText, line.size);
    page.drawText(line.rightText, {
      x: line.rightX - rightWidth,
      y: baselineY,
      size: line.size,
      font,
      color: BLACK
    });
  }
}

/**
 * Genera el PDF en memoria a partir del layout, sin disco, red ni USB.
 * Aplica la metadata, incrusta las fuentes y dibuja cada página con sus líneas.
 *
 * @param {object} layout resultado de `buildTicketLayout`.
 * @param {object} [metadataPolicy] política de metadata; se fusiona con la default.
 * @returns {Promise<Uint8Array>} PDF válido en memoria.
 */
export async function renderPdf(layout, metadataPolicy = DEFAULT_TICKET_METADATA_POLICY) {
  assertPageGeometry(layout);
  const policy = resolvePolicy(metadataPolicy);

  const document = await PDFDocument.create();
  document.setTitle(`${policy.titlePrefix} ${layout.saleNumber}`);
  document.setSubject(policy.subject);
  document.setAuthor(policy.author);
  document.setCreator(policy.creator);
  document.setProducer(policy.producer);
  document.setKeywords(Array.isArray(policy.keywords) ? [...policy.keywords] : []);
  // IMPORTANTE: `PDFDocument.create()` precarga CreationDate/ModDate con el reloj actual.
  // IMPORTANTE: se borran del diccionario Info para dejar metadata estable y sin reloj.
  const info = document.context.lookup(document.context.trailerInfo.Info);
  if (info) {
    info.delete(PDFName.of('CreationDate'));
    info.delete(PDFName.of('ModDate'));
  }

  const fonts = {
    regular: await document.embedFont(StandardFonts.Helvetica),
    bold: await document.embedFont(StandardFonts.HelveticaBold)
  };

  for (const pageSpec of layout.pages) {
    const page = document.addPage([pageSpec.widthPt, pageSpec.heightPt]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageSpec.widthPt,
      height: pageSpec.heightPt,
      color: WHITE,
      borderWidth: 0
    });
    for (const line of pageSpec.lines) {
      drawLine(page, line, pageSpec.heightPt, pageSpec.widthPt, fonts);
    }
  }

  // Sin object streams: el contenido queda legible para la extracción de
  // pruebas sin dependencias adicionales. No se escribe en ningún dispositivo.
  return document.save({ useObjectStreams: false });
}
