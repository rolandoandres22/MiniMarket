import { fieldError, validationError } from '../utils/httpError.js';
import {
  countCodePoints,
  isValidBarcode,
  normalizeBarcode,
  normalizeProductText
} from '../utils/productNormalize.js';
import { parseProfitPercentage } from '../utils/productPercentage.js';
import { calculatePriceFromPercentage } from '../utils/productPricing.js';

const MAX_NAME_POINTS = 150;
const MAX_DESCRIPTION_POINTS = 500;
const MAX_COUNT = 999999999;
const PRICING_MODES = ['CALCULATED', 'MANUAL'];

const PROTECTED_FIELD_MESSAGES = {
  stock: 'El stock solo se informa en el alta de productos',
  isActive: 'El estado solo se cambia mediante PATCH /api/products/:id/status',
  barcodeNormalized: 'Campo técnico no modificable',
  profitPercentageScaled: 'Campo técnico no modificable',
  pendingOrderGuardRevision: 'Campo técnico no modificable',
  stockRevision: 'Campo técnico no modificable',
  priceRevision: 'Campo técnico no modificable',
  version: 'Campo técnico no modificable',
  createdAt: 'Campo técnico no modificable',
  updatedAt: 'Campo técnico no modificable',
  id: 'Campo técnico no modificable',
  _id: 'Campo técnico no modificable',
  __v: 'Campo técnico no modificable'
};

/**
 * Acumula un error por campo en la lista de detalles de validación.
 *
 * @param {Array} details Lista de errores.
 * @param {string} field Campo implicado.
 * @param {string} message Mensaje del error.
 * @returns {void}
 */
function push(details, field, message) {
  details.push(fieldError(field, message));
}

/**
 * Comprueba que la clave exista como propiedad propia y no provenga del
 * prototipo; distingue "no enviada" de "enviada con valor nulo".
 *
 * @param {Object} source Objeto a inspeccionar.
 * @param {string} key Clave buscada.
 * @returns {boolean} `true` si la clave es propia del objeto.
 */
function hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source, key);
}

/**
 * Normaliza y valida el nombre comercial: exige texto, lo recorta y mide su
 * longitud en puntos de código Unicode.
 *
 * @param {unknown} value Nombre recibido.
 * @param {Array} [details] Lista donde se acumulan los errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {string|undefined} El nombre normalizado o `undefined` si es inválido.
 */
export function validateProductName(value, details = [], field = 'name') {
  if (typeof value !== 'string') {
    push(details, field, 'El nombre es obligatorio y debe ser una cadena de texto');
    return undefined;
  }

  const trimmed = normalizeProductText(value);
  const length = countCodePoints(trimmed);
  if (length < 1 || length > MAX_NAME_POINTS) {
    push(details, field, `El nombre debe tener entre 1 y ${MAX_NAME_POINTS} puntos de código Unicode`);
    return undefined;
  }

  return trimmed;
}

/**
 * Normaliza y valida la descripción: admite cadena vacía, recorta espacios y
 * limita la longitud en puntos de código.
 *
 * @param {unknown} value Descripción recibida.
 * @param {Array} [details] Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {string|undefined} La descripción normalizada o `undefined` si es inválida.
 */
export function validateProductDescription(value, details = [], field = 'description') {
  if (typeof value !== 'string') {
    push(details, field, 'La descripción debe ser una cadena de texto');
    return undefined;
  }

  const trimmed = normalizeProductText(value);
  if (countCodePoints(trimmed) > MAX_DESCRIPTION_POINTS) {
    push(details, field, `La descripción no puede superar ${MAX_DESCRIPTION_POINTS} puntos de código Unicode`);
    return undefined;
  }

  return trimmed;
}

/**
 * Verifica que un número sea un entero seguro dentro del rango indicado; se
 * reutiliza para cantidades, importes y números de versión.
 *
 * @param {unknown} value Valor a comprobar.
 * @param {string} field Campo para el detalle de error.
 * @param {Array} [details] Lista de errores.
 * @param {number} [min=0] Límite inferior.
 * @param {number} [max=999999999] Límite superior.
 * @returns {number|undefined} El valor válido o `undefined` si falló.
 */
export function validateSafeCount(value, field, details = [], { min = 0, max = MAX_COUNT } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    push(details, field, `Debe ser un entero seguro entre ${min} y ${max}`);
    return undefined;
  }

  return value;
}

