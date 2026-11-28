/**
 * Sugerencias de reposición puras y deterministas (04:21, ADR-031).
 *
 * Recibe datos ya obtenidos por la capa de consulta: no consulta MongoDB,
 * no escribe, no crea pedidos y no muta lo que recibe. La intención de compra
 * sigue siendo una decisión manual del admin en P3.
 *
 * Los datos de entrada son internos (catálogo y pedidos ya leídos). Si llegan
 * cantidades inválidas se lanza `PurchaseOrderSuggestionDataError`: la futura
 * frontera HTTP debe traducirlo a fallo interno (500), nunca a 400 provocado
 * por el cliente.
 */

const MAX_COUNT = 999999999;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export class PurchaseOrderSuggestionDataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PurchaseOrderSuggestionDataError';
    this.code = 'PURCHASE_ORDER_SUGGESTION_DATA_INVALID';
  }
}

function invalid(message) {
  throw new PurchaseOrderSuggestionDataError(message);
}

function safeInteger(value, field, { min = -MAX_SAFE, max = MAX_SAFE } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${field} debe ser un entero seguro dentro del rango autorizado`);
  }
  return value;
}

function addSafe(left, right, field) {
  const total = left + right;
  if (!Number.isSafeInteger(total) || total < 0) {
    invalid(`${field} excede el rango seguro`);
  }
  return total;
}

/**
 * Faltante canónico: `max(0, minStock - stock)`, sin acotar `stock` a cero.
 * Las cantidades en camino NO se descuentan (decisión D pendiente).
 */
export function calculateShortage(stock, minStock) {
  safeInteger(stock, 'stock');
  safeInteger(minStock, 'minStock', { min: 0, max: MAX_COUNT });
  const faltante = Math.max(0, minStock - stock);
  if (!Number.isSafeInteger(faltante) || faltante < 0) {
    invalid('faltante excede el rango seguro');
  }
  return faltante;
}

function idOf(value) {
  if (value === null || value === undefined) {
    invalid('identificador ausente en datos internos');
  }
  const id = typeof value === 'object' && typeof value.toString === 'function'
    ? value.toString()
    : String(value);
  if (id.trim().length === 0) {
    invalid('identificador vacío en datos internos');
  }
  return id;
}

function keyOf(value) {
  return idOf(value).toLowerCase();
}

function listOf(value, field) {
  if (!Array.isArray(value)) {
    invalid(`${field} debe ser una arreglo`);
  }
  // Copia: nunca ordenamos ni editamos el arreglo recibido.
  return value.slice();
}

function pendingMap(pendingByProduct) {
  const result = new Map();

  function add(productIdRaw, quantityRaw) {
    const key = keyOf(productIdRaw);
    const quantity = safeInteger(quantityRaw, 'pendingInOrder', { min: 0, max: MAX_COUNT });
    result.set(key, addSafe(result.get(key) ?? 0, quantity, 'pendingInOrder'));
  }

  if (pendingByProduct === undefined) return result;

  if (pendingByProduct instanceof Map) {
    for (const [productId, quantity] of pendingByProduct) add(productId, quantity);
    return result;
  }
  if (Array.isArray(pendingByProduct)) {
    for (const entry of pendingByProduct) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        invalid('entrada de pendiente inválida');
      }
      add(entry.productId, entry.quantity);
    }
    return result;
  }
  if (pendingByProduct && typeof pendingByProduct === 'object') {
    for (const [productId, quantity] of Object.entries(pendingByProduct)) add(productId, quantity);
    return result;
  }
  invalid('pendingByProduct debe ser arreglo, Map u objeto');
}

function supplierIndex(suppliers) {
  const index = new Map();
  for (const supplier of listOf(suppliers, 'suppliers')) {
    if (!supplier || typeof supplier !== 'object' || Array.isArray(supplier)) {
      invalid('proveedor inválido en datos internos');
    }
    const id = idOf(supplier.supplierId ?? supplier.id);
    if (typeof supplier.isActive !== 'boolean') {
      invalid('isActive del proveedor debe ser booleano');
    }
    if (supplier.businessName !== undefined && typeof supplier.businessName !== 'string') {
      invalid('businessName del proveedor debe ser cadena');
    }
    index.set(id.toLowerCase(), {
      supplierId: id,
      businessName: supplier.businessName ?? '',
      isActive: supplier.isActive
    });
  }
  return index;
}

function associatedIds(product) {
  const result = [];
  const seen = new Set();
  for (const raw of listOf(product.suppliers ?? [], 'suppliers del producto')) {
    const supplierId = typeof raw === 'object' && raw !== null
      ? raw.supplierId ?? raw.id
      : raw;
    const key = keyOf(supplierId);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

function resolvePrimary(product, associated) {
  const explicit = product.primarySupplierId === undefined || product.primarySupplierId === null
    ? null
    : keyOf(product.primarySupplierId);

  if (explicit) {
    if (!associated.includes(explicit)) {
      invalid('el proveedor principal declarado no está asociado al producto');
    }
    return explicit;
  }

  const marked = [];
  for (const entry of listOf(product.suppliers ?? [], 'suppliers del producto')) {
    if (entry && typeof entry === 'object' && entry.isPrimary === true) {
      marked.push(keyOf(entry.supplierId ?? entry.id));
    }
  }
  const unique = [...new Set(marked.filter((key) => associated.includes(key)))];
  if (unique.length > 1) {
    invalid('el producto tiene más de un proveedor principal declarado');
  }
  // Sin declaración confiable NO se infiere un principal por orden.
  return unique[0] ?? null;
}

function warningFor(primary, suppliers, alternatives) {
  if (!primary) {
    return 'Falta la asignación de proveedor principal; seleccione manualmente';
  }
  if (suppliers.get(primary)?.isActive === false) {
    return 'Proveedor principal inactivo; seleccione manualmente un alternativo activo';
  }
  if (suppliers.get(primary) === undefined) {
    return 'Proveedor principal no disponible en el catálogo de proveedores';
  }
  if (alternatives.length === 0) {
    return 'Sin alternativos activos asociados; seleccione manualmente';
  }
  return undefined;
}

function compareById(left, right) {
  return String(left.supplierId ?? left.productId).localeCompare(
    String(right.supplierId ?? right.productId)
  );
}

/**
 * Construye grupos por proveedor principal.
 *
 * @param {object} input
 * @param {Array} input.products - `{ productId, name, barcode, stock, minStock, suppliers, primarySupplierId? }`
 * @param {Array} input.suppliers - `{ supplierId, businessName, isActive }`
 * @param {Array|Map|object} [input.pendingByProduct] - pending por producto en pedidos `pending`
 * @returns {Array} grupos deterministas; cada fila conserva `pendingInOrder` separado del `faltante`.
 */
export function buildReplenishmentSuggestions(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    invalid('La entrada de sugerencias debe ser un objeto');
  }

  const suppliers = supplierIndex(input.suppliers);
  const pending = pendingMap(input.pendingByProduct);
  const groups = new Map();

  for (const product of listOf(input.products, 'products')) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) {
      invalid('producto inválido en datos internos');
    }
    if (product.name !== undefined && typeof product.name !== 'string') {
      invalid('name del producto debe ser cadena');
    }
    if (product.barcode !== undefined && typeof product.barcode !== 'string') {
      invalid('barcode del producto debe ser cadena');
    }

    const productKey = keyOf(product.productId ?? product.id);
    const stock = safeInteger(product.stock, 'stock');
    const minStock = safeInteger(product.minStock, 'minStock', { min: 0, max: MAX_COUNT });
    const faltante = calculateShortage(stock, minStock);
    if (faltante <= 0) continue;

    const associated = associatedIds(product);
    const primary = resolvePrimary(product, associated);
    const primaryInfo = primary ? suppliers.get(primary) : undefined;
    const primarySupplierInactive = Boolean(primary && primaryInfo?.isActive === false);

    const alternatives = associated
      .filter((key) => key !== primary && suppliers.get(key)?.isActive === true)
      .map((key) => ({
        supplierId: suppliers.get(key).supplierId,
        businessName: suppliers.get(key).businessName
      }))
      .sort(compareById);

    const warning = warningFor(primary, suppliers, alternatives);
    const row = {
      productId: idOf(product.productId ?? product.id),
      name: product.name ?? '',
      barcode: product.barcode ?? '',
      stock,
      minStock,
      faltante,
      pendingInOrder: pending.get(productKey) ?? 0,
      primarySupplierId: primaryInfo?.supplierId ?? primary ?? null,
      primarySupplierInactive,
      alternativeSuppliers: alternatives,
      ...(warning ? { warning } : {})
    };

    const groupKey = primary ?? '__sin_proveedor__';
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        supplierId: primaryInfo?.supplierId ?? primary ?? null,
        supplierName: primaryInfo?.businessName ?? '',
        primarySupplierInactive,
        ...(warning ? { warning } : {}),
        items: [],
        totalFaltante: 0
      });
    }
    const group = groups.get(groupKey);
    group.items.push(row);
    group.totalFaltante = addSafe(group.totalFaltante, faltante, 'totalFaltante');
  }

  const result = [...groups.values()].sort((left, right) =>
    String(left.supplierId ?? '').localeCompare(String(right.supplierId ?? ''))
  );
  for (const group of result) {
    group.items.sort((left, right) => String(left.productId).localeCompare(String(right.productId)));
  }
  return result;
}
