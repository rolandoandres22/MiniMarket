import { fieldError, validationError } from './httpError.js';
import { SALES_DISCOUNT_TYPES } from './salesMoney.js';
import { MAX_SALE_ITEMS } from '../validators/sale.validator.js';
import { checkTicketMoneyIntegrity, TicketDataIntegrityError } from './ticketIntegrity.js';
import {
  CANCELLED_LABEL,
  DEFAULT_TICKET_LINE_CHARS,
  TICKET_LEGEND,
  TICKET_TIME_ZONE,
  formatArsMoney,
  formatTicketDate,
  formatTicketPercentage,
  parseTicketDate,
  splitTicketTextIntoLines,
  validateTicketText
} from './ticketText.js';

/**
 * Contenido comercial puro del ticket (I2, corregido en I3). Recibe la
 * proyección pública de `GET /api/sales/:id`; no consulta repositorios, no usa
 * Mongoose/Express/PDF y no modifica el objeto recibido.
 *
 * Los errores de forma (campos ausentes, tipos, enums, texto inválido) siguen
 * siendo `400 VALIDATION_ERROR`. Las inconsistencias matemáticas de importes
 * ya persistidos se separan con `TicketDataIntegrityError` (500) para que I4
 * no las atribuya al cliente.
 */

const SALE_STATUSES = Object.freeze(['confirmed', 'cancelled']);
const PAYMENT_LABELS = Object.freeze({
  cash: 'Efectivo',
  debit: 'Débito',
  credit: 'Crédito',
  transfer: 'Transferencia'
});

/**
 * Comprueba que el valor sea un objeto y registra un error cuando no lo es.
 * Devuelve `undefined` para que el llamador deje de leer ese campo.
 *
 * @param {*} value - Valor a comprobar.
 * @param {string} field - Ruta del campo usada en el error.
 * @param {object[]} details - Lista donde se acumulan los errores de validación.
 * @returns {object|undefined} El objeto validado o `undefined`.
 */
function requireObject(value, field, details) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    details.push(fieldError(field, 'Debe ser un objeto'));
    return undefined;
  }
  return value;
}

/**
 * Reutiliza el validador de texto del ticket con las opciones recibidas.
 *
 * @param {*} value - Texto a validar.
 * @param {string} field - Ruta del campo.
 * @param {object[]} details - Lista de errores de validación.
 * @param {{ allowEmpty?: boolean }} options - Opciones, por ejemplo permitir vacío.
 * @returns {string|undefined} El texto válido o `undefined`.
 */
function requireText(value, field, details, options) {
  return validateTicketText(value, field, details, options);
}

/**
 * Acepta solo números finitos y anota el error correspondiente si no lo son.
 *
 * @param {*} value - Valor a comprobar.
 * @param {string} field - Ruta del campo.
 * @param {object[]} details - Lista de errores de validación.
 * @returns {number|undefined} El número válido o `undefined`.
 */
function requireFiniteNumber(value, field, details) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    details.push(fieldError(field, 'Debe ser un número finito'));
    return undefined;
  }
  return value;
}

/**
 * Interpreta una fecha persistida mediante el parser común del ticket.
 *
 * @param {*} value - Fecha a interpretar.
 * @param {string} field - Ruta del campo.
 * @param {object[]} details - Lista de errores de validación.
 * @returns {Date|undefined} Fecha interpretada o `undefined`.
 */
function requireDate(value, field, details) {
  return parseTicketDate(value, field, details);
}

/**
 * Arma una línea declarativa del ticket con tipo, texto y datos adicionales.
 *
 * @param {string} kind - Tipo de línea, usado por la maquetación.
 * @param {string} text - Texto ya compuesto de la línea.
 * @param {object} [extra={}] - Campos extra, como `lines` o importes.
 * @returns {object} Descripción de la línea.
 */
function line(kind, text, extra = {}) {
  return { kind, text, ...extra };
}

/**
 * Lee el descuento persistido y conserva solo tipo, valor y monto en centavos.
 *
 * @param {*} source - Bloque `discount` de la venta.
 * @param {object[]} details - Lista de errores de validación.
 * @returns {{type: string, value: number, amountCents: number}|undefined} Descuento leído o `undefined`.
 */
function readDiscount(source, details) {
  const discount = requireObject(source, 'discount', details);
  if (!discount) {
    return undefined;
  }
  if (!SALES_DISCOUNT_TYPES.includes(discount.type)) {
    details.push(fieldError('discount.type', 'Tipo de descuento no válido'));
    return undefined;
  }

  const value = requireFiniteNumber(discount.value, 'discount.value', details);
  const amountCents = requireFiniteNumber(discount.amountCents, 'discount.amountCents', details);
  if (value === undefined || amountCents === undefined) {
    return undefined;
  }
  return { type: discount.type, value, amountCents };
}