/**
 * Valida el saldo inicial de stock del alta, con mínimo cero; las variaciones
 * posteriores corresponden a los movimientos de inventario.
 *
 * @param {unknown} value Stock recibido.
 * @param {Array} [details] Lista de errores.
 * @returns {number|undefined} El stock válido o `undefined` si es inválido.
 */
export function validateStock(value, details = []) {
  return validateSafeCount(value, 'stock', details);
}

/**
 * Valida el umbral de reposición como entero seguro no negativo, sin exigir
 * que sea menor o igual al stock.
 *
 * @param {unknown} value Umbral recibido.
 * @param {Array} [details] Lista de errores.
 * @returns {number|undefined} El umbral válido o `undefined` si es inválido.
 */
export function validateMinStock(value, details = []) {
  return validateSafeCount(value, 'minStock', details);
}

// IMPORTANTE: los importes se manipulan como centavos enteros (ADR-004).
// Así se evitan artefactos de punto flotante al calcular precios en ARS con dos decimales.
/**
 * Valida un importe monetario como entero seguro dentro del rango permitido,
 * sin convertir decimales ni cadenas.
 *
 * @param {unknown} value Importe en centavos.
 * @param {string} field Campo para el detalle de error.
 * @param {Array} [details] Lista de errores.
 * @returns {number|undefined} Los centavos válidos o `undefined` si falló.
 */
export function validateCents(value, field, details = []) {
  return validateSafeCount(value, field, details);
}

/**
 * Validadores puros de precios (ADR-004 y ADR-035). No escriben documentos,
 * no incrementan `version` y no modifican los objetos recibidos: devuelven un
 * DTO nuevo o lanzan `400 VALIDATION_ERROR` con el sobre de ADR-008.
 *
 * Se usan en el alta, en la edición sin cambio de modalidad y en las
 * transiciones entre `CALCULATED` y `MANUAL`; los detalles se acumulan por campo.
 */

/**
 * Comprueba que la modalidad de precio sea una de las dos admitidas por el
 * catálogo.
 *
 * @param {unknown} value Modalidad recibida.
 * @param {Array} [details] Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {string|undefined} La modalidad válida o `undefined` si no se admite.
 */
export function validatePricingMode(value, details = [], field = 'pricingMode') {
  if (!PRICING_MODES.includes(value)) {
    push(details, field, 'La modalidad debe ser CALCULATED o MANUAL');
    return undefined;
  }
  return value;
}

/**
 * Exige un porcentaje numérico en `CALCULATED` y delega en el conversor exacto
 * el rango y los dos decimales como máximo.
 *
 * @param {unknown} value Porcentaje recibido.
 * @param {Array} [details] Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {number|undefined} El porcentaje válido o `undefined` si falló.
 */
export function validateProfitPercentage(value, details = [], field = 'profitPercentage') {
  if (value === undefined || value === null) {
    push(details, field, 'El porcentaje es obligatorio y debe ser un número JSON en CALCULATED');
    return undefined;
  }

  parseProfitPercentage(value, field, details);
  return typeof value === 'number' ? value : undefined;
}

/**
 * Comprueba que el porcentaje sea `null` o esté ausente, como exige la
 * modalidad manual.
 *
 * @param {unknown} value Porcentaje recibido.
 * @param {Array} details Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {null|undefined} `null` si está ausente o es nulo; `undefined` si tiene otro valor.
 */
function validateNullProfitPercentage(value, details, field = 'profitPercentage') {
  if (value === undefined || value === null) {
    return null;
  }
  push(details, field, 'El porcentaje debe ser null en MANUAL');
  return undefined;
}

/**
 * Exige costo en `CALCULATED` y lo valida como importe en centavos.
 *
 * @param {unknown} value Costo recibido.
 * @param {Array} details Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {number|undefined} El costo válido o `undefined` si falta o es inválido.
 */
function validateRequiredCost(value, details, field = 'costPriceCents') {
  if (value === undefined || value === null) {
    push(details, field, 'El costo es obligatorio en CALCULATED');
    return undefined;
  }
  return validateCents(value, field, details);
}

/**
 * Acepta costo ausente o `null` en `MANUAL` y, si se informa, lo valida como
 * importe en centavos.
 *
 * @param {unknown} value Costo recibido.
 * @param {Array} details Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {number|null|undefined} El costo, `null` si no se informó o `undefined` si es inválido.
 */
