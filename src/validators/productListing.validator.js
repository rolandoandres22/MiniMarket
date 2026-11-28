import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { validateObjectId } from './product.validator.js';

const BASE_FIELDS = ['page', 'limit', 'categoryId', 'supplierId', 'isActive'];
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

function rejectUnexpectedParams(source, details, allowQuery) {
  const allowed = allowQuery ? [...BASE_FIELDS, 'q'] : BASE_FIELDS;
  for (const key of Object.keys(source).sort()) {
    if (allowed.includes(key)) {
      continue;
    }
    if (key === 'q' && !allowQuery) {
      details.push(fieldError('q', 'q no se admite en el listado general'));
      continue;
    }
    details.push(fieldError(key, 'Parámetro no admitido'));
  }
}

function validate(query, { requireQuery }) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};

  rejectUnexpectedParams(source, details, requireQuery);

  const page = parseIntegerParam(source, 'page', details, { defaultValue: 1 });
  const limit = parseIntegerParam(source, 'limit', details, {
    defaultValue: 20,
    max: MAX_LIMIT
  });
  const categoryId = parseObjectIdParam(source, 'categoryId', details);
  const supplierId = parseObjectIdParam(source, 'supplierId', details);
  const isActive = parseIsActive(source, details);
  const q = requireQuery ? parseQueryTerm(source, details, { required: true }) : undefined;

  if (details.length > 0) {
    throw validationError(details);
  }

  return { page, limit, categoryId, supplierId, isActive, q };
}

/** Parámetros de `GET /api/products`: `q` está prohibido (ADR-034). */
export function validateProductListing(query) {
  return validate(query, { requireQuery: false });
}

/** Parámetros de `GET /api/products/search`: `q` es obligatorio (ADR-034). */
export function validateProductSearch(query) {
  return validate(query, { requireQuery: true });
}
