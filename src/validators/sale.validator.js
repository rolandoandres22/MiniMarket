import { fieldError, validationError } from '../utils/httpError.js';
import {
  MAX_SALE_MONEY_CENTS,
  MAX_SALE_QUANTITY,
  SALES_DISCOUNT_TYPES,
  parseSalesDiscountPercentage
} from '../utils/salesMoney.js';
import { sortSaleItems } from '../utils/salesFingerprint.js';

/**
 * Validación sintáctica de ventas (I1.13). No consulta base de datos ni calcula
 * importes: normaliza el DTO, ordena renglones por productId y acumula detalles
 * con el sobre de ADR-008.
 */

export const MAX_SALE_ITEMS = 100;
export const MAX_CANCELLATION_REASON_POINTS = 500;
export const SALE_PAYMENT_METHODS = Object.freeze(['cash', 'debit', 'credit', 'transfer']);

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const SALE_TOP_FIELDS = ['items', 'discount', 'paymentMethod', 'acceptsNegativeStock', 'revisionToken'];
// El preview emite el token: no lo recibe. Cualquier `revisionToken` en la
// request es un campo desconocido y se rechaza con el sobre de ADR-008.
const SALE_PREVIEW_TOP_FIELDS = SALE_TOP_FIELDS.filter((field) => field !== 'revisionToken');
const ITEM_FIELDS = ['productId', 'quantity'];
const DISCOUNT_FIELDS = ['type', 'value'];
const CANCELLATION_FIELDS = ['reason'];

/**
 * Reconoce los objetos simples usados por los DTO de venta.
 * Descarta `null`, arreglos y primitivos antes de leer sus campos.
 *
 * @param {*} value Valor a comprobar.
 * @returns {boolean} `true` si es un objeto no nulo y no arreglo.
 */
function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Acumula errores para las claves que no forman parte del DTO permitido.
 * El prefijo permite señalar la ruta exacta dentro de renglones o descuento.
 *
 * @param {Object} source Objeto cuyas claves se revisan.
 * @param {string[]} allowed Lista de nombres de campo aceptados.
 * @param {Array} details Lista de errores acumulados.
 * @param {string} [prefix=''] Prefijo de la ruta del campo inválido.
 * @returns {void}
 */
function rejectUnknown(source, allowed, details, prefix = '') {
  for (const key of Object.keys(source)) {
    if (!allowed.includes(key)) {
      details.push(fieldError(`${prefix}${key}`, 'Campo desconocido'));
    }
  }
}

/**
 * Valida los renglones de una venta y los devuelve ordenados por producto.
 * Comprueba el arreglo no vacío, el tope de ítems, el formato del ObjectId,
 * la cantidad entera segura y la ausencia de productos repetidos.
 *
 * @param {*} value Valor crudo de `items`.
 * @param {Array} [details=[]] Lista donde se acumulan los errores de campo.
 * @returns {Array<{productId: string, quantity: number}>} Renglones válidos,
 *   ordenados con `sortSaleItems`; puede estar vacío si hubo errores.
 */
export function validateSaleItems(value, details = []) {
  if (!Array.isArray(value)) {
    details.push(fieldError('items', 'items debe ser un arreglo'));
    return [];
  }
  if (value.length < 1 || value.length > MAX_SALE_ITEMS) {
    details.push(
      fieldError('items', `La venta admite entre 1 y ${MAX_SALE_ITEMS} renglones`)
    );
  }

  const seen = new Set();
  const normalized = [];

  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    const prefix = `items[${index}]`;
    if (!isObject(item)) {
      details.push(fieldError(prefix, 'El renglón debe ser un objeto'));
      continue;
    }

    rejectUnknown(item, ITEM_FIELDS, details, `${prefix}.`);

    let productId;
    if (typeof item.productId !== 'string' || !OBJECT_ID_PATTERN.test(item.productId)) {
      details.push(fieldError(`${prefix}.productId`, 'El identificador no tiene un formato válido'));
    } else {
      productId = item.productId.toLowerCase();
    }

    let quantity;
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_SALE_QUANTITY) {
      details.push(
        fieldError(
          `${prefix}.quantity`,
          `Debe ser un entero seguro entre 1 y ${MAX_SALE_QUANTITY}`
        )
      );
    } else {
      quantity = item.quantity;
    }

    if (productId) {
      if (seen.has(productId)) {
        details.push(fieldError(`${prefix}.productId`, 'Producto duplicado en la venta'));
      } else {
        seen.add(productId);
        if (quantity !== undefined) {
          normalized.push({ productId, quantity });
        }
      }
    }
  }

  return sortSaleItems(normalized);
}

/**
 * Valida el objeto de descuento sin calcular importes ni aplicarlo al total.
 * Acepta `fixed` en centavos y `percentage` con el valor decimal del contrato;
 * las claves ajenas al DTO se informan como errores.
 *
 * @param {*} value Valor crudo de `discount`.
 * @param {Array} [details=[]] Lista donde se acumulan los errores de campo.
 * @returns {Object|undefined} `{ type, value }` normalizado, o `undefined`
 *   si el descuento no es válido.
 */
