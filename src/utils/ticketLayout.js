import { StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import { HttpError, fieldError } from './httpError.js';
import { DEFAULT_TICKET_GEOMETRY } from './ticketGeometry.js';

/**
 * Maquetación pura del ticket de 58 mm (I3, diseño §6 y §7).
 * Mide con las mismas fuentes base que luego usa `renderPdf`, envuelve sin
 * perder caracteres, calcula altura real, separa columnas de importes y
 * y divide en páginas del mismo ancho. No escribe archivos ni accede a servicios.
 */

/** Fallo interno de maquetación: nunca se atribuye al cliente (I4 usará 500). */
export class TicketLayoutError extends HttpError {
  /**
   * Crea un fallo interno de maquetación con su mensaje y detalles opcionales.
   *
   * @param {string} message - Descripción del fallo.
   * @param {object[]} [details=[]] - Problemas por campo, vacíos por defecto.
   */
  constructor(message, details = []) {
    super(500, 'INTERNAL_ERROR', message, details);
    this.name = 'TicketLayoutError';
  }
}

const FONTS = Object.freeze({
  regular: StandardFontEmbedder.for(StandardFonts.Helvetica),
  bold: StandardFontEmbedder.for(StandardFonts.HelveticaBold)
});

const GRAPHEME_SEGMENTER =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('es', { granularity: 'grapheme' })
    : undefined;

const WIDTH_EPSILON = 0.01;

/**
 * Lanza un fallo interno de maquetación, opcionalmente asociado a un campo.
 *
 * @param {string} message - Descripción general del fallo.
 * @param {string|null} field - Campo responsable, si se conoce.
 * @param {string} [reason] - Motivo más específico para el detalle del campo.
 * @throws {TicketLayoutError} siempre que se invoca.
 */
function internalFail(message, field, reason) {
  const details = field ? [fieldError(field, reason ?? message)] : [];
  throw new TicketLayoutError(message, details);
}

/**
 * Divide un texto en grafemos para no partir combinaciones de caracteres.
 * Usa `Intl.Segmenter` cuando está disponible y puntos de código como respaldo.
 *
 * @param {string} text - Texto a dividir.
 * @returns {string[]} Grafemos del texto.
 */
function graphemes(text) {
  if (!GRAPHEME_SEGMENTER) {
    return Array.from(text);
  }
  return Array.from(GRAPHEME_SEGMENTER.segment(text), (part) => part.segment);
}

/**
 * Selecciona la fuente base correspondiente al peso solicitado.
 *
 * @param {string} weight - `'bold'` para negrita; cualquier otro valor usa la regular.
 * @returns {object} Embedder de la fuente seleccionada.
 */
function fontFor(weight) {
  return FONTS[weight === 'bold' ? 'bold' : 'regular'];
}

/**
 * Mide el ancho de un texto con la fuente y el tamaño indicados.
 *
 * @param {string} text - Texto a medir.
 * @param {number} size - Tamaño de letra en puntos.
 * @param {string} weight - Peso de la fuente.
 * @returns {number} Ancho del texto en puntos.
 */
function textWidth(text, size, weight) {
  return fontFor(weight).widthOfTextAtSize(text, size);
}

/**
 * Rechaza explícitamente cualquier glifo no cubierto por WinAnsi.
 * Prueba las dos fuentes base para no producir un PDF con caracteres perdidos.
 *
 * @param {string} text - Texto a comprobar.
 * @param {string} field - Campo de origen, usado en el error.
 */
function assertEncodable(text, field) {
  try {
    FONTS.regular.encodeText(text);
    FONTS.bold.encodeText(text);
  } catch {
    internalFail(
      'El contenido del ticket contiene un carácter no representable',
      field,
      'Carácter no cubierto por la fuente térmica WinAnsi'
    );
  }
}

/**
 * Envuelve por ancho real de fuente, primero por palabras y, si una palabra
 * excede el área útil, por grafemas. Conserva los caracteres: al unir las
 * líneas se obtiene el texto original.
 *
 * @param {string} text - Texto a envolver.
 * @param {number} maxWidth - Ancho útil disponible en puntos.
 * @param {number} size - Tamaño de letra en puntos.
 * @param {string} [weight='regular'] - Peso de la fuente.
 * @returns {string[]} Líneas resultantes, sin perder caracteres.
 */
export function wrapTextByWidth(text, maxWidth, size, weight = 'regular') {
  assertEncodable(text, 'texto');
  if (text.length === 0) {
    return [''];
  }

  const tokens = text.match(/\S+|\s+/gu) ?? [];
  const lines = [];
  let current = '';

  /**
   * Indica si un fragmento cabe en el ancho útil con una tolerancia mínima.
   *
   * @param {string} candidate - Fragmento a medir.
   * @returns {boolean} `true` si no desborda el margen.
   */
  const fits = (candidate) => textWidth(candidate, size, weight) <= maxWidth + WIDTH_EPSILON;
  /**
   * Cierra la línea acumulada y la agrega al resultado si tiene contenido.
   */
  const flush = () => {
    if (current.length > 0) {
      lines.push(current);
      current = '';
    }
  };

  for (const token of tokens) {
    if (fits(current + token)) {
      current += token;
      continue;
    }
    if (fits(token)) {
      flush();
      current = token;
      continue;
    }

    flush();
    let chunk = '';
    for (const grapheme of graphemes(token)) {
      if (chunk.length > 0 && !fits(chunk + grapheme)) {
        lines.push(chunk);
        chunk = '';
      }
      chunk += grapheme;
    }
    current = chunk;
  }

  if (current.length > 0 || lines.length === 0) {
    lines.push(current);
  }

  for (const line of lines) {
    if (!fits(line)) {
      internalFail(
        'Una línea excede el ancho útil del ticket',
        'texto',
        'No fue posible envolver el texto sin desbordar el margen'
      );
    }
  }
  return lines;
}

/**
 * Crea una línea base con valores por defecto y aplica encima los cambios recibidos.
 *
 * @param {object} source - Línea original del contenido.
 * @param {object} overrides - Campos que reemplazan los valores por defecto.
 * @returns {object} Línea lista para medir y posicionar.
 */
function baseLine(source, overrides) {
  return {
    id: source.id,
    kind: source.kind,
    type: 'text',
    align: 'left',
    weight: 'regular',
    size: 7,
    lineHeight: 9,
    x: 0,
    baseline: 0,
    top: 0,
    ...overrides
  };
}

/**
 * Parte un texto en líneas maquetadas al ancho útil de la geometría.
 * Cada línea conserva el identificador de origen, alineación y estilo.
 *
 * @param {object} source - Línea original del contenido.
 * @param {string} text - Texto a envolver.
 * @param {{geometry: object, field: string}} context - Geometría y campo de origen.
 * @param {object} [options={}] - Tamaño, interlineado, peso y alineación.
 * @returns {object[]} Líneas de texto generadas.
 */
function textLines(source, text, context, options = {}) {
  const { geometry, field } = context;
  const size = options.size ?? geometry.bodyFontSize;
  const lineHeight = options.lineHeight ?? geometry.bodyLineHeight;
  const weight = options.weight ?? 'regular';
  const align = options.align ?? 'left';
  const wrapped = wrapTextByWidth(text, geometry.contentWidthPt, size, weight);

  return wrapped.map((part, index) =>
    baseLine(source, {
      id: `${source.id}:${index}`,
      text: part,
      align,
      weight,
      size,
      lineHeight,
      field
    })
  );
}

/**
 * Línea con descripción a la izquierda e importe a la derecha. Si la
 * descripción se envuelve, el importe queda en la última línea.
 *
 * @param {object} source - Línea original del contenido.
 * @param {string} left - Descripción a envolver a la izquierda.
 * @param {string} right - Importe o texto a alinear a la derecha.
 * @param {{geometry: object, field: string}} context - Geometría y campo de origen.
 * @param {object} [options={}] - Tamaño, interlineado, peso y campo de error.
 * @returns {object[]} Líneas con ambas columnas cuando corresponde.
 */
function splitLines(source, left, right, context, options = {}) {
  const { geometry, field } = context;
  const size = options.size ?? geometry.bodyFontSize;
  const lineHeight = options.lineHeight ?? geometry.bodyLineHeight;
  const weight = options.weight ?? 'regular';
  const rightWidth = textWidth(right, size, 'bold');

  assertEncodable(left, field);
  assertEncodable(right, field);
  const leftParts = wrapTextByWidth(left, geometry.contentWidthPt - rightWidth - size, size, weight);

  return leftParts.map((part, index) => {
    const isLast = index === leftParts.length - 1;
    return baseLine(source, {
      id: `${source.id}:${index}`,
      text: part,
      rightText: isLast ? right : '',
      rightWidth: isLast ? rightWidth : 0,
      align: 'split',
      weight,
      size,
      lineHeight,
      field
    });
  });
}

/**
 * Convierte un separador del contenido en una línea de regla con grosor configurado.
 *
 * @param {object} source - Separador original.
 * @param {{geometry: object}} context - Geometría con grosor y altura de la regla.
 * @returns {object} Línea de tipo `rule`.
 */
function ruleLine(source, context) {
  const { geometry } = context;
  return baseLine(source, {
    id: source.id,
    type: 'rule',
    thickness: geometry.ruleThicknessPt,
    lineHeight: geometry.ruleLineHeightPt
  });
}

/**
 * Separa una línea con forma "Etiqueta: importe" en texto izquierdo y derecho.
 * Si no hay separador, devuelve todo como texto izquierdo.
 *
 * @param {string} text - Texto de la línea.
 * @returns {{left: string, right: string}} Par de textos separados.
 */
function labelAndAmount(text) {
  const index = text.lastIndexOf(': ');
  if (index === -1) {
    return { left: text, right: '' };
  }
  return { left: `${text.slice(0, index)}:`, right: text.slice(index + 2) };
}

/**
 * Convierte las líneas del cuerpo en líneas maquetadas según su `kind`.
 * Centra encabezados, envuelve descripciones y alinea importes a la derecha.
 *
 * @param {object} content - Contenido construido por `buildTicketContent`.
 * @param {object} context - Geometría y campo de origen.
 * @returns {object[]} Líneas del cuerpo ya medidas.
 */
function buildBodyLines(content, context) {
  const { geometry } = context;
  const lines = [];
  const footerCount = content.sections.footer.length;
  const body = content.lines.slice(0, content.lines.length - footerCount);

  body.forEach((source, index) => {
    const field = `lines[${index}]`;
    const sourceWithId = { ...source, id: `body-${index}` };

    switch (source.kind) {
      case 'commerceName':
      case 'commerceAddress':
      case 'commercePhone':
      case 'saleDate':
        lines.push(
          ...textLines(sourceWithId, source.text, context, {
            align: 'center',
            size: geometry.bodyFontSize
          })
        );
        break;
      case 'saleNumber':
        lines.push(
          ...textLines(sourceWithId, source.text, context, {
            align: 'center'
          })
        );
        break;
      case 'cancelled':
        lines.push(
          ...textLines(sourceWithId, source.text, context, {
            align: 'center',
            weight: 'bold',
            size: geometry.bodyFontSize + 1
          })
        );
        break;
      case 'cancellationReason':
      case 'cancellationDate':
        lines.push(...textLines(sourceWithId, source.text, context, { field }));
        break;
      case 'itemName':
        lines.push(...textLines(sourceWithId, source.text, context, { field }));
        break;
      case 'itemDetail': {
        const left = `${source.quantity} x ${source.unitPriceText}`;
        lines.push(...splitLines(sourceWithId, left, source.subtotalText, context, { field }));
        break;
      }
      case 'subtotal':
      case 'discount':
      case 'total': {
        const { left, right } = labelAndAmount(source.text);
        lines.push(
          ...splitLines(sourceWithId, left, right, context, {
            field,
            weight: source.kind === 'total' || source.kind === 'discount' ? 'bold' : 'regular'
          })
        );
        break;
      }
      case 'payment':
        lines.push(...textLines(sourceWithId, source.text, context, { field }));
        break;
      case 'separator':
        lines.push(ruleLine(sourceWithId, context));
        break;
      default:
        internalFail('Tipo de línea de ticket desconocido', field, `kind=${source.kind}`);
    }
  });

  return lines;
}

/**
 * Maqueta el pie del ticket con fuente menor y texto centrado.
 * Los separadores se convierten en reglas, igual que en el cuerpo.
 *
 * @param {object} content - Contenido con `sections.footer`.
 * @param {object} context - Geometría y campo de origen.
 * @returns {object[]} Líneas del pie.
 */
function buildFooterLines(content, context) {
  const { geometry } = context;
  const lines = [];

  content.sections.footer.forEach((source, index) => {
    const field = `footer[${index}]`;
    const sourceWithId = { ...source, id: `footer-${index}` };
    if (source.kind === 'separator') {
      lines.push(ruleLine(sourceWithId, context));
      return;
    }
    lines.push(
      ...textLines(sourceWithId, source.text, context, {
        align: 'center',
        size: geometry.footerFontSize,
        lineHeight: geometry.footerLineHeight,
        field
      })
    );
  });

  return lines;
}

/**
 * Arma el encabezado de las páginas de continuación con el número de venta.
 * Incluye una regla encima del texto para separarlo del cuerpo.
 *
 * @param {object} content - Contenido con `sale.saleNumber`.
 * @param {object} context - Geometría y campo de origen.
 * @returns {object[]} Regla y texto del encabezado de continuación.
 */
function buildContinuationLines(content, context) {
  const { geometry } = context;
  const text = `Continuación - ${content.sale.saleNumber}`;
  const rule = ruleLine({ kind: 'separator', id: 'continuation-rule' }, context);
  const header = textLines(
    { kind: 'continuation', id: 'continuation' },
    text,
    context,
    { align: 'center', field: 'continuation' }
  );
  return [rule, ...header];
}

/**
 * Suma la altura de las líneas para conocer el espacio que ocupan.
 *
 * @param {object[]} lines - Líneas con `lineHeight`.
 * @returns {number} Altura total en puntos.
 */
function sumHeights(lines) {
  return lines.reduce((total, line) => total + line.lineHeight, 0);
}

/**
 * Asigna a cada línea su posición vertical y horizontal dentro de la página.
 * Actualiza las líneas recibidas y devuelve la altura final con los paddings.
 *
 * @param {object[]} lines - Líneas a posicionar.
 * @param {number} pageHeight - Altura provisional de la página.
 * @param {object} geometry - Márgenes, paddings y ancho del papel.
 * @returns {number} Altura final ocupada en puntos.
 */
function positionLines(lines, pageHeight, geometry) {
  let cursor = geometry.paddingTopPt;
  for (const line of lines) {
    line.top = cursor;
    if (line.type === 'text') {
      line.baseline = cursor + line.size;
      line.x = geometry.marginPt;
      line.rightX = pageWidthSafe(line, geometry);
    } else {
      line.x = geometry.marginPt;
      line.rightX = geometry.paperWidthPt - geometry.marginPt;
    }
    cursor += line.lineHeight;
  }
  return cursor + geometry.paddingBottomPt;
}

/**
 * Calcula la coordenada X derecha disponible para una línea de texto.
 * Para líneas que no son texto devuelve el margen izquierdo.
 *
 * @param {object} line - Línea con `type`.
 * @param {object} geometry - Geometría de la página.
 * @returns {number} Coordenada X del borde derecho.
 */
function pageWidthSafe(line, geometry) {
  return line.type === 'text' ? geometry.paperWidthPt - geometry.marginPt : geometry.marginPt;
}

/**
 * Reparte el cuerpo en páginas y coloca el pie y la continuación donde corresponden.
 * El pie solo se incluye en la última página; la continuación aparece desde la segunda.
 *
 * @param {object[]} bodyLines - Líneas maquetadas del cuerpo.
 * @param {object[]} footerLines - Líneas del pie.
 * @param {object[]} continuationLines - Encabezado de las páginas siguientes.
 * @param {object} geometry - Geometría con altura máxima y paddings.
 * @returns {object[]} Páginas inmutables con sus líneas y altura real.
 */
function paginate(bodyLines, footerLines, continuationLines, geometry) {
  const usable = geometry.maxPageHeightPt - geometry.paddingTopPt - geometry.paddingBottomPt;
  const footerHeight = sumHeights(footerLines);
  const continuationHeight = sumHeights(continuationLines);

  if (usable <= 0) {
    internalFail(
      'La altura de seguridad no permite maquetar el ticket',
      'maxPageHeightMm',
      'El área útil no es positiva'
    );
  }

  // IMPORTANTE: se reserva una línea del cuerpo para la página final.
  // IMPORTANTE: el pie solo va al final; llenar la página hasta el borde lo desplazaría.
  // El pie solo existe en la última página y la continuación solo desde la
  // segunda. Reservar ambos en cada página desperdicia capacidad y multiplica
  // páginas; por eso la capacidad se calcula según la posición real.
  /**
   * Calcula cuánto cuerpo cabe según la posición de la página.
   *
   * @param {number} pageIndex - Índice de la página; cero es la primera.
   * @param {boolean} includesFooter - Indica si la página lleva el pie final.
   * @returns {number} Altura disponible para el cuerpo en puntos.
   */
  const capacityFor = (pageIndex, includesFooter) =>
    usable - (pageIndex === 0 ? 0 : continuationHeight) - (includesFooter ? footerHeight : 0);

  const chunks = [];
  let index = 0;

  while (index < bodyLines.length) {
    const pageIndex = chunks.length;
    const finalCapacity = capacityFor(pageIndex, true);
    const remainingHeight = sumHeights(bodyLines.slice(index));

    if (finalCapacity <= 0) {
      internalFail(
        'La altura de seguridad no permite maquetar el ticket',
        'maxPageHeightMm',
        'El pie y la continuación no caben en la página final'
      );
    }

    if (remainingHeight <= finalCapacity) {
      chunks.push(bodyLines.slice(index));
      index = bodyLines.length;
      break;
    }

    const capacity = capacityFor(pageIndex, false);
    if (capacity <= 0) {
      internalFail(
        'La altura de seguridad no permite maquetar el ticket',
        'maxPageHeightMm',
        'La continuación no cabe en la página'
      );
    }

    const start = index;
    let height = 0;
    // Se reserva al menos una línea para la página final, que lleva el pie.
    while (index < bodyLines.length - 1 && height + bodyLines[index].lineHeight <= capacity) {
      height += bodyLines[index].lineHeight;
      index += 1;
    }
    if (index === start) {
      internalFail(
        'Una línea no cabe en el ancho y altura disponibles',
        'maxPageHeightMm',
        'No fue posible paginar sin perder contenido'
      );
    }
    chunks.push(bodyLines.slice(start, index));
  }

  if (chunks.length === 0) {
    chunks.push([]);
  }

  const pages = chunks.map((chunk, pageIndex) => {
    const isContinuation = pageIndex > 0;
    const header = isContinuation ? continuationLines.map((line) => ({ ...line })) : [];
    const footer = pageIndex === chunks.length - 1 ? footerLines.map((line) => ({ ...line })) : [];
    const pageLines = [...header, ...chunk, ...footer];
    const provisionalHeight = geometry.paddingTopPt + sumHeights(pageLines) + geometry.paddingBottomPt;
    const heightPt = positionLines(pageLines, provisionalHeight, geometry);

    if (heightPt > geometry.maxPageHeightPt + 1e-6) {
      internalFail(
        'Una página supera la altura de seguridad del ticket',
        'maxPageHeightMm',
        'La paginación calculó una página demasiado alta'
      );
    }

    return Object.freeze({
      index: pageIndex,
      widthPt: geometry.paperWidthPt,
      heightPt,
      isContinuation,
      lines: Object.freeze(pageLines.map((line) => Object.freeze({ ...line })))
    });
  });

  return Object.freeze(pages);
}

/**
 * Maqueta el contenido del ticket en páginas inmutables listas para imprimir.
 * Mide cada línea con las fuentes base y valida que todo quepa en la geometría.
 *
 * @param {object} content resultado de `buildTicketContent`.
 * @param {object} [geometry] resultado de `createTicketGeometry`.
 * @returns {object} layout inmutable con páginas, posiciones y altura real.
 */
export function buildTicketLayout(content, geometry = DEFAULT_TICKET_GEOMETRY) {
  if (!content || typeof content !== 'object' || !Array.isArray(content.lines)) {
    internalFail('El contenido del ticket no es válido', 'content');
  }
  if (!content.sections || !Array.isArray(content.sections.footer) || !content.sale) {
    internalFail('El contenido del ticket no es válido', 'content');
  }
  if (!geometry || typeof geometry.contentWidthPt !== 'number') {
    internalFail('La geometría del ticket no es válida', 'geometry');
  }

  const context = { geometry, field: 'content' };
  const bodyLines = buildBodyLines(content, context);
  const footerLines = buildFooterLines(content, context);
  const continuationLines = buildContinuationLines(content, context);
  const pages = paginate(bodyLines, footerLines, continuationLines, geometry);

  return Object.freeze({
    schemaVersion: 1,
    saleNumber: content.sale.saleNumber,
    timeZone: content.sale.timeZone,
    geometry,
    pageCount: pages.length,
    bodyLineCount: bodyLines.length,
    footerLineCount: footerLines.length,
    pages
  });
}