function validateOptionalCost(value, details, field = 'costPriceCents') {
  if (value === undefined || value === null) {
    return null;
  }
  return validateCents(value, field, details);
}

/**
 * Compone el DTO de precios calculados a partir del costo y el porcentaje ya
 * validados, obteniendo el precio de venta en el servidor.
 *
 * @param {number|undefined} costPriceCents Costo validado.
 * @param {number|undefined} profitPercentage Porcentaje validado.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO calculado o `undefined` si falta información o hay errores.
 */
function calculatedPricing(costPriceCents, profitPercentage, details) {
  if (costPriceCents === undefined || profitPercentage === undefined || details.length > 0) {
    return undefined;
  }

  const salePriceCents = calculatePriceFromPercentage(costPriceCents, profitPercentage, details);
  if (salePriceCents === undefined) {
    return undefined;
  }

  return { pricingMode: 'CALCULATED', costPriceCents, profitPercentage, salePriceCents };
}

/**
 * Valida el alta en modalidad calculada: prohíbe `salePriceCents` del cliente
 * y exige costo y porcentaje.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO de precios o `undefined` si hay errores.
 */
function createCalculated(source, details) {
  if (hasOwn(source, 'salePriceCents')) {
    push(details, 'salePriceCents', 'El precio lo calcula el servidor en CALCULATED');
  }

  const costPriceCents = validateRequiredCost(source.costPriceCents, details);
  const profitPercentage = validateProfitPercentage(source.profitPercentage, details);
  return calculatedPricing(costPriceCents, profitPercentage, details);
}

/**
 * Valida el alta en modalidad manual: exige precio fijado por el cliente,
 * porcentaje `null` y costo opcional.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO de precios o `undefined` si hay errores.
 */
function createManual(source, details) {
  const salePriceCents = validateCents(source.salePriceCents, 'salePriceCents', details);
  const profitPercentage = validateNullProfitPercentage(source.profitPercentage, details);
  const costPriceCents = validateOptionalCost(source.costPriceCents, details);

  if (
    salePriceCents === undefined ||
    profitPercentage === undefined ||
    costPriceCents === undefined
  ) {
    return undefined;
  }

  return { pricingMode: 'MANUAL', costPriceCents, profitPercentage, salePriceCents };
}

/**
 * Valida el bloque de precios del alta y elige la rama según `pricingMode`.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO de precios listo para persistir.
 * @throws {validationError} Si la modalidad o los campos de esa modalidad son inválidos.
 */
export function validatePricingForCreate(body) {
  const details = [];
  const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const mode = validatePricingMode(source.pricingMode, details);

  if (mode === undefined) {
    throw validationError(details);
  }

  const pricing = mode === 'CALCULATED'
    ? createCalculated(source, details)
    : createManual(source, details);

  if (pricing === undefined || details.length > 0) {
    throw validationError(details);
  }

  return pricing;
}

/**
 * Recalcula el precio de un producto ya calculado, tomando del estado actual
 * los campos que el parche no envía; rechaza `salePriceCents` del cliente.
 *
 * @param {Object} current Estado persistido del producto.
 * @param {Object} source Parche recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO recalculado o `undefined` si hay errores.
 */
function recalculateCalculated(current, source, details) {
  if (hasOwn(source, 'salePriceCents')) {
    push(details, 'salePriceCents', 'El precio lo calcula el servidor en CALCULATED');
  }

  const costPriceCents = hasOwn(source, 'costPriceCents')
    ? validateRequiredCost(source.costPriceCents, details)
    : validateRequiredCost(current.costPriceCents, details);
  const profitPercentage = hasOwn(source, 'profitPercentage')
    ? validateProfitPercentage(source.profitPercentage, details)
    : validateProfitPercentage(current.profitPercentage, details);

  return calculatedPricing(costPriceCents, profitPercentage, details);
}

/**
 * Aplica un parche sobre un producto manual conservando costo y precio actuales
 * cuando no se envían, y exigiendo que el porcentaje siga siendo `null`.
 *
 * @param {Object} current Estado persistido del producto.
 * @param {Object} source Parche recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO resultante o `undefined` si hay errores.
 */
