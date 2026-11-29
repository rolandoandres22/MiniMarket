import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { validateIdempotencyKey } from './inventory.validator.js';
import { validateObjectId, validateSafeCount } from './product.validator.js';

const MAX_NOTE_POINTS = 500;

/**
 * La clave de idempotencia NO es un campo del cuerpo: se valida aparte, desde
 * la cabecera `Idempotency-Key`, reutilizando el contrato ya aprobado de 05.
 * El resultado de esta función es interno; nunca debe registrarse en logs.
 *
 * @param {string} value Valor crudo de la cabecera `Idempotency-Key`.
 * @returns {string} Clave validada, sin transformación.
 * @throws {HttpError} Si la cabecera falta, se repite o no cumple el formato.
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

/**
 * Utilidad pura para filtros/consultas futuras; no cambia el estado de nada.
 * Comprueba que el valor figure entre los estados permitidos del pedido.
 *
 * @param {string} value Estado recibido en la consulta.
 * @param {string} [field='status'] Nombre del campo para el mensaje de error.
 * @returns {string} El mismo estado, ya validado.
 * @throws {HttpError} Si el estado no está entre los permitidos.
 */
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

/**
 * Exige que el cuerpo sea un objeto JSON, ni arreglo ni `null`.
 *
 * @param {*} body Cuerpo crudo recibido por el controlador.
 * @returns {Object} El mismo cuerpo ya comprobado.
 * @throws {HttpError} Si el cuerpo no es un objeto.
 */
function asObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
  }
  return body;
}

/**
 * Comprueba si una clave es propia del objeto, sin mirar su prototipo.
 *
 * @param {Object} object Objeto a inspeccionar.
 * @param {string} key Clave buscada.
 * @returns {boolean} `true` si la clave pertenece directamente al objeto.
 */
function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/**
 * Agrega un error de campo al arreglo de detalles de validación.
 *
 * @param {Array} details Lista de errores acumulados.
 * @param {string} field Ruta del campo inválido.
 * @param {string} message Mensaje de error ya definido en el validador.
 * @returns {void}
 */
function push(details, field, message) {
  details.push(fieldError(field, message));
}

/**
 * Detecta claves no permitidas y campos técnicos vedados al cliente.
 * `allowInternal` habilita excepciones controladas, como `version`.
 *
 * @param {Object} source Objeto del cuerpo a revisar.
 * @param {string[]} allowed Nombres de campo aceptados.
 * @param {Array} details Lista de errores acumulados.
 * @param {Object} [options] Ajustes para objetos anidados.
 * @param {string} [options.prefix=''] Prefijo de la ruta del campo.
 * @param {string[]} [options.allowInternal=[]] Campos técnicos permitidos.
 * @returns {void}
 */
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

/**
 * Marca como inválidos los campos calculados o de auditoría del servidor.
 * A diferencia de `rejectUnknown`, solo revisa la tabla de campos internos.
 *
 * @param {Object} source Objeto del cuerpo a revisar.
 * @param {Array} details Lista de errores acumulados.
 * @param {Object} [options] Ajustes para objetos anidados.
 * @param {string} [options.prefix=''] Prefijo de la ruta del campo.
 * @param {string[]} [options.allowInternal=[]] Campos técnicos permitidos.
 * @returns {void}
 */
function rejectInternal(source, details, { prefix = '', allowInternal = [] } = {}) {
  for (const key of Object.keys(source).sort()) {
    if (!INTERNAL_FIELDS.has(key) || allowInternal.includes(key)) continue;
    const field = prefix ? `${prefix}.${key}` : key;
    push(details, field, INTERNAL_FIELDS.get(key));
  }
}

/**
 * Normaliza una nota opcional recortando espacios y limitando su longitud.
 * El valor ausente se deja pasar; un tipo distinto de cadena se reporta.
 *
 * @param {*} value Nota cruda recibida en el cuerpo.
 * @param {Array} details Lista de errores acumulados.
 * @param {string} [field='note'] Nombre del campo para los mensajes.
 * @returns {string|undefined} Nota recortada o `undefined` si no es válida.
 */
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

