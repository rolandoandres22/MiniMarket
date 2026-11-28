import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { validateObjectId } from './product.validator.js';

const MAX_INVENTORY_QTY = 999999999;
const MAX_REASON_POINTS = 500;
const MAX_IDEMPOTENCY_KEY = 255;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;
const CANONICAL_INTEGER = /^[1-9]\d*$/;
const MAX_LIMIT = 100;

function asObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
  }
  return body;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function push(details, field, message) {
  details.push(fieldError(field, message));
}

function rejectUnknownFields(source, allowed, details, { allowBody = false } = {}) {
  for (const key of Object.keys(source).sort()) {
    if (allowBody && key === 'body') continue;
    if (!allowed.includes(key)) {
      push(details, key, 'Campo desconocido');
    }
  }
}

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

export function validateInventoryEntry(body) {
  const details = [];
  const source = asObject(body);
  rejectUnknownFields(source, ['productId', 'quantity'], details);
  const productId = validateObjectId(source.productId, 'productId', details);
  const quantity = validateInventoryQuantity(source.quantity, details);
  if (details.length > 0) throw validationError(details);
  return { productId, quantity };
}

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