function applyManual(current, source, details) {
  const costPriceCents = hasOwn(source, 'costPriceCents')
    ? validateOptionalCost(source.costPriceCents, details)
    : validateOptionalCost(current.costPriceCents, details);
  const salePriceCents = hasOwn(source, 'salePriceCents')
    ? validateCents(source.salePriceCents, 'salePriceCents', details)
    : validateCents(current.salePriceCents, 'salePriceCents', details);

  let profitPercentage = null;
  if (hasOwn(source, 'profitPercentage')) {
    profitPercentage = validateNullProfitPercentage(source.profitPercentage, details);
  } else if (current.profitPercentage !== null && current.profitPercentage !== undefined) {
    push(details, 'profitPercentage', 'El porcentaje debe ser null en MANUAL');
  }

  if (
    costPriceCents === undefined ||
    salePriceCents === undefined ||
    profitPercentage === undefined
  ) {
    return undefined;
  }

  return { pricingMode: 'MANUAL', costPriceCents, profitPercentage, salePriceCents };
}

/**
 * Valida la transición a modalidad manual: exige `salePriceCents` explícito
 * y deja el porcentaje en `null`.
 *
 * @param {Object} current Estado persistido del producto.
 * @param {Object} source Parche recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO manual o `undefined` si hay errores.
 */
function toManual(current, source, details) {
  let salePriceCents;
  if (hasOwn(source, 'salePriceCents')) {
    salePriceCents = validateCents(source.salePriceCents, 'salePriceCents', details);
  } else {
    push(details, 'salePriceCents', 'La transición a MANUAL exige salePriceCents explícito');
  }

  const costPriceCents = hasOwn(source, 'costPriceCents')
    ? validateOptionalCost(source.costPriceCents, details)
    : validateOptionalCost(current.costPriceCents, details);
  const profitPercentage = hasOwn(source, 'profitPercentage')
    ? validateNullProfitPercentage(source.profitPercentage, details)
    : null;

  if (
    salePriceCents === undefined ||
    costPriceCents === undefined ||
    profitPercentage === undefined
  ) {
    return undefined;
  }

  return { pricingMode: 'MANUAL', costPriceCents, profitPercentage, salePriceCents };
}

/**
 * Valida la transición a modalidad calculada: exige costo y porcentaje
 * explícitos y prohíbe que el cliente fije el precio.
 *
 * @param {Object} current Estado persistido del producto.
 * @param {Object} source Parche recibido.
 * @param {Array} details Lista de errores.
 * @returns {Object|undefined} DTO calculado o `undefined` si hay errores.
 */
function toCalculated(current, source, details) {
  if (hasOwn(source, 'salePriceCents')) {
    push(details, 'salePriceCents', 'El precio lo calcula el servidor en CALCULATED');
  }

  let costPriceCents;
  if (hasOwn(source, 'costPriceCents')) {
    costPriceCents = validateRequiredCost(source.costPriceCents, details);
  } else {
    push(details, 'costPriceCents', 'La transición a CALCULATED exige costPriceCents explícito');
  }

  let profitPercentage;
  if (hasOwn(source, 'profitPercentage')) {
    profitPercentage = validateProfitPercentage(source.profitPercentage, details);
  } else {
    push(details, 'profitPercentage', 'La transición a CALCULATED exige profitPercentage explícito');
  }

  return calculatedPricing(costPriceCents, profitPercentage, details);
}

/**
 * Valida un parche de precios contra la modalidad vigente y resuelve si se
 * recalcula, se mantiene manual o se cambia de modalidad.
 *
 * @param {Object} current Estado persistido del producto.
 * @param {Object} patch Parche recibido.
 * @returns {Object} DTO de precios resultante.
 * @throws {validationError} Si el estado actual es inválido, la modalidad no se admite o los campos fallan.
 */
export function validatePricingForUpdate(current, patch) {
  const details = [];
  const state = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  const source = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};

  if (!PRICING_MODES.includes(state.pricingMode)) {
    push(details, 'pricingMode', 'El estado actual debe tener una modalidad válida');
    throw validationError(details);
  }

  const currentMode = state.pricingMode;
  const targetMode = hasOwn(source, 'pricingMode')
    ? validatePricingMode(source.pricingMode, details)
    : currentMode;

  if (targetMode === undefined) {
    throw validationError(details);
  }

  let pricing;
  if (targetMode === currentMode) {
    pricing = targetMode === 'CALCULATED'
      ? recalculateCalculated(state, source, details)
      : applyManual(state, source, details);
  } else if (currentMode === 'CALCULATED') {
    pricing = toManual(state, source, details);
  } else {
    pricing = toCalculated(state, source, details);
  }

  if (pricing === undefined || details.length > 0) {
    throw validationError(details);
  }

  return pricing;
}

