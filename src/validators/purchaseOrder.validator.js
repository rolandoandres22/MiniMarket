import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { validateIdempotencyKey } from './inventory.validator.js';
import { validateObjectId, validateSafeCount } from './product.validator.js';

const MAX_NOTE_POINTS = 500;

/**
 * La clave de idempotencia NO es un campo del cuerpo: se valida aparte, desde
 * la cabecera `Idempotency-Key`, reutilizando el contrato ya aprobado de 05.
 * El resultado de esta función es interno; nunca debe registrarse en logs.
 */
export function validatePurchaseOrderIdempotencyHeader(value) {
  return validateIdempotencyKey(value);
}

/** Estados permitidos, derivados del modelo; no se envían en los DTO de mutación. */
export const PURCHASE_ORDER_VALID_STATUSES = Object.freeze([
  'draft',
  'pending',
  'received',
  'cancelled'
]);

/** Utilidad pura para filtros/consultas futuras; no cambia el estado de nada. */
export function validatePurchaseOrderStatus(value, field = 'status') {
  const details = [];
  if (!PURCHASE_ORDER_VALID_STATUSES.includes(value)) {
    push(details, field, `El estado debe ser uno de: ${PURCHASE_ORDER_VALID_STATUSES.join(', ')}`);
    throw validationError(details);
  }
  return value;
}

// Atributos técnicos o calculados que el cliente nunca puede enviar.
const INTERNAL_FIELDS = new Map([
  ['orderNumber', 'Campo técnico no modificable'],
  ['received', 'El acumulado recibido se calcula en el servidor'],
  ['receipts', 'Campo técnico no modificable'],
  ['idempotencyKey', 'La clave de idempotencia se envía solo en la cabecera Idempotency-Key'],
  ['originRef', 'La referencia de origen es generada por el servidor'],
  ['note', 'La nota solo corresponde a la recepción'],
  ['closureReason', 'El cierre se gestiona en su propio endpoint'],
  ['closureOutcome', 'Resultado calculado por el servidor'],
  ['cancellationReason', 'La cancelación se gestiona en su propio endpoint'],
  ['createdBy', 'Campo técnico no modificable'],
  ['updatedBy', 'Campo técnico no modificable'],
  ['confirmedBy', 'Campo técnico no modificable'],
  ['closedBy', 'Campo técnico no modificable'],
  ['cancelledBy', 'Campo técnico no modificable'],
  ['confirmedAt', 'Campo técnico no modificable'],
  ['closedAt', 'Campo técnico no modificable'],
  ['cancelledAt', 'Campo técnico no modificable'],
  ['createdAt', 'Campo técnico no modificable'],
  ['updatedAt', 'Campo técnico no modificable'],
  ['version', 'Campo técnico no modificable'],
  ['status', 'Los estados se cambian en sus propios endpoints'],
  ['id', 'Campo técnico no modificable'],
  ['_id', 'Campo técnico no modificable'],
  ['__v', 'Campo técnico no modificable']
]);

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

function rejectUnknown(source, allowed, details, { prefix = '', allowInternal = [] } = {}) {
  for (const key of Object.keys(source).sort()) {
    const field = prefix ? `${prefix}.${key}` : key;
    if (INTERNAL_FIELDS.has(key) && !allowInternal.includes(key)) {
      push(details, field, INTERNAL_FIELDS.get(key));
      continue;
    }
    if (!allowed.includes(key)) {
      push(details, field, 'Campo desconocido');
    }
  }
}

function rejectInternal(source, details, { prefix = '', allowInternal = [] } = {}) {
  for (const key of Object.keys(source).sort()) {
    if (!INTERNAL_FIELDS.has(key) || allowInternal.includes(key)) continue;
    const field = prefix ? `${prefix}.${key}` : key;
    push(details, field, INTERNAL_FIELDS.get(key));
  }
}

