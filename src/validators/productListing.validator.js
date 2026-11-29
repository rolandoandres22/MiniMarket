import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints, isValidBarcode, normalizeBarcode } from '../utils/productNormalize.js';
import { validateObjectId } from './product.validator.js';

const BASE_FIELDS = ['page', 'limit', 'categoryId', 'supplierId', 'isActive'];
const MAX_LIMIT = 100;
const CANONICAL_INTEGER = /^[1-9]\d*$/;

/**
 * Convierte un parámetro de paginación o filtro en entero positivo seguro.
 * Si el parámetro está ausente devuelve el default; si está repetido o mal
 * escrito, agrega un error a `details` y devuelve `undefined`.
 *
 * @param {Object} source Query original del request.
 * @param {string} field Nombre del parámetro leído de `source[field]`.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @param {Object} options Reglas de conversión del parámetro.
 * @param {number} options.defaultValue Valor usado cuando no se informa.
 * @param {number} [options.max] Tope opcional del entero admitido.
 * @returns {number|undefined} Entero normalizado, default o `undefined` si falló.
 */
function parseIntegerParam(source, field, details, { defaultValue, max }) {
  const value = source[field];
  if (value === undefined) {
    return defaultValue;
  }

  if (Array.isArray(value)) {
    details.push(fieldError(field, 'El parámetro no puede repetirse'));
    return undefined;
  }

  let parsed;
  if (typeof value === 'string') {
    // La forma canónica excluye signos, ceros a la izquierda y notación exponencial.
    if (!CANONICAL_INTEGER.test(value)) {
      details.push(fieldError(field, 'Debe ser un entero positivo en notación decimal'));
      return undefined;
    }
    parsed = Number(value);
  } else if (typeof value === 'number') {
    parsed = value;
  } else {
    details.push(fieldError(field, 'Debe ser un entero positivo en notación decimal'));
    return undefined;
  }

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    (max !== undefined && parsed > max)
  ) {
    details.push(
      fieldError(
        field,
        `Debe ser un entero positivo${max === undefined ? '' : ` hasta ${max}`} y seguro`
      )
    );
    return undefined;
  }

  return parsed;
}

/**
 * Valida un identificador de objeto recibido como filtro de query.
 * La ausencia se deja como `undefined` para no agregar un filtro; la
 * repetición se rechaza antes de delegar en el validador compartido.
 *
 * @param {Object} source Query original del request.
 * @param {string} field Nombre del parámetro leído de `source[field]`.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @returns {string|undefined} ObjectId validado o `undefined` si no se informó.
 */
function parseObjectIdParam(source, field, details) {
  const value = source[field];
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    details.push(fieldError(field, 'El parámetro no puede repetirse'));
    return undefined;
  }
  return validateObjectId(value, field, details);
}

/**
 * Interpreta el filtro `isActive` como booleano estricto desde la query.
 * Solo se aceptan las cadenas "true" y "false"; cualquier otro valor o un
 * parámetro repetido se informa en `details`.
 *
 * @param {Object} source Query original del request.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @returns {boolean|undefined} Booleano resultante o `undefined` si no se informó.
 */
function parseIsActive(source, details) {
  const value = source.isActive;
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    details.push(fieldError('isActive', 'El parámetro no puede repetirse'));
    return undefined;
  }
  if (value !== 'true' && value !== 'false') {
    details.push(fieldError('isActive', 'Debe ser "true" o "false"'));
    return undefined;
  }
  return value === 'true';
}

/**
 * Normaliza el término de búsqueda `q` recortando espacios y midiendo
 * puntos de código. Puede ser obligatorio o inexistente, pero nunca se
 * repite ni queda vacío después de `trim()`.
 *
 * @param {Object} source Query original del request.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @param {Object} options Reglas del término.
 * @param {boolean} options.required Indica si `q` debe estar presente.
 * @returns {string|undefined} Término recortado o `undefined` si no es válido.
 */
function parseQueryTerm(source, details, { required }) {
  const value = source.q;
  if (value === undefined) {
    if (required) {
      details.push(fieldError('q', 'El parámetro q es obligatorio'));
    }
    return undefined;
  }
  if (Array.isArray(value)) {
    details.push(fieldError('q', 'El parámetro no puede repetirse'));
    return undefined;
  }
  if (typeof value !== 'string') {
    details.push(fieldError('q', 'Debe ser una cadena de texto'));
    return undefined;
  }

  const trimmed = value.trim();
  const length = countCodePoints(trimmed);
  if (length < 1) {
    details.push(fieldError('q', 'No puede estar vacío después de trim()'));
    return undefined;
  }
  if (length > 100) {
    details.push(fieldError('q', 'No puede superar 100 caracteres'));
    return undefined;
  }
  return trimmed;
}

/**
 * Exige el parámetro `barcode` y devuelve su forma normalizada.
 * La longitud y el alfabeto permitido se comprueban sobre el valor ya
 * normalizado, de modo que la búsqueda use la misma clave que el catálogo.
 *
 * @param {Object} source Query original del request.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @returns {string|undefined} Barcode normalizado o `undefined` si no es válido.
 */
