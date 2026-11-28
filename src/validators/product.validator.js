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

function push(details, field, message) {
  details.push(fieldError(field, message));
}

function hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source, key);
}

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

export function validateSafeCount(value, field, details = [], { min = 0, max = MAX_COUNT } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    push(details, field, `Debe ser un entero seguro entre ${min} y ${max}`);
    return undefined;
  }

  return value;
}

export function validateStock(value, details = []) {
  return validateSafeCount(value, 'stock', details);
}

export function validateMinStock(value, details = []) {
  return validateSafeCount(value, 'minStock', details);
}

export function validateCents(value, field, details = []) {
  return validateSafeCount(value, field, details);
}

/**
 * Validadores puros de precios (ADR-004 y ADR-035). No escriben documentos,
 * no incrementan `version` y no modifican los objetos recibidos: devuelven un
 * DTO nuevo o lanzan `400 VALIDATION_ERROR` con el sobre de ADR-008.
 */

export function validatePricingMode(value, details = [], field = 'pricingMode') {
  if (!PRICING_MODES.includes(value)) {
    push(details, field, 'La modalidad debe ser CALCULATED o MANUAL');
    return undefined;
  }
  return value;
}

export function validateProfitPercentage(value, details = [], field = 'profitPercentage') {
  if (value === undefined || value === null) {
    push(details, field, 'El porcentaje es obligatorio y debe ser un número JSON en CALCULATED');
    return undefined;
  }

  parseProfitPercentage(value, field, details);
  return typeof value === 'number' ? value : undefined;
}

function validateNullProfitPercentage(value, details, field = 'profitPercentage') {
  if (value === undefined || value === null) {
    return null;
  }
  push(details, field, 'El porcentaje debe ser null en MANUAL');
  return undefined;
}

function validateRequiredCost(value, details, field = 'costPriceCents') {
  if (value === undefined || value === null) {
    push(details, field, 'El costo es obligatorio en CALCULATED');
    return undefined;
  }
  return validateCents(value, field, details);
}

function validateOptionalCost(value, details, field = 'costPriceCents') {
  if (value === undefined || value === null) {
    return null;
  }
  return validateCents(value, field, details);
}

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

function createCalculated(source, details) {
  if (hasOwn(source, 'salePriceCents')) {
    push(details, 'salePriceCents', 'El precio lo calcula el servidor en CALCULATED');
  }

  const costPriceCents = validateRequiredCost(source.costPriceCents, details);
  const profitPercentage = validateProfitPercentage(source.profitPercentage, details);
  return calculatedPricing(costPriceCents, profitPercentage, details);
}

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

export function validateBarcode(value, details = [], field = 'barcode') {
  if (typeof value !== 'string') {
    push(details, field, 'El barcode es obligatorio y debe ser una cadena de texto');
    return undefined;
  }

  const normalized = normalizeBarcode(value);
  if (!isValidBarcode(normalized)) {
    push(details, field, 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo');
    return undefined;
  }

  return normalized;
}

export function validateExpectedVersion(value, details = [], field = 'expectedVersion') {
  return validateSafeCount(value, field, details, { min: 1 });
}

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

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function validateObjectId(value, field, details) {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    push(details, field, 'El identificador no tiene un formato válido');
    return undefined;
  }

  return value;
}

export function validateBoolean(value, field, details) {
  if (typeof value !== 'boolean') {
    push(details, field, 'Debe ser un valor booleano');
    return undefined;
  }

  return value;
}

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

/** Valora el principal contra la lista final de proveedores. */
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