function validateNote(value, details, field = 'note') {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    push(details, field, 'La nota debe ser una cadena de texto');
    return undefined;
  }
  const trimmed = value.trim();
  if (countCodePoints(trimmed) > MAX_NOTE_POINTS) {
    push(details, field, `La nota no puede superar ${MAX_NOTE_POINTS} puntos de código Unicode`);
    return undefined;
  }
  return trimmed;
}

function validateItems(value, details) {
  if (!Array.isArray(value) || value.length === 0) {
    push(details, 'items', 'El pedido debe tener al menos un producto');
    return undefined;
  }

  const seen = new Set();
  const items = [];
  value.forEach((raw, index) => {
    const prefix = `items[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      push(details, prefix, 'Cada ítem debe ser un objeto');
      return;
    }
    rejectInternal(raw, details, { prefix });
    for (const key of Object.keys(raw).sort()) {
      if (!['productId', 'quantity'].includes(key) && !INTERNAL_FIELDS.has(key)) {
        push(details, `${prefix}.${key}`, 'Campo desconocido');
      }
    }

    const productId = validateObjectId(raw.productId, `${prefix}.productId`, details);
    const quantity = validateSafeCount(raw.quantity, `${prefix}.quantity`, details, { min: 1 });

    if (productId) {
      const normalized = productId.toLowerCase();
      if (seen.has(normalized)) {
        push(details, `${prefix}.productId`, 'No se permiten productos duplicados en el pedido');
      }
      seen.add(normalized);
    }

    if (productId && quantity !== undefined) {
      items.push({ productId, quantity });
    }
  });

  return items.length > 0 ? items : undefined;
}

/**
 * DTO de creación: `draft` with supplier + productos y cantidades solicitadas.
 * No acepta `received`, `receipts`, `orderNumber`, `status` ni auditoría.
 */
export function validatePurchaseOrderCreate(body) {
  const source = asObject(body);
  const details = [];
  rejectUnknown(source, ['supplierId', 'items'], details);
  rejectInternal(source, details);

  const supplierId = validateObjectId(source.supplierId, 'supplierId', details);
  const items = validateItems(source.items, details);

  if (details.length) throw validationError(details);
  return { supplierId, items };
}

/**
 * DTO de edición: misma composición que el alta, con `version` obligatoria
 * para control optimista. La semántica de estados se valida en P4/P5.
 */
export function validatePurchaseOrderUpdate(body) {
  const source = asObject(body);
  const details = [];
  rejectUnknown(source, ['supplierId', 'items', 'version'], details, {
    allowInternal: ['version']
  });
  rejectInternal(source, details, { allowInternal: ['version'] });

  const supplierId = validateObjectId(source.supplierId, 'supplierId', details);
  const items = validateItems(source.items, details);
  const version = validateSafeCount(source.version, 'version', details, { min: 1 });

  if (details.length) throw validationError(details);
  return { supplierId, items, version };
}

/**
 * DTO de recepción: solo líneas con cantidades recibidas y `note` opcional.
 *
 * La `Idempotency-Key` se valida aparte desde la cabecera; `originRef` lo
 * genera el servidor en P5. El DTO normalizado NO contiene ninguno de los dos,
 * de modo que la huella canónica futura no dependa de datos manipulables.
 * No se ejecuta ninguna escritura ni se acumula `received`.
 */
export function validatePurchaseOrderReceive(body) {
  const source = asObject(body);
  const details = [];
  const internalAllowed = ['note'];
  rejectUnknown(source, ['items', 'note'], details, { allowInternal: internalAllowed });
  rejectInternal(source, details, { allowInternal: internalAllowed });

  if (!Array.isArray(source.items) || source.items.length === 0) {
    push(details, 'items', 'La recepción debe tener al menos una línea');
  }

  const seen = new Set();
  const items = [];
  (Array.isArray(source.items) ? source.items : []).forEach((raw, index) => {
    const prefix = `items[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      push(details, prefix, 'Cada línea debe ser un objeto');
      return;
    }
    rejectInternal(raw, details, { prefix });
    for (const key of Object.keys(raw).sort()) {
      if (!['productId', 'quantity'].includes(key) && !INTERNAL_FIELDS.has(key)) {
        push(details, `${prefix}.${key}`, 'Campo desconocido');
      }
    }

    const productId = validateObjectId(raw.productId, `${prefix}.productId`, details);
    const quantity = validateSafeCount(raw.quantity, `${prefix}.quantity`, details, { min: 1 });

    if (productId) {
      const normalized = productId.toLowerCase();
      if (seen.has(normalized)) {
        push(details, `${prefix}.productId`, 'No se permiten productos duplicados en una recepción');
      }
      seen.add(normalized);
    }
    if (productId && quantity !== undefined) {
      items.push({ productId, quantity });
    }
  });

  const note = validateNote(source.note, details);

  if (details.length) throw validationError(details);
  return { items, ...(note !== undefined ? { note } : {}) };
}

