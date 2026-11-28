import { fieldError, validationError } from '../utils/httpError.js';

const ALLOWED_PARAMS = ['page', 'limit'];
const MAX_LIMIT = 100;
const CANONICAL_INTEGER = /^[1-9]\d*$/;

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
