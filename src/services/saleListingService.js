import { HttpError } from '../utils/httpError.js';

/**
 * D32: listado de ventas de solo lectura. La proyección es una allowlist:
 * `confirmation` permanece como auditoría interna y nunca entra en la consulta
 * ni en la respuesta. Se reutiliza `toJSON()` del modelo cuando el documento lo
 * ofrece, pero la salida se reconstruye campo por campo para que un doble o un
 * documento enriquecido no pueda filtrar campos técnicos.
 */
const PUBLIC_PROJECTION = {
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

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function optional(name, value) {
  return value === undefined ? {} : { [name]: value };
}

function toPublicSale(document) {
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

async function readPage(query) {
  const executable = typeof query?.lean === 'function' ? query.lean() : query;
  const documents = await executable;
  if (!Array.isArray(documents)) {
    throw internal('Resultado inválido del listado de ventas');
  }
  return documents;
}

export function createSaleListingService({ SaleModel } = {}) {
  if (!SaleModel) {
    throw new TypeError('createSaleListingService requiere SaleModel');
  }

  async function list({ page, limit } = {}) {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw internal('Parámetros internos del listado inválidos');
    }

    const total = await SaleModel.countDocuments({});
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
    const query = SaleModel.find({}, PUBLIC_PROJECTION)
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
