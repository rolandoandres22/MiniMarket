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
  /**
   * Crea el error con el mensaje recibido y un código estable para la capa HTTP.
   *
   * @param {string} message - Motivo por el que los datos internos no son válidos.
   */
  constructor(message) {
    super(message);
    this.name = 'PurchaseOrderSuggestionDataError';
    this.code = 'PURCHASE_ORDER_SUGGESTION_DATA_INVALID';
  }
}

/**
 * Interrumpe el cálculo con un error de datos internos y el mensaje indicado.
 *
 * @param {string} message - Explicación del valor inválido encontrado.
 * @throws {PurchaseOrderSuggestionDataError} siempre que se invoca.
 */
function invalid(message) {
  throw new PurchaseOrderSuggestionDataError(message);
}

/**
 * Comprueba que un valor sea un entero seguro dentro de los límites dados.
 *
 * @param {*} value - Valor a comprobar.
 * @param {string} field - Nombre del campo, usado en el mensaje de error.
 * @param {object} [options] - Opciones destructuradas como `{ min, max }`.
 * @param {number} [options.min=-MAX_SAFE] - Límite inferior autorizado.
 * @param {number} [options.max=MAX_SAFE] - Límite superior autorizado.
 * @returns {number} El valor original cuando pasa la comprobación.
 */
function safeInteger(value, field, { min = -MAX_SAFE, max = MAX_SAFE } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${field} debe ser un entero seguro dentro del rango autorizado`);
  }
  return value;
}

/**
 * Suma dos cantidades y verifica que el resultado siga siendo seguro y no negativo.
 *
 * @param {number} left - Primer sumando.
 * @param {number} right - Segundo sumando.
 * @param {string} field - Campo al que pertenece la suma, para el mensaje de error.
 * @returns {number} La suma verificada.
 */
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

/**
 * Normaliza un identificador interno a cadena y descarta los que están vacíos.
 * Acepta objetos con `toString`, como los ObjectId de Mongoose.
 *
 * @param {*} value - Identificador a normalizar.
 * @returns {string} El identificador como texto no vacío.
 */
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

/**
 * Convierte un identificador a minúsculas para usarlo como clave de agrupación.
 *
 * @param {*} value - Identificador a normalizar.
 * @returns {string} Clave en minúsculas.
 */
function keyOf(value) {
  return idOf(value).toLowerCase();
}

/**
 * Verifica que el valor sea un arreglo y devuelve una copia superficial.
 * La copia evita ordenar o editar el arreglo recibido desde afuera.
 *
 * @param {*} value - Presunto arreglo.
 * @param {string} field - Nombre del campo para los mensajes de error.
 * @returns {Array} Copia del arreglo original.
 */
function listOf(value, field) {
  if (!Array.isArray(value)) {
    invalid(`${field} debe ser una arreglo`);
  }
  // Copia: nunca ordenamos ni editamos el arreglo recibido.
  return value.slice();
}

/**
 * Reúne las unidades ya pedidas por producto en un Map de claves normalizadas.
 * Acepta Map, arreglo de `{ productId, quantity }` u objeto y suma repetidos.
 *
 * @param {Map|Array|object|undefined} pendingByProduct - Pendientes por producto.
 * @returns {Map<string, number>} Cantidad acumulada por clave de producto.
 */
function pendingMap(pendingByProduct) {
  const result = new Map();

  /**
   * Acumula una cantidad pendiente bajo la clave en minúsculas del producto.
   *
   * @param {*} productIdRaw - Identificador del producto.
   * @param {number} quantityRaw - Unidades pendientes en pedidos anteriores.
   */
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

/**
 * Indexa los proveedores recibidos por identificador en minúsculas.
 * Valida los campos que se usan y guarda nombre comercial y estado.
 *
 * @param {Array} suppliers - Proveedores del catálogo.
 * @returns {Map<string, {supplierId: string, businessName: string, isActive: boolean}>} Índice de proveedores.
 */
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

/**
 * Lista sin repetir las claves de los proveedores asociados a un producto.
 *
 * @param {object} product - Producto con `suppliers` opcional.
 * @returns {string[]} Claves normalizadas de proveedores asociados.
 */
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

/**
 * Determina el proveedor principal a partir de la declaración del producto.
 * Sin una declaración confiable devuelve `null` en vez de inferirlo por orden.
 *
 * @param {object} product - Producto con `primarySupplierId` y/o `suppliers`.
 * @param {string[]} associated - Claves de proveedores asociados ya calculadas.
 * @returns {string|null} Clave del proveedor principal o `null`.
 */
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

/**
 * Elige el aviso a mostrar cuando la asignación principal no es usable.
 * Devuelve `undefined` cuando no hay nada que advertir.
 *
 * @param {string|null} primary - Clave del proveedor principal.
 * @param {Map} suppliers - Índice de proveedores con sus estados.
 * @param {Array} alternatives - Alternativos activos disponibles.
 * @returns {string|undefined} Texto de advertencia o `undefined`.
 */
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

/**
 * Compara dos filas por identificador para ordenarlas de forma determinista.
 *
 * @param {object} left - Primera fila, con `supplierId` o `productId`.
 * @param {object} right - Segunda fila, con `supplierId` o `productId`.
 * @returns {number} Resultado de `localeCompare` entre ambos identificadores.
 */
function compareById(left, right) {
  return String(left.supplierId ?? left.productId).localeCompare(
    String(right.supplierId ?? right.productId)
  );
}

/**
 * Construye grupos por proveedor principal.
 *
 * Incluye solo productos con faltante, mantiene el pendiente separado del
 * faltante y ordena grupos e ítems por identificador para dar un resultado estable.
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
