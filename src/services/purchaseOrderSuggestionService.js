import { HttpError } from '../utils/httpError.js';
import { buildReplenishmentSuggestions } from '../utils/purchaseOrderSuggestions.js';

/**
 * Capa de consulta de sugerencias (P3).
 *
 * Reúne los datos internos que necesita la función pura de P2: catálogo
 * activo, proveedores y cantidades pendientes de pedidos `pending`. No escribe,
 * no selecciona proveedores y no crea pedidos. Los datos inválidos son fallos
 * internos (500), nunca errores imputables al cliente.
 */

function internalInvalid(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function read(document, field) {
  if (document && typeof document.get === 'function') {
    return document.get(field);
  }
  return document?.[field];
}

function idOf(value) {
  if (value === null || value === undefined) return null;
  const id = String(value);
  if (id.trim().length === 0) {
    throw internalInvalid('Identificador interno inválido en el catálogo');
  }
  return id;
}

function idsOf(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw internalInvalid('La asociación de proveedores del producto es inválida');
  }
  return value.map(idOf);
}

function integer(value, field) {
  if (!Number.isSafeInteger(value)) {
    throw internalInvalid(`Dato interno inválido: ${field}`);
  }
  return value;
}

/**
 * Convierte cada pedido `pending` en saldos por producto. Un producto puede
 * aparecer en varios pedidos; se suman sus pendientes derivados sin tratarlos
 * como stock disponible.
 */
export function collectPendingByProduct(orders = []) {
  if (!Array.isArray(orders)) {
    throw internalInvalid('Los pedidos pendientes internos son inválidos');
  }

  const totals = new Map();
  for (const order of orders) {
    const items = read(order, 'items') ?? [];
    if (!Array.isArray(items)) {
      throw internalInvalid('Los ítems del pedido pendiente son inválidos');
    }

    for (const item of items) {
      const productId = idOf(read(item, 'productId'));
      if (!productId) {
        throw internalInvalid('Producto inválido en un pedido pendiente');
      }
      const ordered = integer(read(item, 'ordered'), 'ordered');
      const received = integer(read(item, 'received'), 'received');
      if (ordered < 0 || received < 0) {
        throw internalInvalid('Cantidad negativa en un pedido pendiente');
      }

      const quantity = Math.max(0, ordered - received);
      const key = productId.toLowerCase();
      const total = (totals.get(key) ?? 0) + quantity;
      if (!Number.isSafeInteger(total) || total < 0) {
        throw internalInvalid('Total pendiente fuera de rango');
      }
      totals.set(key, total);
    }
  }

  return [...totals.entries()].map(([key, quantity]) => ({
    productId: key,
    quantity
  }));
}

/** Prepara la entrada de la función pura sin mutar documentos Mongoose. */
export function prepareSuggestionData({ products = [], suppliers = [], orders = [] } = {}) {
  const supplierRows = suppliers.map((supplier) => {
    const supplierId = idOf(read(supplier, '_id') ?? read(supplier, 'id') ?? read(supplier, 'supplierId'));
    const isActive = read(supplier, 'isActive');
    if (!supplierId || typeof isActive !== 'boolean') {
      throw internalInvalid('Proveedor interno inválido');
    }
    return {
      supplierId,
      businessName: read(supplier, 'businessName') ?? '',
      isActive
    };
  });

  const productRows = products.map((product) => {
    const productId = idOf(read(product, '_id') ?? read(product, 'id') ?? read(product, 'productId'));
    const name = read(product, 'name') ?? '';
    const barcode = read(product, 'barcode') ?? '';
    const stock = integer(read(product, 'stock'), 'stock');
    const minStock = integer(read(product, 'minStock'), 'minStock');
    const primary = read(product, 'primarySupplier');
    if (typeof name !== 'string' || typeof barcode !== 'string') {
      throw internalInvalid('Dato de catálogo inválido');
    }
    if (!productId) {
      throw internalInvalid('Producto interno inválido');
    }

    return {
      productId,
      name,
      barcode,
      stock,
      minStock,
      primarySupplierId: primary === null || primary === undefined ? null : idOf(primary),
      suppliers: idsOf(read(product, 'suppliers'))
    };
  });

  return {
    products: productRows,
    suppliers: supplierRows,
    pendingByProduct: collectPendingByProduct(orders)
  };
}

export function createPurchaseOrderSuggestionService({
  ProductModel,
  SupplierModel,
  PurchaseOrderModel
} = {}) {
  if (!ProductModel || !SupplierModel || !PurchaseOrderModel) {
    throw new TypeError('createPurchaseOrderSuggestionService requiere tres modelos');
  }

  async function getSuggestions() {
    const products = await ProductModel.find({ isActive: true }).lean();
    const suppliers = await SupplierModel.find({}).lean();
    const orders = await PurchaseOrderModel.find({ status: 'pending' })
      .select('items')
      .lean();

    let prepared;
    try {
      prepared = prepareSuggestionData({ products, suppliers, orders });
    } catch (error) {
      if (error instanceof HttpError && error.status === 500) {
        throw internalInvalid('Datos internos de reposición inválidos');
      }
      throw error;
    }

    try {
      return buildReplenishmentSuggestions(prepared);
    } catch (error) {
      if (error?.name === 'PurchaseOrderSuggestionDataError') {
        throw internalInvalid('Datos internos de reposición inválidos');
      }
      throw error;
    }
  }

  return { getSuggestions, prepareSuggestionData, collectPendingByProduct };
}