function parseBarcodeParam(source, details) {
  const value = source.barcode;
  if (value === undefined) {
    details.push(fieldError('barcode', 'El parámetro barcode es obligatorio'));
    return undefined;
  }
  if (Array.isArray(value)) {
    details.push(fieldError('barcode', 'El parámetro no puede repetirse'));
    return undefined;
  }
  if (typeof value !== 'string') {
    details.push(fieldError('barcode', 'Debe ser una cadena de texto'));
    return undefined;
  }

  const normalized = normalizeBarcode(value);
  if (!isValidBarcode(normalized)) {
    details.push(fieldError('barcode', 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo'));
    return undefined;
  }
  return normalized;
}

/**
 * Rechaza nombres de query no acordados para el tipo de consulta pedido.
 * Según `mode` se admite `q` para búsqueda por nombre, `barcode` para
 * búsqueda por código o solo los filtros base para el listado general.
 *
 * @param {Object} source Query original del request.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @param {'list'|'search'|'barcodeSearch'} mode Variante de consulta admitida.
 * @returns {void}
 */
function rejectUnexpectedParams(source, details, mode) {
  const allowQuery = mode === 'search';
  const allowBarcode = mode === 'barcodeSearch';
  const allowed = [
    ...BASE_FIELDS,
    ...(allowQuery ? ['q'] : []),
    ...(allowBarcode ? ['barcode'] : [])
  ];
  for (const key of Object.keys(source).sort()) {
    if (allowed.includes(key)) {
      continue;
    }
    if (key === 'q' && !allowQuery) {
      details.push(fieldError('q', mode === 'barcodeSearch'
        ? 'q no se admite en la búsqueda por barcode'
        : 'q no se admite en el listado general'));
      continue;
    }
    details.push(fieldError(key, 'Parámetro no admitido'));
  }
}

/**
 * Normaliza la query común de los tres listados de productos y elige qué
 * término de búsqueda aplica según las banderas recibidas. Junta todos los
 * errores antes de lanzar una sola respuesta de validación.
 *
 * @param {Object} query Parámetros crudos del request.
 * @param {Object} [options] Banderas que definen la variante de consulta.
 * @param {boolean} [options.requireQuery] Exige el término `q` de búsqueda.
 * @param {boolean} [options.requireBarcode] Exige `barcode` y lo normaliza.
 * @returns {Object} Paginación, filtros y término (`q` o `barcode`) normalizados.
 * @throws {HttpError} Si hay parámetros repetidos, inválidos o no admitidos.
 */
function validate(query, { requireQuery, requireBarcode } = {}) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const mode = requireBarcode ? 'barcodeSearch' : requireQuery ? 'search' : 'list';

  rejectUnexpectedParams(source, details, mode);

  const page = parseIntegerParam(source, 'page', details, { defaultValue: 1 });
  const limit = parseIntegerParam(source, 'limit', details, {
    defaultValue: 20,
    max: MAX_LIMIT
  });
  const categoryId = parseObjectIdParam(source, 'categoryId', details);
  const supplierId = parseObjectIdParam(source, 'supplierId', details);
  const isActive = parseIsActive(source, details);
  const q = requireQuery ? parseQueryTerm(source, details, { required: true }) : undefined;
  const barcode = requireBarcode ? parseBarcodeParam(source, details) : undefined;

  if (details.length > 0) {
    throw validationError(details);
  }

  const result = { page, limit, categoryId, supplierId, isActive, q };
  if (requireBarcode) {
    result.barcode = barcode;
  }
  return result;
}

/**
 * Valida los parámetros de `GET /api/products`: `q` está prohibido (ADR-034).
 * Devuelve solo paginación y filtros; no aplica ningún término de búsqueda.
 *
 * @param {Object} query Parámetros de la query del listado general.
 * @returns {Object} `{ page, limit, categoryId, supplierId, isActive, q }`
 *   con `q` siempre `undefined`.
 * @throws {HttpError} Si la query contiene valores inválidos o no admitidos.
 */
export function validateProductListing(query) {
  return validate(query, { requireQuery: false });
}

/**
 * Valida los parámetros de `GET /api/products/search`: `q` es obligatorio
 * (ADR-034). Recorta el término y verifica su longitud antes de devolverlo.
 *
 * @param {Object} query Parámetros de la query de búsqueda por nombre.
 * @returns {Object} Paginación, filtros y `q` ya normalizado.
 * @throws {HttpError} Si falta `q`, está repetido o hay otro parámetro inválido.
 */
export function validateProductSearch(query) {
  return validate(query, { requireQuery: true });
}

/**
 * Valida los parámetros de `GET /api/products/search/barcode`: `barcode` es
 * obligatorio y se devuelve normalizado; `q` no se admite en esta variante.
 *
 * @param {Object} query Parámetros de la query de búsqueda por código.
 * @returns {Object} Paginación, filtros y `barcode` normalizado.
 * @throws {HttpError} Si falta el barcode o hay parámetros inválidos.
 */
export function validateProductBarcodeSearch(query) {
  return validate(query, { requireBarcode: true });
}
