import { fieldError, validationError } from '../utils/httpError.js';

const ALLOWED_PARAMS = ['page', 'limit'];
const MAX_LIMIT = 100;
const CANONICAL_INTEGER = /^[1-9]\d*$/;

/**
 * Convierte `page` o `limit` en entero positivo seguro y acotado por `max`.
 * El parámetro ausente recibe el default; uno repetido o no canónico se informa.
 *
 * @param {Object} source Query original del listado de ventas.
 * @param {string} field Nombre del parámetro leído de `source[field]`.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @param {Object} options Reglas de conversión.
 * @param {number} options.defaultValue Valor usado si no se informa.
 * @param {number} [options.max] Tope máximo opcional del entero.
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
    // Notación decimal canónica: sin signos, ceros a la izquierda ni exponente.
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

  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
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
 * D32: parámetros exactos de `GET /api/sales`. Solo `page` y `limit`;
 * cualquier otro nombre se rechaza para no convertir filtros no acordados en
 * búsquedas silenciosas. Defaults y límites reutilizan ADR-028/ADR-034.
 *
 * @param {Object} query Parámetros crudos de la query de ventas.
 * @returns {{page: number, limit: number}} Paginación validada.
 * @throws {HttpError} Si hay parámetros no admitidos o paginación inválida.
 */
export function validateSaleListing(query) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};

  for (const key of Object.keys(source).sort()) {
    if (!ALLOWED_PARAMS.includes(key)) {
      details.push(fieldError(key, 'Parámetro no admitido'));
    }
  }

  const page = parseIntegerParam(source, 'page', details, { defaultValue: 1 });
  const limit = parseIntegerParam(source, 'limit', details, {
    defaultValue: 20,
    max: MAX_LIMIT
  });

  if (details.length > 0) {
    throw validationError(details);
  }

  return { page, limit };
}
