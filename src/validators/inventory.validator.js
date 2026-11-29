import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { validateObjectId } from './product.validator.js';

const MAX_INVENTORY_QTY = 999999999;
const MAX_REASON_POINTS = 500;
const MAX_IDEMPOTENCY_KEY = 255;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;
const CANONICAL_INTEGER = /^[1-9]\d*$/;
const MAX_LIMIT = 100;

/**
 * Exige que el cuerpo sea un objeto JSON (no arreglo ni `null`) antes de
 * validar sus campos.
 *
 * @param {unknown} body Cuerpo recibido.
 * @returns {Object} El mismo cuerpo cuando es válido.
 * @throws {validationError} Si el cuerpo no es un objeto JSON.
 */
function asObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
  }
  return body;
}

/**
 * Indica si la clave pertenece al objeto y no solo a su cadena de prototipos.
 *
 * @param {Object} object Objeto a inspeccionar.
 * @param {string} key Clave buscada.
 * @returns {boolean} `true` si la clave es propia del objeto.
 */
function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * Agrega un error por campo a la lista de detalles.
 *
 * @param {Array} details Lista de errores.
 * @param {string} field Campo al que corresponde el error.
 * @param {string} message Mensaje del error.
 * @returns {void}
 */
function push(details, field, message) {
  details.push(fieldError(field, message));
}

/**
 * Detecta claves no admitidas en el cuerpo y las acumula como errores;
 * `allowBody` permite tolerar el envoltorio `body` usado por algunas rutas.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {string[]} allowed Campos admitidos.
 * @param {Array} details Lista de errores.
 * @param {boolean} [allowBody=false] Si es `true`, `body` no se marca como desconocido.
 * @returns {void}
 */
function rejectUnknownFields(source, allowed, details, { allowBody = false } = {}) {
  for (const key of Object.keys(source).sort()) {
    if (allowBody && key === 'body') continue;
    if (!allowed.includes(key)) {
      push(details, key, 'Campo desconocido');
    }
  }
}

/**
 * Verifica que la cantidad de entrada sea un entero seguro positivo dentro
 * del tope de inventario.
 *
 * @param {unknown} value Cantidad recibida.
 * @param {Array} details Lista de errores por campo.
 * @returns {number|undefined} La cantidad válida o `undefined` si falló.
 */
function validateInventoryQuantity(value, details) {
  if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
    push(details, 'quantity', 'La cantidad debe ser un entero seguro');
    return undefined;
  }
  if (value < 1 || value > MAX_INVENTORY_QTY) {
    push(details, 'quantity', `La cantidad debe estar entre 1 y ${MAX_INVENTORY_QTY}`);
    return undefined;
  }
  return value;
}

/**
 * Verifica que el ajuste sea un entero seguro con signo, distinto de cero y
 * cuya magnitud no supere el tope; conserva el signo recibido.
 *
 * @param {unknown} value Variación recibida.
 * @param {Array} details Lista de errores por campo.
 * @returns {number|undefined} La variación válida o `undefined` si falló.
 */
function validateInventoryQuantityChange(value, details) {
  if (typeof value !== 'number' || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
    push(details, 'quantityChange', 'La cantidad debe ser un entero seguro con signo');
    return undefined;
  }
  if (value === 0) {
    push(details, 'quantityChange', 'La cantidad no puede ser cero');
    return undefined;
  }
  if (Math.abs(value) > MAX_INVENTORY_QTY) {
    push(
      details,
      'quantityChange',
      `La magnitud de la cantidad no puede superar ${MAX_INVENTORY_QTY}`
    );
    return undefined;
  }
  return value;
}

/**
 * Valida el motivo textual del ajuste: recorta espacios y mide su longitud en
 * puntos de código.
 *
 * @param {unknown} value Motivo recibido.
 * @param {Array} details Lista de errores por campo.
 * @returns {string|undefined} El motivo recortado o `undefined` si es inválido.
 */
function validateReason(value, details) {
  if (typeof value !== 'string') {
    push(details, 'reason', 'El motivo es obligatorio y debe ser una cadena de texto');
    return undefined;
  }
  const trimmed = value.trim();
  const length = countCodePoints(trimmed);
  if (length < 1) {
    push(details, 'reason', 'El motivo es obligatorio');
    return undefined;
  }
  if (length > MAX_REASON_POINTS) {
    push(details, 'reason', `El motivo no puede superar ${MAX_REASON_POINTS} caracteres`);
    return undefined;
  }
  return trimmed;
}

// IMPORTANTE: la clave de la cabecera identifica la operación dentro del scope del usuario (ADR-003).
// Sin un formato único y estable, un reintento y una carga distinta podrían confundirse.
/**
 * Valida la cabecera `Idempotency-Key`: debe venir una sola vez y ser una
 * cadena de 1..255 caracteres del alfabeto permitido.
 *
 * @param {unknown} value Valor de la cabecera recibida por Express.
 * @returns {string} La clave válida.
 * @throws {validationError} Si la cabecera falta, se repite o tiene formato inválido.
 */
