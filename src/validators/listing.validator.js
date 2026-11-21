import { validationError, fieldError } from '../utils/httpError.js';

function parsePositiveInteger(value, field, details, max) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    details.push(fieldError(field, `Debe ser un entero positivo${max ? ` hasta ${max}` : ''}`));
    return undefined;
  }

  return parsed;
}

function fail(details) {
  throw validationError(details);
}

/**
 * Parámetros compartidos por los dos listados de catálogos (ADR-028).
 * Reutiliza los defaults y límites de `validatePagination` de 02-auth y agrega
 * el filtro booleano textual y la búsqueda `q` de hasta 100 caracteres.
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