function validateRequiredReason(value, details, field = 'reason') {
  const reason = validateNote(value, details, field);
  if (details.some((detail) => detail.field === field)) return undefined;
  if (reason === undefined) {
    push(details, field, 'El motivo es obligatorio');
    return undefined;
  }
  if (reason.length === 0) {
    push(details, field, 'El motivo no puede estar vacío');
    return undefined;
  }
  return reason;
}

/**
 * DTO de cierre administrativo: solo el motivo. `closureOutcome` es derivado
 * y nunca se acepta del cliente; se calcula en el servicio por producto.
 */
export function validatePurchaseOrderClose(body) {
  const source = asObject(body);
  const details = [];
  rejectUnknown(source, ['reason'], details);
  rejectInternal(source, details);

  const reason = validateRequiredReason(source.reason, details);
  if (details.length) throw validationError(details);
  return { reason };
}

/**
 * DTO de cancelación: motivo opcional (04:22 solo lo exige al cerrar). Se
 * rechazan derivados y caminos técnicos; la auditoría la fija el servidor.
 */
export function validatePurchaseOrderCancel(body = {}) {
  const source = asObject(body ?? {});
  const details = [];
  rejectUnknown(source, ['reason'], details);
  rejectInternal(source, details);

  const reason = validateNote(source.reason, details, 'reason');
  if (details.length) throw validationError(details);
  return reason === undefined ? {} : { reason };
}

/** Identificador de ruta: los IDs malformados son 400, no 404. */
export function validatePurchaseOrderObjectId(value, field = 'id') {
  const details = [];
  const id = validateObjectId(value, field, details);
  if (details.length) throw validationError(details);
  return id;
}

function parsePositiveQueryInteger(value, field, details, { fallback, min, max }) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    push(details, field, `Debe ser un entero entre ${min} y ${max}`);
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    push(details, field, `Debe ser un entero entre ${min} y ${max}`);
    return undefined;
  }
  return parsed;
}

/**
 * Filtros previstos por los índices del diseño y paginación acotada.
 * No se aceptan campos técnicos ni opciones de consulta arbitrarias.
 */
export function validatePurchaseOrderListQuery(query = {}) {
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const details = [];
  rejectUnknown(source, ['supplierId', 'status', 'page', 'limit'], details, {
    allowInternal: ['status']
  });

  const supplierId = source.supplierId === undefined
    ? undefined
    : validateObjectId(source.supplierId, 'supplierId', details);

  let status;
  if (source.status !== undefined) {
    if (PURCHASE_ORDER_VALID_STATUSES.includes(source.status)) {
      status = source.status;
    } else {
      push(details, 'status', `El estado debe ser uno de: ${PURCHASE_ORDER_VALID_STATUSES.join(', ')}`);
    }
  }

  const page = parsePositiveQueryInteger(source.page, 'page', details, {
    fallback: 1,
    min: 1,
    max: 100000
  });
  const limit = parsePositiveQueryInteger(source.limit, 'limit', details, {
    fallback: 20,
    min: 1,
    max: 100
  });

  if (details.length) throw validationError(details);
  return { supplierId, status, page, limit, skip: (page - 1) * limit };
}