// IMPORTANTE: el valor se normaliza antes de validarse (ADR-030 y ADR-037).
// Sin esa normalización, un mismo código con otro caso o composición Unicode
// dejaría de reconocerse como el identificador del producto.
/**
 * Acepta `null`/ausencia como "sin código" y, si se informa, normaliza y
 * verifica el formato del barcode antes de devolverlo.
 *
 * @param {unknown} value Código recibido.
 * @param {Array} [details] Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {string|null|undefined} Código normalizado, `null` si no hay, o `undefined` si es inválido.
 */
export function validateBarcode(value, details = [], field = 'barcode') {
  // ADR-037: ausencia y null son el mismo estado "sin código"; la cadena vacía
  // y los tipos inválidos siguen siendo rechazados por el formato de ADR-030.
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== 'string') {
    push(details, field, 'El barcode debe ser una cadena de texto o null');
    return undefined;
  }

  const normalized = normalizeBarcode(value);
  if (!isValidBarcode(normalized)) {
    push(details, field, 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo');
    return undefined;
  }

  return normalized;
}

// IMPORTANTE: `expectedVersion` es el control optimista del PATCH (ADR-004).
// Solo con un entero positivo el servicio puede comparar la versión esperada
// con la persistida y rechazar escrituras sobre datos obsoletos.
/**
 * Valida la versión esperada del parche como entero seguro mayor o igual a uno.
 *
 * @param {unknown} value Versión recibida.
 * @param {Array} [details] Lista de errores.
 * @param {string} [field] Nombre del campo para el detalle.
 * @returns {number|undefined} La versión válida o `undefined` si falló.
 */
export function validateExpectedVersion(value, details = [], field = 'expectedVersion') {
  return validateSafeCount(value, field, details, { min: 1 });
}

// IMPORTANTE: revisiones, `version` y timestamps son campos técnicos (ADR-002, ADR-004 y ADR-033).
// Aceptarlos del cliente permitiría forzar el control de concurrencia o falsear auditorías.
/**
 * Rechaza las claves no permitidas, con mensajes específicos para campos
 * protegidos como `stock`, `isActive` y los campos técnicos.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {string[]} allowed Campos admitidos en esta operación.
 * @param {Array} details Lista de errores.
 * @param {string} message Mensaje por defecto para campos desconocidos.
 * @returns {void}
 */
export function rejectProductFields(source, allowed, details, message) {
  for (const key of Object.keys(source)) {
    if (allowed.includes(key)) {
      continue;
    }

    push(details, key, PROTECTED_FIELD_MESSAGES[key] || message);
  }
}

/**
 * DTO base de alta de ADR-036. Devuelve los cuatro campos comerciales con sus
 * defaults; no valida precios, barcode ni relaciones, que se componen en el
 * validador integral del siguiente incremento.
 *
 * Aplica cero en `stock` y `minStock` y cadena vacía en `description` cuando se
 * omiten; los errores se acumulan y se lanzan en un solo sobre.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO base con `name`, `description`, `stock` y `minStock`.
 * @throws {validationError} Si alguno de los campos comerciales es inválido.
 */