export function validateSaleDiscount(value, details = []) {
  const before = details.length;
  if (!isObject(value)) {
    details.push(fieldError('discount', 'El descuento debe ser un objeto'));
    return undefined;
  }

  rejectUnknown(value, DISCOUNT_FIELDS, details, 'discount.');

  if (!SALES_DISCOUNT_TYPES.includes(value.type)) {
    details.push(fieldError('discount.type', 'Tipo de descuento no válido'));
  }

  let normalizedValue;
  if (value.type === 'fixed') {
    if (!Number.isSafeInteger(value.value) || value.value < 0 || value.value > MAX_SALE_MONEY_CENTS) {
      details.push(
        fieldError(
          'discount.value',
          `El descuento fijo debe ser un entero seguro entre 0 y ${MAX_SALE_MONEY_CENTS}`
        )
      );
    } else {
      normalizedValue = value.value;
    }
  } else if (value.type === 'percentage') {
    const centiseconds = parseSalesDiscountPercentage(value.value, details);
    // El DTO conserva el porcentaje decimal del contrato; la conversión a
    // centésimas la hace la calculadora monetaria, no la validación.
    normalizedValue = centiseconds === undefined ? undefined : value.value;
  }

  if (details.length > before || normalizedValue === undefined) {
    return undefined;
  }
  return { type: value.type, value: normalizedValue };
}

/**
 * Valida el DTO completo y lanza `400 VALIDATION_ERROR` con todos los detalles.
 * `acceptsNegativeStock` ausente equivale a `false`: la Bandera explícita se
 * exige recién en la confirmación cuando el saldo final es negativo (I4/I3).
 */
export function validateSaleRequest(body) {
  const details = [];
  const source = isObject(body) ? body : {};
  rejectUnknown(source, SALE_TOP_FIELDS, details);

  const items = validateSaleItems(source.items, details);
  const discount = validateSaleDiscount(source.discount, details);

  let paymentMethod;
  if (!SALE_PAYMENT_METHODS.includes(source.paymentMethod)) {
    details.push(fieldError('paymentMethod', 'Medio de pago no válido'));
  } else {
    paymentMethod = source.paymentMethod;
  }

  // IMPORTANTE: Sin la bandera se asume que no se acepta vender a negativo;
  // la aceptación explícita se exige al confirmar, no al preparar el preview,
  // para no autorizar un saldo negativo por defecto (I4/I3).
  let acceptsNegativeStock = false;
  if (Object.prototype.hasOwnProperty.call(source, 'acceptsNegativeStock')) {
    if (typeof source.acceptsNegativeStock !== 'boolean') {
      details.push(fieldError('acceptsNegativeStock', 'Debe ser booleano'));
    } else {
      acceptsNegativeStock = source.acceptsNegativeStock;
    }
  }

  let revisionToken;
  if (Object.prototype.hasOwnProperty.call(source, 'revisionToken')) {
    if (typeof source.revisionToken !== 'string' || source.revisionToken.length === 0) {
      details.push(fieldError('revisionToken', 'Debe ser una cadena no vacía'));
    } else {
      revisionToken = source.revisionToken;
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return {
    items,
    discount,
    paymentMethod,
    acceptsNegativeStock,
    ...(revisionToken === undefined ? {} : { revisionToken })
  };
}

/**
 * Validación sintáctica del DTO de preview (I3.1). Reutiliza las mismas reglas
 * de renglones, descuento y pago que la confirmación, pero no admite
 * `revisionToken` porque es justamente lo que el endpoint emite. La coherencia
 * semántica de `acceptsNegativeStock` se comprueba en el servicio, cuando ya
 * se conocen los saldos vigentes.
 */
export function validateSalePreviewRequest(body) {
  const details = [];
  const source = isObject(body) ? body : {};
  rejectUnknown(source, SALE_PREVIEW_TOP_FIELDS, details);

  const items = validateSaleItems(source.items, details);
  const discount = validateSaleDiscount(source.discount, details);

  let paymentMethod;
  if (!SALE_PAYMENT_METHODS.includes(source.paymentMethod)) {
    details.push(fieldError('paymentMethod', 'Medio de pago no válido'));
  } else {
    paymentMethod = source.paymentMethod;
  }

  let acceptsNegativeStock = false;
  if (Object.prototype.hasOwnProperty.call(source, 'acceptsNegativeStock')) {
    if (typeof source.acceptsNegativeStock !== 'boolean') {
      details.push(fieldError('acceptsNegativeStock', 'Debe ser booleano'));
    } else {
      acceptsNegativeStock = source.acceptsNegativeStock;
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return { items, discount, paymentMethod, acceptsNegativeStock };
}

/**
 * I5: motivo obligatorio de cancelación. Reutiliza la disciplina de motivo de
 * 05 (1..500 puntos de código, `trim`) y rechaza cualquier campo técnico.
 * No se admite `Idempotency-Key` en el cuerpo: la cancelación no la usa.
 */
export function validateSaleCancellationRequest(body) {
  const details = [];
  const source = isObject(body) ? body : {};
  rejectUnknown(source, CANCELLATION_FIELDS, details);

  let reason;
  if (typeof source.reason !== 'string') {
    details.push(fieldError('reason', 'El motivo es obligatorio y debe ser una cadena de texto'));
  } else {
    const trimmed = source.reason.trim();
    const length = Array.from(trimmed).length;
    if (length < 1) {
      details.push(fieldError('reason', 'El motivo es obligatorio'));
    } else if (length > MAX_CANCELLATION_REASON_POINTS) {
      details.push(
        fieldError('reason', `El motivo no puede superar ${MAX_CANCELLATION_REASON_POINTS} caracteres`)
      );
    } else {
      reason = trimmed;
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }
  return { reason };
}