/**
 * Prepara la etiqueta legible del descuento según sea fijo o porcentual.
 * Formatea valor y monto sin alterar los importes históricos.
 *
 * @param {{type: string, value: number, amountCents: number}} discount - Descuento validado.
 * @param {object[]} details - Lista de errores de formato.
 * @returns {object} Descuento con textos y etiqueta listos para mostrar.
 */
function describeDiscount(discount, details) {
  let valueText;
  let label;

  if (discount.type === 'fixed') {
    valueText = formatArsMoney(discount.value, 'discount.value', details);
    label = 'Descuento fijo';
  } else {
    valueText = formatTicketPercentage(discount.value, 'discount.value', details);
    label = `Descuento ${valueText}`;
  }

  return {
    type: discount.type,
    value: discount.value,
    valueText,
    amountCents: discount.amountCents,
    amountText: formatArsMoney(discount.amountCents, 'discount.amountCents', details),
    label
  };
}

/**
 * Convierte la proyección pública de una venta en contenido determinista del ticket.
 * Valida la forma, comprueba la coherencia de los importes históricos y arma
 * las secciones y líneas que después consumirá la maquetación.
 *
 * @param {object} saleProjection proyección pública de Sale.
 * @param {{ lineChars?: number }} [options] presupuesto lógico de envolvente.
 * @returns {object} contenido comercial determinista y sin efectos secundarios.
 * @throws {HttpError} con 400 si faltan campos, hay tipos/enums inválidos o texto no admitido.
 * @throws {TicketDataIntegrityError} si los importes persistidos son incoherentes.
 */