export function validateIdempotencyKey(value) {
  const details = [];
  if (Array.isArray(value)) {
    push(details, 'Idempotency-Key', 'La cabecera Idempotency-Key no puede repetirse');
    throw validationError(details);
  }
  if (typeof value !== 'string') {
    push(details, 'Idempotency-Key', 'La cabecera Idempotency-Key es obligatoria');
    throw validationError(details);
  }
  if (value.length < 1 || value.length > MAX_IDEMPOTENCY_KEY) {
    push(details, 'Idempotency-Key', `La cabecera Idempotency-Key debe tener entre 1 y ${MAX_IDEMPOTENCY_KEY} caracteres`);
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(value)) {
    push(details, 'Idempotency-Key', 'La cabecera Idempotency-Key solo admite caracteres A-Za-z0-9._:-');
  }
  if (details.length > 0) {
    throw validationError(details);
  }
  return value;
}

/**
 * Valida una entrada manual de stock: solo admite `productId` y `quantity` y
 * devuelve el DTO resultante.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO de entrada con `productId` y `quantity`.
 * @throws {validationError} Si el cuerpo o sus campos son inválidos.
 */
export function validateInventoryEntry(body) {
  const details = [];
  const source = asObject(body);
  rejectUnknownFields(source, ['productId', 'quantity'], details);
  const productId = validateObjectId(source.productId, 'productId', details);
  const quantity = validateInventoryQuantity(source.quantity, details);
  if (details.length > 0) throw validationError(details);
  return { productId, quantity };
}

/**
 * Valida un ajuste manual de stock: admite producto, variación con signo y
 * motivo obligatorio.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO de ajuste con `productId`, `quantityChange` y `reason`.
 * @throws {validationError} Si el cuerpo o sus campos son inválidos.
 */
export function validateInventoryAdjustment(body) {
  const details = [];
  const source = asObject(body);
  rejectUnknownFields(source, ['productId', 'quantityChange', 'reason'], details);
  const productId = validateObjectId(source.productId, 'productId', details);
  const quantityChange = validateInventoryQuantityChange(source.quantityChange, details);
  const reason = validateReason(source.reason, details);
  if (details.length > 0) throw validationError(details);
  return { productId, quantityChange, reason };
}

/**
 * Interpreta `page`/`limit` desde el query: acepta decimal canónico o número,
 * aplica el default cuando falta y rechaza valores repetidos o no seguros.
 *
 * @param {Object} source Parámetros de consulta.
 * @param {string} field Nombre del parámetro.
 * @param {Array} details Lista de errores.
 * @param {number} defaultValue Valor usado si el parámetro no viene.
 * @param {number} [max] Cota superior opcional.
 * @returns {number|undefined} El entero resultante o `undefined` si es inválido.
 */
function parseIntegerParam(source, field, details, { defaultValue, max }) {
  const value = source[field];
  if (value === undefined) return defaultValue;
  if (Array.isArray(value)) {
    push(details, field, 'El parámetro no puede repetirse');
    return undefined;
  }
  let parsed;
  if (typeof value === 'string') {
    if (!CANONICAL_INTEGER.test(value)) {
      push(details, field, 'Debe ser un entero positivo en notación decimal');
      return undefined;
    }
    parsed = Number(value);
  } else if (typeof value === 'number') {
    parsed = value;
  } else {
    push(details, field, 'Debe ser un entero positivo en notación decimal');
    return undefined;
  }
  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    push(
      details,
      field,
      `Debe ser un entero positivo${max === undefined ? '' : ` hasta ${max}`} y seguro`
    );
    return undefined;
  }
  return parsed;
}

/**
 * Exige `productId` en el query, rechaza valores repetidos y verifica el
 * formato de ObjectId.
 *
 * @param {Object} source Parámetros de consulta.
 * @param {Array} details Lista de errores.
 * @returns {string|undefined} El identificador válido o `undefined` si falló.
 */
function parseProductIdParam(source, details) {
  const value = source.productId;
  if (value === undefined) {
    push(details, 'productId', 'El parámetro productId es obligatorio');
    return undefined;
  }
  if (Array.isArray(value)) {
    push(details, 'productId', 'El parámetro no puede repetirse');
    return undefined;
  }
  return validateObjectId(value, 'productId', details);
}

/**
 * Valida la consulta de stock por producto: solo permite `productId`, que es
 * obligatorio.
 *
 * @param {unknown} query Parámetros de consulta recibidos.
 * @returns {Object} Filtro normalizado con `productId`.
 * @throws {validationError} Si hay parámetros extra o el identificador es inválido.
 */
export function validateInventoryStockQuery(query) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  for (const key of Object.keys(source).sort()) {
    if (key !== 'productId') push(details, key, 'Parámetro no admitido');
  }
  const productId = parseProductIdParam(source, details);
  if (details.length > 0) throw validationError(details);
  return { productId };
}

/**
 * Valida los filtros del historial de movimientos: `productId` obligatorio y
 * paginación con defaults `page=1`, `limit=20` y tope de 100.
 *
 * @param {unknown} query Parámetros de consulta recibidos.
 * @returns {Object} Filtros y paginación normalizados con `productId`, `page` y `limit`.
 * @throws {validationError} Si hay parámetros extra o valores inválidos.
 */
export function validateInventoryMovementsQuery(query) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  for (const key of Object.keys(source).sort()) {
    if (!['productId', 'page', 'limit'].includes(key)) push(details, key, 'Parámetro no admitido');
  }
  const productId = parseProductIdParam(source, details);
  const page = parseIntegerParam(source, 'page', details, { defaultValue: 1 });
  const limit = parseIntegerParam(source, 'limit', details, { defaultValue: 20, max: MAX_LIMIT });
  if (details.length > 0) throw validationError(details);
  return { productId, page, limit };
}
