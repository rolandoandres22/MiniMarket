import { HttpError } from '../utils/httpError.js';
import { collectPendingByProduct as defaultCollectPendingByProduct } from './purchaseOrderSuggestionService.js';

const PRODUCT_FILTER = Object.freeze({ isActive: true });
const PRODUCT_FIELDS = 'name barcode stock minStock';
const PENDING_ORDER_FILTER = Object.freeze({ status: 'pending' });
const PENDING_ORDER_FIELDS = 'items';
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/**
 * Construye el error interno (500) con el que se informan inconsistencias del
 * reporte, nunca una corrección silenciosa de los datos.
 *
 * @param {string} message - Descripción del dato inconsistente.
 * @returns {HttpError} Error `INTERNAL_ERROR` listo para lanzarse.
 */
function internal(message) {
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
 * Compara dos valores para ordenar filas de menor a mayor.
 *
 * @param {*} a - Primer valor a comparar.
 * @param {*} b - Segundo valor a comparar.
 * @returns {number} `-1`, `0` o `1` según el orden relativo de `a` y `b`.
 */
function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Valida un entero seguro leído del catálogo o de los pedidos pendientes.
 *
 * @param {*} value - Valor a verificar.
 * @param {string} field - Campo de origen, usado en el mensaje de error.
 * @param {object} [options] - Opciones de validación.
 * @param {boolean} [options.allowNegative=false] - Permite explícitamente valores negativos.
 * @returns {number} El valor validado.
 * @throws {HttpError} 500 si no es entero seguro o no respeta el signo permitido.
 */
function safeInteger(value, field, { allowNegative = false } = {}) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw internal(`Dato interno inválido: ${field}`);
  }
  return value;
}

/**
 * ADR-037: ausencia/null se informa como null; los strings válidos se conservan.
 * Así se distingue un producto sin código de un dato corrupto del catálogo.
 *
 * @param {*} value - Código de barras leído del producto.
 * @returns {string|null} El código original, o `null` cuando no está definido.
 * @throws {HttpError} 500 si el valor no es cadena o es una cadena vacía.
 */
function safeBarcode(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string' || value.length === 0) {
    throw internal('Producto del catálogo inválido');
  }
  return value;
}

/**
 * Verifica los parámetros internos del reporte y rechaza los filtros de fecha,
 * que este reporte no admite.
 *
 * @param {object} [query] - Parámetros ya normalizados por el validador HTTP.
 * @returns {{page: number, limit: number}} Página y tamaño de página validados.
 * @throws {HttpError} 500 si hay fechas o si página/límite son inválidos.
 */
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

/**
 * Lee documentos con el filtro y la proyección dados, en forma plana mediante
 * `lean`. Un fallo de lectura nunca se transforma en una lista vacía.
 *
 * @param {*} Model - Modelo Mongoose a consultar.
 * @param {object} filter - Filtro de la consulta.
 * @param {string} fields - Proyección de campos a leer.
 * @param {string} message - Mensaje del error interno si la lectura falla.
 * @returns {Promise<Array>} Documentos planos devueltos por `find`.
 * @throws {HttpError} 500 si el modelo no sirve, la consulta falla o no ofrece `select`/`lean`.
 */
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

/**
 * Extrae y valida el identificador de un producto del catálogo activo.
 *
 * @param {object} product - Producto leído de MongoDB.
 * @returns {{productId: string, key: string}} Identificador original y su clave en minúsculas.
 * @throws {HttpError} 500 si falta el identificador o no tiene forma de ObjectId.
 */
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

/**
 * Convierte los pedidos pendientes en un índice por producto con su saldo,
 * traduciendo cualquier fallo de la derivación a error interno.
 *
 * @param {Array} orders - Pedidos `pending` leídos para el reporte.
 * @param {Function} collectPendingByProduct - Función que deriva saldos por producto.
 * @returns {Map<string, number>} Pendientes por clave de producto, sin duplicados.
 * @throws {HttpError} 500 si la derivación falta, falla o devuelve datos inválidos.
 */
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
 *
 * @param {object} options - Dependencias del servicio.
 * @param {*} options.ProductModel - Modelo de productos.
 * @param {*} options.PurchaseOrderModel - Modelo de pedidos de reposición.
 * @param {Function} [options.collectPendingByProduct] - Derivador de saldos por producto.
 * @returns {{getLowStockReport: Function}} Servicio de consulta del reporte.
 * @throws {TypeError} si faltan los modelos obligatorios.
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

  /**
   * Filtra los productos con stock menor o igual al mínimo, ordena por faltante
   * y devuelve solo la página pedida junto con el total de filas.
   *
   * @param {object} query - Parámetros internos ya validados, con `page` y `limit`.
   * @returns {Promise<{items: Array, page: number, limit: number, total: number, totalPages: number}>} Página del reporte.
   * @throws {HttpError} 500 si falla alguna lectura o los datos internos son inconsistentes.
   */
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
      const barcode = safeBarcode(read(product, 'barcode'));
      if (typeof name !== 'string' || name.length === 0) {
        throw internal('Producto del catálogo inválido');
      }

      // IMPORTANTE: el stock negativo es un estado válido: se puede vender por
      // encima del existente registrado. No se recorta a cero antes de comparar
      // con `minStock`, porque eso ocultaría faltantes reales del reporte.
      const stock = safeInteger(read(product, 'stock'), 'stock', { allowNegative: true });
      const minStock = safeInteger(read(product, 'minStock'), 'minStock');

      // Regla de pertenencia del reporte: bajo o en el límite. Se aplica antes
      // de ordenar, contar y paginar para que total/totalPages coincidan.
      if (stock > minStock) continue;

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
