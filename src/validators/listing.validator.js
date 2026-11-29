import { validationError, fieldError } from '../utils/httpError.js';

/**
 * Convierte un parámetro textual o numérico en entero positivo y, si se indica,
 * lo acota con un máximo; registra un error en vez de lanzar si no cumple.
 *
 * @param {unknown} value Valor crudo del query.
 * @param {string} field Nombre del parámetro para el detalle.
 * @param {Array} details Lista de errores por campo.
 * @param {number} [max] Cota superior admitida, si la hay.
 * @returns {number|undefined} El entero parseado o `undefined` si es inválido.
 */
function parsePositiveInteger(value, field, details, max) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    details.push(fieldError(field, `Debe ser un entero positivo${max ? ` hasta ${max}` : ''}`));
    return undefined;
  }

  return parsed;
}

/**
 * Lanza el error de validación con los detalles reunidos al validar el listado.
 *
 * @param {Array} details Errores por campo acumulados.
 * @throws {validationError} Siempre, con los detalles recibidos.
 */
function fail(details) {
  throw validationError(details);
}

/**
 * Parámetros compartidos por los dos listados de catálogos (ADR-028).
 * Reutiliza los defaults y límites de `validatePagination` de 02-auth y agrega
 * el filtro booleano textual y la búsqueda `q` de hasta 100 caracteres.
 *
 * Normaliza `page` y `limit`, traduce `isActive` desde `"true"`/`"false"` y
 * recorta `q`; una búsqueda vacía se trata como ausente.
 *
 * @param {Object} query Parámetros de consulta recibidos.
 * @returns {Object} Filtros ya tipados con `page`, `limit` y `isActive`/`q` opcionales.
 * @throws {validationError} Si algún parámetro es inválido.
 */
export function validateCatalogListing(query) {
  const details = [];
  const source = query && typeof query === 'object' ? query : {};

  const page = source.page === undefined ? 1 : parsePositiveInteger(source.page, 'page', details);
  const limit = source.limit === undefined ? 20 : parsePositiveInteger(source.limit, 'limit', details, 100);

  let isActive;
  if (source.isActive !== undefined) {
    if (source.isActive === 'true') {
      isActive = true;
    } else if (source.isActive === 'false') {
      isActive = false;
    } else {
      details.push(fieldError('isActive', 'Debe ser "true" o "false"'));
    }
  }

  let q;
  if (source.q !== undefined) {
    if (typeof source.q !== 'string') {
      details.push(fieldError('q', 'Debe ser una cadena de texto'));
    } else {
      const trimmed = source.q.trim();
      if (trimmed.length > 100) {
        details.push(fieldError('q', 'No puede superar 100 caracteres'));
      } else if (trimmed !== '') {
        q = trimmed;
      }
    }
  }

  if (details.length > 0) {
    fail(details);
  }

  return { page, limit, isActive, q };
}