/**
 * Valida las líneas solicitadas de un pedido y devuelve solo las completas.
 * Rechaza el arreglo vacío, los objetos inválidos, los campos desconocidos,
 * los productos repetidos y las cantidades fuera de rango.
 *
 * @param {*} value Valor crudo de `items`.
 * @param {Array} details Lista de errores acumulados.
 * @returns {Array<{productId: string, quantity: number}>|undefined} Líneas
 *   normalizadas, o `undefined` si no hay ninguna válida.
 */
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
 *
 * @param {Object} body Cuerpo del pedido a crear.
 * @returns {{supplierId: string, items: Array}} Proveedor y líneas solicitadas.
 * @throws {HttpError} Si el cuerpo tiene caminos inválidos o faltan datos.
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
 *
 * @param {Object} body Cuerpo del pedido a editar.
 * @returns {{supplierId: string, items: Array, version: number}} Datos
 *   normalizados junto con la versión esperada.
 * @throws {HttpError} Si falta la versión o hay campos inválidos.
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
 *
 * @param {Object} body Cuerpo de la recepción a validar.
 * @returns {{items: Array, note?: string}} Líneas recibidas y nota opcional.
 * @throws {HttpError} Si las líneas o la nota no cumplen el contrato.
 */
export function validatePurchaseOrderReceive(body) {
  const source = asObject(body);
  const details = [];
  // IMPORTANTE: La huella de la recepción no debe depender de campos
  // manipulables: la clave viaja en la cabecera y `originRef` lo genera el servidor.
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

/**
 * Exige un motivo no vacío para el cierre, apoyándose en la nota común.
 * Si la nota ya falló, no agrega un segundo error para el mismo campo.
 *
 * @param {*} value Motivo crudo del cuerpo.
 * @param {Array} details Lista de errores acumulados.
 * @param {string} [field='reason'] Nombre del campo para los mensajes.
 * @returns {string|undefined} Motivo recortado o `undefined` si no es válido.
 */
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
 *
 * @param {Object} body Cuerpo del cierre administrativo.
 * @returns {{reason: string}} Motivo obligatorio ya normalizado.
 * @throws {HttpError} Si el motivo falta, está vacío o hay caminos extraños.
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
 *
 * @param {Object} [body={}] Cuerpo de la cancelación; puede venir vacío.
 * @returns {Object} `{ reason }` si se informó, o `{}` si no hay motivo.
 * @throws {HttpError} Si el motivo no es cadena o aparecen campos no permitidos.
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

/**
 * Identificador de ruta: los IDs malformados son 400, no 404.
 * Centraliza el formato para que todas las rutas de pedidos coincidan.
 *
 * @param {string} value Identificador recibido en `req.params`.
 * @param {string} [field='id'] Nombre del campo para el mensaje de error.
 * @returns {string} ObjectId validado.
 * @throws {HttpError} Si el identificador no tiene formato válido.
 */
export function validatePurchaseOrderObjectId(value, field = 'id') {
  const details = [];
  const id = validateObjectId(value, field, details);
  if (details.length) throw validationError(details);
  return id;
}

/**
 * Convierte un entero decimal de la query en número seguro dentro de un rango.
 * El valor ausente usa `fallback`; el inválido se registra en `details`.
 *
 * @param {*} value Valor crudo del parámetro de consulta.
 * @param {string} field Nombre del parámetro para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @param {Object} options Reglas de conversión.
 * @param {number} options.fallback Valor usado si el parámetro no viene.
 * @param {number} options.min Mínimo aceptado.
 * @param {number} options.max Máximo aceptado.
 * @returns {number|undefined} Entero validado, fallback o `undefined` si falló.
 */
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
 *
 * @param {Object} [query={}] Parámetros crudos de la query de listado.
 * @returns {{supplierId: string|undefined, status: string|undefined,
 *   page: number, limit: number, skip: number}} Filtros y paginación listos
 *   para la consulta; `skip` se deriva de `page` y `limit`.
 * @throws {HttpError} Si hay filtros desconocidos o valores fuera de rango.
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
