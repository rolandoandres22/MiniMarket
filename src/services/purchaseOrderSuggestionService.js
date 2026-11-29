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

/**
 * Construye el error interno con el que se informan datos de catálogo inconsistentes.
 *
 * @param {string} message - Detalle del problema detectado.
 * @returns {HttpError} Error 500 `INTERNAL_ERROR` listo para lanzarse.
 */
function internalInvalid(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Lee un campo de un documento Mongoose o de un objeto plano ya convertido.
 *
 * @param {object} document - Documento o resultado `lean` del que se toma el dato.
 * @param {string} field - Nombre del campo solicitado.
 * @returns {*} Valor del campo, o `undefined` si no está presente.
 */
function read(document, field) {
  if (document && typeof document.get === 'function') {
    return document.get(field);
  }
  return document?.[field];
}

/**
 * Convierte un identificador interno a cadena no vacía.
 *
 * @param {*} value - Identificador leído del catálogo o de un pedido.
 * @returns {string|null} Cadena del identificador, o `null` si era nulo o indefinido.
 * @throws {HttpError} 500 si la cadena resultante está vacía.
 */
function idOf(value) {
  if (value === null || value === undefined) return null;
  const id = String(value);
  if (id.trim().length === 0) {
    throw internalInvalid('Identificador interno inválido en el catálogo');
  }
  return id;
}

/**
 * Normaliza la lista de proveedores asociados a un producto.
 *
 * @param {*} value - Arreglo de identificadores, o `null`/`undefined` si no hay asociación.
 * @returns {string[]} Identificadores convertidos a cadena; arreglo vacío si no hay datos.
 * @throws {HttpError} 500 si el valor no es un arreglo o algún identificador es inválido.
 */
function idsOf(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw internalInvalid('La asociación de proveedores del producto es inválida');
  }
  return value.map(idOf);
}

/**
 * Verifica que una cantidad interna sea un entero seguro antes de usarla.
 *
 * @param {*} value - Cantidad leída de MongoDB.
 * @param {string} field - Nombre del campo, usado en el mensaje de error.
 * @returns {number} El mismo valor ya validado.
 * @throws {HttpError} 500 si el valor no es un entero seguro.
 */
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
 *
 * @param {Array} [orders] - Pedidos `pending` ya leídos de MongoDB.
 * @returns {Array<{productId: string, quantity: number}>} Saldos por producto, con el `productId` en minúsculas.
 * @throws {HttpError} 500 si los pedidos, sus ítems o las cantidades internas son inválidos.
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

/**
 * Prepara la entrada de la función pura sin mutar documentos Mongoose: proyecta
 * proveedores y productos, conserva el `barcode` ausente como `null` (ADR-037)
 * y suma los pendientes por producto calculados aparte.
 *
 * @param {object} [options] - Datos ya leídos por la capa de consulta.
 * @param {Array} [options.products] - Catálogo activo de productos.
 * @param {Array} [options.suppliers] - Proveedores del catálogo.
 * @param {Array} [options.orders] - Pedidos en estado `pending`.
 * @returns {{products: Array, suppliers: Array, pendingByProduct: Array}} Entrada esperada por `buildReplenishmentSuggestions`.
 * @throws {HttpError} 500 si algún dato interno no cumple el contrato.
 */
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
    const rawBarcode = read(product, 'barcode');
    // ADR-037: ausencia se informa como null; no se inventa cadena centinela.
    const barcode = rawBarcode === null || rawBarcode === undefined ? null : rawBarcode;
    const stock = integer(read(product, 'stock'), 'stock');
    const minStock = integer(read(product, 'minStock'), 'minStock');
    const primary = read(product, 'primarySupplier');
    if (typeof name !== 'string' || (barcode !== null && typeof barcode !== 'string')) {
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

/**
 * Arma el servicio de sugerencias con los modelos inyectados y comprueba que
 * estén las tres colecciones que necesita la consulta.
 *
 * @param {object} options - Dependencias del servicio.
 * @param {*} options.ProductModel - Modelo de productos.
 * @param {*} options.SupplierModel - Modelo de proveedores.
 * @param {*} options.PurchaseOrderModel - Modelo de pedidos de reposición.
 * @returns {{getSuggestions: Function, prepareSuggestionData: Function, collectPendingByProduct: Function}} Servicio listo para consultar.
 * @throws {TypeError} si falta alguno de los tres modelos.
 */
export function createPurchaseOrderSuggestionService({
  ProductModel,
  SupplierModel,
  PurchaseOrderModel
} = {}) {
  if (!ProductModel || !SupplierModel || !PurchaseOrderModel) {
    throw new TypeError('createPurchaseOrderSuggestionService requiere tres modelos');
  }

  /**
   * Lee catálogo activo, proveedores y pedidos `pending`, y delega el cálculo a
   * la función pura; convierte sus errores de datos en fallos internos.
   *
   * @returns {Promise<Array>} Grupos deterministas por proveedor con sus productos a reponer.
   * @throws {HttpError} 500 si los datos leídos no son válidos para la función pura.
   */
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