export function validateCreateProductBase(body) {
  const details = [];
  const source = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

  const name = validateProductName(source.name, details);
  let description = '';
  if (source.description !== undefined) {
    description = validateProductDescription(source.description, details);
  }

  let stock = 0;
  if (source.stock !== undefined) {
    stock = validateStock(source.stock, details);
  }

  let minStock = 0;
  if (source.minStock !== undefined) {
    minStock = validateMinStock(source.minStock, details);
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return { name, description, stock, minStock };
}

/* Validadores integrales usados por `productService` (Incremento 3). */

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const CREATE_FIELDS = [
  'name',
  'description',
  'stock',
  'minStock',
  'barcode',
  'categoryId',
  'suppliers',
  'primarySupplier',
  'pricingMode',
  'costPriceCents',
  'profitPercentage',
  'salePriceCents',
  'isActive'
];

const PATCH_FIELDS = [
  'expectedVersion',
  'name',
  'description',
  'barcode',
  'categoryId',
  'suppliers',
  'primarySupplier',
  'pricingMode',
  'costPriceCents',
  'profitPercentage',
  'salePriceCents',
  'minStock'
];

const PRICING_FIELDS = ['pricingMode', 'costPriceCents', 'profitPercentage', 'salePriceCents'];

const STATUS_FIELDS = ['expectedVersion', 'isActive'];

/**
 * Devuelve el cuerpo como objeto cuando es un JSON objeto no arreglo; si no,
 * entrega un objeto vacío para que fallen los campos obligatorios.
 *
 * @param {unknown} value Cuerpo recibido.
 * @returns {Object} El cuerpo o `{}`.
 */
function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Verifica que el identificador sea una cadena hexadecimal de 24 caracteres,
 * sin comprobar que exista en la base de datos.
 *
 * @param {unknown} value Identificador recibido.
 * @param {string} field Campo para el detalle de error.
 * @param {Array} details Lista de errores.
 * @returns {string|undefined} El identificador válido o `undefined` si no cumple el formato.
 */
export function validateObjectId(value, field, details) {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    push(details, field, 'El identificador no tiene un formato válido');
    return undefined;
  }

  return value;
}

/**
 * Exige un booleano JSON y registra un error si el valor es de otro tipo.
 *
 * @param {unknown} value Valor recibido.
 * @param {string} field Campo para el detalle de error.
 * @param {Array} details Lista de errores.
 * @returns {boolean|undefined} El booleano o `undefined` si no lo es.
 */
export function validateBoolean(value, field, details) {
  if (typeof value !== 'boolean') {
    push(details, field, 'Debe ser un valor booleano');
    return undefined;
  }

  return value;
}

/**
 * Valida la lista de proveedores como arreglo de ObjectId, descarta duplicados
 * y devuelve los identificadores válidos en el orden recibido.
 *
 * @param {unknown} value Lista recibida.
 * @param {Array} details Lista de errores.
 * @returns {string[]|undefined} Identificadores únicos o `undefined` si no es arreglo.
 */
export function validateSupplierIds(value, details) {
  if (!Array.isArray(value)) {
    push(details, 'suppliers', 'La lista de proveedores debe ser un arreglo');
    return undefined;
  }

  const suppliers = [];
  const seen = new Set();
  for (const candidate of value) {
    const id = validateObjectId(candidate, 'suppliers', details);
    if (id === undefined) {
      continue;
    }
    if (seen.has(id)) {
      push(details, 'suppliers', 'No se permiten proveedores duplicados');
      continue;
    }
    seen.add(id);
    suppliers.push(id);
  }

  return suppliers;
}

/**
 * Valora el principal contra la lista final de proveedores: lo exige cuando
 * hay proveedores, lo fuerza a `null` cuando no los hay y comprueba que
 * pertenezca a la lista.
 *
 * @param {unknown} value Proveedor principal recibido.
 * @param {string[]} suppliers Lista de proveedores ya validada.
 * @param {Array} details Lista de errores.
 * @returns {string|null|undefined} El principal válido, `null` si no hay, o `undefined` si falló.
 */
export function normalizePrimarySupplier(value, suppliers, details) {
  if (value === undefined) {
    if (suppliers && suppliers.length > 0) {
      push(details, 'primarySupplier', 'Debe indicarse un proveedor principal');
    }
    return null;
  }

  if (value === null) {
    if (suppliers && suppliers.length > 0) {
      push(details, 'primarySupplier', 'El principal no puede ser null con proveedores');
    }
    return null;
  }

  const id = validateObjectId(value, 'primarySupplier', details);
  if (id !== undefined) {
    const supplierIds = (suppliers ?? []).map((supplierId) => String(supplierId));
    if (supplierIds.length === 0) {
      push(details, 'primarySupplier', 'Debe ser null cuando no hay proveedores');
    } else if (!supplierIds.includes(id)) {
      push(details, 'primarySupplier', 'El proveedor principal debe pertenecer a suppliers');
    }
  }

  return id;
}