export function buildTicketContent(saleProjection, { lineChars = DEFAULT_TICKET_LINE_CHARS } = {}) {
  const details = [];
  const sale = requireObject(saleProjection, 'saleProjection', details);
  if (!sale) {
    throw validationError(details);
  }

  const saleNumber = requireText(sale.saleNumber, 'saleNumber', details);
  const createdAt = requireDate(sale.createdAt, 'createdAt', details);
  const status = SALE_STATUSES.includes(sale.status) ? sale.status : undefined;
  if (!status) {
    details.push(fieldError('status', 'Estado de venta no válido'));
  }

  if (!Object.prototype.hasOwnProperty.call(PAYMENT_LABELS, sale.paymentMethod)) {
    details.push(fieldError('paymentMethod', 'Medio de pago no válido'));
  }
  const paymentMethodLabel = PAYMENT_LABELS[sale.paymentMethod];

  const business = requireObject(sale.businessSnapshot, 'businessSnapshot', details);
  let commerce;
  if (business) {
    const name = requireText(business.name, 'businessSnapshot.name', details);
    const address = requireText(business.address, 'businessSnapshot.address', details);
    const phone = requireText(business.phone, 'businessSnapshot.phone', details);
    const hasFooter = business.footer !== undefined && business.footer !== null;
    const footer = hasFooter
      ? requireText(business.footer, 'businessSnapshot.footer', details, { allowEmpty: true })
      : undefined;
    commerce = { name, address, phone };
    if (footer !== undefined) {
      commerce.footer = footer;
    }
  }

  const rawItems = sale.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    details.push(fieldError('items', 'La venta debe tener al menos un renglón'));
  }
  const readItems = [];

  for (let index = 0; index < (Array.isArray(rawItems) ? rawItems.length : 0); index += 1) {
    const rawItem = rawItems[index];
    const prefix = `items[${index}]`;
    const itemSource = requireObject(rawItem, prefix, details);
    if (!itemSource) {
      continue;
    }

    const name = requireText(itemSource.name, `${prefix}.name`, details);
    const quantity = requireFiniteNumber(itemSource.quantity, `${prefix}.quantity`, details);
    const unitPriceCents = requireFiniteNumber(
      itemSource.unitPriceCents,
      `${prefix}.unitPriceCents`,
      details
    );
    const subtotalCents = requireFiniteNumber(
      itemSource.subtotalCents,
      `${prefix}.subtotalCents`,
      details
    );

    if (
      name === undefined ||
      quantity === undefined ||
      unitPriceCents === undefined ||
      subtotalCents === undefined
    ) {
      continue;
    }

    readItems.push({ name, quantity, unitPriceCents, subtotalCents });
  }

  const discountInput = readDiscount(sale.discount, details);
  const totalInput = requireFiniteNumber(sale.totalCents, 'totalCents', details);

  let cancellationInput;
  if (status === 'cancelled') {
    const source = requireObject(sale.cancellation, 'cancellation', details);
    if (source) {
      const reason = requireText(source.reason, 'cancellation.reason', details);
      const at = requireDate(source.at, 'cancellation.at', details);
      if (reason !== undefined && at !== undefined) {
        cancellationInput = { reason, at };
      }
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  if (rawItems.length > MAX_SALE_ITEMS) {
    throw new TicketDataIntegrityError([
      fieldError('items', `La venta persistida supera ${MAX_SALE_ITEMS} renglones`)
    ]);
  }

  // A partir de aquí todo es histórico: solo se comprueba coherencia, nunca
  // se sustituye un importe por un valor recalculado.
  const consistent = checkTicketMoneyIntegrity({
    items: readItems,
    discount: discountInput,
    totalCents: totalInput
  });

  const items = consistent.items.map((item, index) => ({
    name: item.name,
    nameLines: splitTicketTextIntoLines(item.name, lineChars),
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    unitPriceText: formatArsMoney(item.unitPriceCents, `items[${index}].unitPriceCents`, details),
    subtotalCents: item.subtotalCents,
    subtotalText: formatArsMoney(item.subtotalCents, `items[${index}].subtotalCents`, details)
  }));

  const subtotalCents = consistent.subtotalCents;
  const subtotalText = formatArsMoney(subtotalCents, 'subtotalCents', details);
  const discount = describeDiscount(consistent.discount, details);
  const totalCents = consistent.totalCents;
  const totalText = formatArsMoney(totalCents, 'totalCents', details);
  const dateTimeText = formatTicketDate(createdAt);

  let cancellation;
  if (cancellationInput) {
    cancellation = {
      reason: cancellationInput.reason,
      at: cancellationInput.at.toISOString(),
      atText: formatTicketDate(cancellationInput.at),
      timeZone: TICKET_TIME_ZONE
    };
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  const header = [
    line('commerceName', commerce.name, {
      lines: splitTicketTextIntoLines(commerce.name, lineChars)
    }),
    line('commerceAddress', commerce.address, {
      lines: splitTicketTextIntoLines(commerce.address, lineChars)
    }),
    line('commercePhone', commerce.phone),
    line('saleNumber', `Número de venta: ${saleNumber}`),
    line('saleDate', `Fecha: ${dateTimeText}`)
  ];

  const statusLines = [];
  if (cancellation) {
    statusLines.push(line('cancelled', CANCELLED_LABEL));
    statusLines.push(
      line('cancellationReason', `Motivo: ${cancellation.reason}`, {
        lines: splitTicketTextIntoLines(cancellation.reason, lineChars)
      })
    );
    statusLines.push(line('cancellationDate', `Fecha de cancelación: ${cancellation.atText}`));
  }

  const itemLines = [];
  for (const item of items) {
    itemLines.push(line('itemName', item.name, { lines: item.nameLines }));
    itemLines.push(
      line('itemDetail', `${item.quantity} x ${item.unitPriceText} = ${item.subtotalText}`, {
        quantity: item.quantity,
        unitPriceText: item.unitPriceText,
        subtotalText: item.subtotalText
      })
    );
  }

  const summary = [
    line('subtotal', `Subtotal: ${subtotalText}`),
    line('discount', `${discount.label}: ${discount.amountText}`),
    line('total', `Total: ${totalText}`),
    line('payment', `Medio de pago: ${paymentMethodLabel}`)
  ];

  const footerLines = [line('separator', '---'), line('legend', TICKET_LEGEND)];
  if (commerce.footer !== undefined) {
    footerLines.push(
      line('footer', commerce.footer, {
        lines: splitTicketTextIntoLines(commerce.footer, lineChars)
      })
    );
  }

  return {
    schemaVersion: 1,
    commerce,
    sale: {
      saleNumber,
      createdAt: createdAt.toISOString(),
      dateTimeText,
      timeZone: TICKET_TIME_ZONE,
      status,
      paymentMethod: { value: sale.paymentMethod, label: paymentMethodLabel }
    },
    items,
    totals: {
      subtotalCents,
      subtotalText,
      discount,
      totalCents,
      totalText
    },
    cancellation: cancellation ?? null,
    sections: { header, status: statusLines, items: itemLines, summary, footer: footerLines },
    lines: [...header, ...statusLines, ...itemLines, ...summary, ...footerLines]
  };
}
