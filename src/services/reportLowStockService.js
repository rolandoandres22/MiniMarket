import { HttpError } from '../utils/httpError.js';
import { collectPendingByProduct as defaultCollectPendingByProduct } from './purchaseOrderSuggestionService.js';

const PRODUCT_FILTER = Object.freeze({ isActive: true });
const PRODUCT_FIELDS = 'name barcode stock minStock';
const PENDING_ORDER_FILTER = Object.freeze({ status: 'pending' });
const PENDING_ORDER_FIELDS = 'items';
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function read(document, field) {
  if (document && typeof document.get === 'function') {
    return document.get(field);
  }
  return document?.[field];
}

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function safeInteger(value, field, { allowNegative = false } = {}) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw internal(`Dato interno inválido: ${field}`);
  }
  return value;
}

function parseQuery(query) {
  const { from, to, page, limit } = query ?? {};
  if ((from !== undefined && from !== null) || (to !== undefined && to !== null)) {
    throw internal('El reporte de stock bajo no admite filtros de fecha');
  }
  if (
    !Number.isSafeInteger(page) || page < 1 ||
    !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
    !Number.isSafeInteger((page - 1) * limit)
  ) {
    throw internal('Parámetros internos del reporte inválidos');
  }
  return { page, limit };
}

async function readDocuments(Model, filter, fields, message) {
  if (!Model || typeof Model.find !== 'function') {
    throw internal(message);
  }

  let query;
  try {
    query = Model.find(filter);
    if (!query || typeof query.select !== 'function' || typeof query.lean !== 'function') {
      throw internal(message);
    }
    return await query.select(fields).lean();
  } catch (error) {
    if (error instanceof HttpError && error.status === 500) {
      throw error;
    }
    // Nunca se interpreta un fallo de lectura como ausencia de datos.
    throw internal(message);
  }
}

function productIdKey(product) {
  const value = read(product, '_id') ?? read(product, 'id') ?? read(product, 'productId');
  if (value === null || value === undefined) {
    throw internal('Producto del catálogo sin identificador');
  }
  const productId = String(value);
  if (!OBJECT_ID.test(productId)) {
    throw internal('Identificador de producto inválido');
  }
  return { productId, key: productId.toLowerCase() };
}

function pendingIndex(orders, collectPendingByProduct) {
  if (typeof collectPendingByProduct !== 'function') {
    throw internal('La derivación de pedidos pendientes no está disponible');
  }

  let rows;
  try {
    rows = collectPendingByProduct(orders);
  } catch (error) {
    if (error instanceof HttpError && error.status === 500) {
      throw internal('Datos internos de pedidos pendientes inválidos');
    }
    throw internal('No se pudieron derivar los pedidos pendientes');
  }

  if (!Array.isArray(rows)) {
    throw internal('Resultado de pedidos pendientes inválido');
  }

  const index = new Map();
  for (const row of rows) {
    if (row === null || row === undefined) {
      throw internal('Saldo pendiente inválido');
    }
    const key = String(row.productId ?? '').toLowerCase();
    if (key.length === 0) {
      throw internal('Saldo pendiente sin producto');
    }
    if (index.has(key)) {
      throw internal('Saldo pendiente duplicado');
    }
    index.set(key, safeInteger(row.quantity, 'pendingInOrder'));
  }
  return index;
}

/**
 * Reporte de stock bajo. Consulta dos colecciones de forma independiente y
 * solo lectura: el catálogo activo y los pedidos `pending`. No hay fotografía
 * transaccional: una escritura concurrente puede hacer que ambas lecturas
 * correspondan a instantes distintos. Toda inconsistencia interna se publica
 * como 500 INTERNAL_ERROR, nunca como stock corregido ni pendiente inexistente.
 */
export function createReportLowStockService({
  ProductModel,
  PurchaseOrderModel,
  collectPendingByProduct = defaultCollectPendingByProduct
} = {}) {
  if (!ProductModel || !PurchaseOrderModel) {
    throw new TypeError(
      'createReportLowStockService requiere ProductModel y PurchaseOrderModel'
    );
  }

  async function getLowStockReport(query) {
    const parsed = parseQuery(query);

    const products = await readDocuments(
      ProductModel,
      PRODUCT_FILTER,
      PRODUCT_FIELDS,
      'No se pudo leer el catálogo activo'
    );
    const orders = await readDocuments(
      PurchaseOrderModel,
      PENDING_ORDER_FILTER,
      PENDING_ORDER_FIELDS,
      'No se pudieron leer los pedidos pendientes'
    );

    if (!Array.isArray(products)) {
      throw internal('Catálogo activo inválido');
    }

    const pending = pendingIndex(orders, collectPendingByProduct);
    const rows = [];
    const seen = new Set();

    for (const product of products) {
      const { productId, key } = productIdKey(product);
      if (seen.has(key)) {
        throw internal('Producto duplicado en el catálogo activo');
      }
      seen.add(key);

      const name = read(product, 'name');
      const barcode = read(product, 'barcode');
      if (typeof name !== 'string' || name.length === 0 ||
          typeof barcode !== 'string' || barcode.length === 0) {
        throw internal('Producto del catálogo inválido');
      }

      // stock negativo es válido y no se acota; minStock nunca es negativo.
      const stock = safeInteger(read(product, 'stock'), 'stock', { allowNegative: true });
      const minStock = safeInteger(read(product, 'minStock'), 'minStock');
      const difference = minStock - stock;
      const shortage = difference > 0 ? safeInteger(difference, 'shortage') : 0;
      const pendingInOrder = pending.get(key) ?? 0;
      safeInteger(pendingInOrder, 'pendingInOrder');

      rows.push({
        productId,
        key,
        name,
        barcode,
        stock,
        minStock,
        shortage,
        pendingInOrder
      });
    }

    rows.sort(
      (a, b) =>
        cmp(b.shortage, a.shortage) || cmp(a.stock, b.stock) || cmp(a.key, b.key)
    );

    const total = rows.length;
    const totalPages = safeInteger(Math.ceil(total / parsed.limit), 'totalPages');
    const skip = (parsed.page - 1) * parsed.limit;
    const items = rows.slice(skip, skip + parsed.limit).map(
      ({ productId, name, barcode, stock, minStock, shortage, pendingInOrder }) => ({
        productId,
        name,
        barcode,
        stock,
        minStock,
        shortage,
        pendingInOrder
      })
    );

    return { items, page: parsed.page, limit: parsed.limit, total, totalPages };
  }

  return { getLowStockReport };
}