/**
 * Reúne los errores de precios del alta en los detalles generales; los errores
 * que no traen detalles de validación se propagan sin alterarlos.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {Array} details Lista general de errores.
 * @returns {Object|undefined} DTO de precios o `undefined` si falló la validación.
 */
function collectPricingIssues(source, details) {
  try {
    return validatePricingForCreate(source);
  } catch (error) {
    if (!Array.isArray(error?.details)) {
      throw error;
    }
    details.push(...error.details);
    return undefined;
  }
}

/**
 * Valida el alta integral del producto: campos comerciales, barcode opcional,
 * categoría, proveedores, estado y precios, y fija `version` en uno.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO completo del producto a crear.
 * @throws {validationError} Si cualquier campo es inválido o no está permitido.
 */
export function validateCreateProduct(body) {
  const details = [];
  const source = asObject(body);
  rejectProductFields(source, CREATE_FIELDS, details, 'Campo desconocido');

  const name = validateProductName(source.name, details);
  const description = hasOwn(source, 'description')
    ? validateProductDescription(source.description, details)
    : '';
  const stock = hasOwn(source, 'stock') ? validateStock(source.stock, details) : 0;
  const minStock = hasOwn(source, 'minStock') ? validateMinStock(source.minStock, details) : 0;
  const barcode = validateBarcode(source.barcode, details);
  const categoryId = validateObjectId(source.categoryId, 'categoryId', details);
  const suppliers = hasOwn(source, 'suppliers') ? validateSupplierIds(source.suppliers, details) : [];
  const primarySupplier = normalizePrimarySupplier(source.primarySupplier, suppliers, details);
  const isActive = hasOwn(source, 'isActive')
    ? validateBoolean(source.isActive, 'isActive', details)
    : true;
  const pricing = collectPricingIssues(source, details);

  if (details.length > 0) {
    throw validationError(details);
  }

  return {
    name,
    description,
    stock,
    minStock,
    barcode,
    barcodeNormalized: barcode,
    categoryId,
    suppliers,
    primarySupplier,
    isActive,
    ...pricing,
    version: 1
  };
}

/**
 * Valida el parche comercial: exige `expectedVersion`, acepta solo campos
 * editables y copia los campos de precios sin validarlos en esta función.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} Versión esperada y cambios permitidos, incluidos los campos de precios.
 * @throws {validationError} Si hay campos prohibidos o valores inválidos.
 */
export function validateCommercialPatch(body) {
  const details = [];
  const source = asObject(body);
  rejectProductFields(source, PATCH_FIELDS, details, 'Campo desconocido');

  const expectedVersion = validateExpectedVersion(source.expectedVersion, details);
  const changes = {};

  if (hasOwn(source, 'name')) {
    changes.name = validateProductName(source.name, details);
  }
  if (hasOwn(source, 'description')) {
    changes.description = validateProductDescription(source.description, details);
  }
  if (hasOwn(source, 'barcode')) {
    changes.barcode = validateBarcode(source.barcode, details);
  }
  if (hasOwn(source, 'categoryId')) {
    changes.categoryId = validateObjectId(source.categoryId, 'categoryId', details);
  }
  if (hasOwn(source, 'suppliers')) {
    changes.suppliers = validateSupplierIds(source.suppliers, details);
  }
  if (hasOwn(source, 'primarySupplier')) {
    changes.primarySupplier = source.primarySupplier === null
      ? null
      : validateObjectId(source.primarySupplier, 'primarySupplier', details);
  }
  if (hasOwn(source, 'minStock')) {
    changes.minStock = validateMinStock(source.minStock, details);
  }
  for (const field of PRICING_FIELDS) {
    if (hasOwn(source, field)) {
      changes[field] = source[field];
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return { expectedVersion, changes };
}

/**
 * Valida el cambio de estado: solo admite `expectedVersion` e `isActive`.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} Versión esperada y estado solicitado.
 * @throws {validationError} Si faltan campos, hay campos extra o los valores son inválidos.
 */
export function validateStatusPatch(body) {
  const details = [];
  const source = asObject(body);
  rejectProductFields(source, STATUS_FIELDS, details, 'Campo desconocido');

  const expectedVersion = validateExpectedVersion(source.expectedVersion, details);
  const isActive = validateBoolean(source.isActive, 'isActive', details);

  if (details.length > 0) {
    throw validationError(details);
  }

  return { expectedVersion, isActive };
}
