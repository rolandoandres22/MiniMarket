import { HttpError } from '../utils/httpError.js';

/**
 * D32: listado de ventas de solo lectura. La proyección es una allowlist:
 * `confirmation` permanece como auditoría interna y nunca entra en la consulta
 * ni en la respuesta. Se reutiliza `toJSON()` del modelo cuando el documento lo
 * ofrece, pero la salida se reconstruye campo por campo para que un doble o un
 * documento enriquecido no pueda filtrar campos técnicos.
 */
export const PUBLIC_PROJECTION = {
  _id: 1,
  saleNumber: 1,
  sellerId: 1,
  items: 1,
  discount: 1,
  totalCents: 1,
  paymentMethod: 1,
  status: 1,
  businessSnapshot: 1,
  cancellation: 1,
  createdAt: 1,
  updatedAt: 1
};

const SORT = { createdAt: -1, _id: -1 };

/**
 * Crea un error HTTP 500 con código `INTERNAL_ERROR` para parámetros internos
 * o resultados del listado que no son coherentes.
 * @param {string} message detalle del error interno.
 * @returns {HttpError} el error listo para propagar.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Prepara un campo opcional de la proyección pública: lo incluye cuando tiene
 * valor (incluso `null`) y lo omite cuando llega como `undefined`.
 * @param {string} name nombre del campo.
 * @param {*} value valor a incluir.
 * @returns {object} `{ [name]: value }` u objeto vacío.
 */
function optional(name, value) {
  return value === undefined ? {} : { [name]: value };
}

/**
 * ADR-038: el listado sigue siendo general para admin; para seller se acota a
 * su propia identidad, que siempre llega desde la sesión validada.
 * Arma el filtro de MongoDB según el rol de quien consulta: vacío para admin,
 * limitado a `sellerId` para seller y error si falta identidad o rol válido.
 * @param {{role: string, id?: string}} viewer identidad verificada de la sesión.
 * @returns {object} criterio para `countDocuments` y `find`.
 * @throws {HttpError} si no hay identidad, el seller no tiene id o el rol es inválido.
 */
function listingFilter(viewer) {
  if (!viewer || typeof viewer !== 'object') {
    throw internal('Identidad de la consulta no disponible');
  }
  if (viewer.role === 'admin') {
    return {};
  }
  if (viewer.role === 'seller') {
    if (typeof viewer.id !== 'string' || viewer.id.trim() === '') {
      throw internal('Identidad del vendedor no disponible');
    }
    return { sellerId: viewer.id };
  }
  throw internal('Rol de la consulta inválido');
}

/**
 * Reconstruye campo por campo la respuesta pública de una venta a partir del
 * documento proyectado, sin filtrar campos técnicos ni la auditoría de
 * `confirmation`, que solo sirve para uso interno.
 * @param {object} document venta devuelta por la consulta de listado.
 * @returns {object} venta con la forma pública esperada por el cliente.
 * @throws {HttpError} si el documento no es una venta válida o no tiene id.
 */
export function toPublicSale(document) {
  const raw = typeof document?.toJSON === 'function' ? document.toJSON() : document;
  const value = JSON.parse(JSON.stringify(raw ?? {}));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw internal('Venta pública inválida');
  }

  const id = value.id ?? value._id;
  if (id === undefined) {
    throw internal('Venta pública sin identificador');
  }

  const snapshot = value.businessSnapshot ?? {};
  const publicSale = {
    id: String(id),
    saleNumber: value.saleNumber,
    sellerId: String(value.sellerId),
    items: (value.items ?? []).map((item) => ({
      productId: String(item.productId),
      name: item.name,
      barcode: item.barcode,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      subtotalCents: item.subtotalCents
    })),
    totalCents: value.totalCents,
    paymentMethod: value.paymentMethod,
    status: value.status,
    businessSnapshot: {
      name: snapshot.name,
      address: snapshot.address,
      phone: snapshot.phone,
      ...optional('footer', snapshot.footer)
    },
    ...(value.discount === undefined
      ? {}
      : {
          discount: {
            type: value.discount.type,
            value: value.discount.value,
            amountCents: value.discount.amountCents
          }
        }),
    ...optional('createdAt', value.createdAt),
    ...optional('updatedAt', value.updatedAt)
  };

  if (value.cancellation) {
    publicSale.cancellation = {
      userId: String(value.cancellation.userId),
      at: value.cancellation.at,
      reason: value.cancellation.reason,
      deltas: (value.cancellation.deltas ?? []).map((delta) => ({
        productId: String(delta.productId),
        quantity: delta.quantity
      })),
      ...optional('requestId', value.cancellation.requestId)
    };
  }

  return publicSale;
}

/**
 * Resuelve la consulta del listado, usando `lean()` cuando el driver lo ofrece,
 * y comprueba que el resultado sea una lista antes de seguir.
 * @param {Query} query consulta Mongoose ya filtrada, ordenada y paginada.
 * @returns {Promise<Array<object>>} documentos planos de la página solicitada.
 * @throws {HttpError} si el resultado no es un arreglo.
 */
async function readPage(query) {
  const executable = typeof query?.lean === 'function' ? query.lean() : query;
  const documents = await executable;
  if (!Array.isArray(documents)) {
    throw internal('Resultado inválido del listado de ventas');
  }
  return documents;
}

/**
 * Construye el servicio de listado de ventas y exige el modelo con el que se
 * contabiliza y se consulta el historial.
 * @param {object} [options] dependencias del servicio.
 * @param {object} options.SaleModel modelo de ventas.
 * @returns {{list: Function}} servicio con la operación `list`.
 * @throws {TypeError} si no se entrega `SaleModel`.
 */
export function createSaleListingService({ SaleModel } = {}) {
  if (!SaleModel) {
    throw new TypeError('createSaleListingService requiere SaleModel');
  }

  /**
   * Cuenta las ventas visibles para el consultor, calcula la paginación y
   * devuelve una página ordenada de más reciente a más antigua con su envelope.
   * @param {object} [options] parámetros internos del listado.
   * @param {number} options.page página deseada, empezando en 1.
   * @param {number} options.limit tamaño de página, entre 1 y 100.
   * @param {{role: string, id?: string}} options.viewer identidad verificada.
   * @returns {Promise<{items: Array<object>, page: number, limit: number, total: number, totalPages: number}>} página y métricas de paginación.
   * @throws {HttpError} si los parámetros internos, el total o el filtro son inválidos.
   */
  async function list({ page, limit, viewer } = {}) {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw internal('Parámetros internos del listado inválidos');
    }

    const filter = listingFilter(viewer);
    const total = await SaleModel.countDocuments(filter);
    if (!Number.isSafeInteger(total) || total < 0) {
      throw internal('Total de ventas inválido');
    }
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    // Igual que ADR-034: una página posterior a la última no calcula un skip
    // inseguro y devuelve el envelope con `items: []`.
    if (page > totalPages) {
      return { items: [], page, limit, total, totalPages };
    }

    const skip = Number((BigInt(page) - 1n) * BigInt(limit));
    const query = SaleModel.find(filter, PUBLIC_PROJECTION)
      .sort(SORT)
      .skip(skip)
      .limit(limit);
    const documents = await readPage(query);

    return {
      items: documents.map(toPublicSale),
      page,
      limit,
      total,
      totalPages
    };
  }

  return { list };
}
