import { HttpError, fieldError, validationError } from '../utils/httpError.js';
import { calculateSaleTotalsOrThrow, MAX_SALE_MONEY_CENTS } from '../utils/salesMoney.js';
import { buildSalesPreviewFingerprint } from '../utils/salesFingerprint.js';
import { issueRevisionToken } from '../utils/revisionToken.js';
import { calculateStockDeficit } from '../utils/salesStock.js';

/**
 * Preview de ventas (I3). Solo consulta productos: no crea `Sale`, no consulta
 * ni escribe `IdempotencyRecord`, `Counter`, `BusinessSettings` ni movimientos,
 * y no modifica stock o revisiones. Los importes se recalculan siempre desde
 * los datos vigentes del servidor.
 */

export const PRODUCT_NOT_ENABLED_MESSAGE = 'producto no habilitado para venta';
const PRODUCT_NOT_FOUND_MESSAGE = 'Producto no encontrado';

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function fieldOf(product, name) {
  if (product && typeof product.get === 'function') {
    return product.get(name);
  }
  return product?.[name];
}

function safeRevision(value, name) {
  const revision = value === undefined || value === null ? 0 : value;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw internal(`Revisión persistida inválida: ${name}`);
  }
  return revision;
}

function safePrice(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SALE_MONEY_CENTS) {
    throw internal('Precio persistido inválido');
  }
  return value;
}

function safeStock(value, quantity) {
  try {
    return calculateStockDeficit({ stockActual: value, quantity });
  } catch {
    throw internal('Saldo persistido inválido');
  }
}

function safeText(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw internal(`Dato de producto inválido: ${name}`);
  }
  return value;
}

export function createSalePreviewService({ ProductModel, jwtSecret, now = Date.now } = {}) {
  async function preview({ items, discount, paymentMethod, acceptsNegativeStock, userId }) {
    if (!ProductModel || typeof ProductModel.find !== 'function') {
      throw internal('Repositorio de productos no disponible');
    }
    if (typeof userId !== 'string' || userId.length === 0) {
      throw internal('Usuario autenticado no disponible');
    }

    const products = await ProductModel.find({ _id: { $in: items.map((item) => item.productId) } });
    const byId = new Map();
    for (const product of products) {
      const id = String(product?._id ?? product?.id ?? '').toLowerCase();
      if (id) {
        byId.set(id, product);
      }
    }

    const missing = [];
    const inactive = [];
    const pricedItems = [];

    items.forEach((item, index) => {
      const product = byId.get(item.productId);
      const field = `items[${index}].productId`;

      if (!product) {
        missing.push(fieldError(field, 'El producto indicado no existe'));
        return;
      }
      if (fieldOf(product, 'isActive') !== true) {
        inactive.push(fieldError(field, PRODUCT_NOT_ENABLED_MESSAGE));
        return;
      }

      pricedItems.push({
        ...item,
        product,
        unitPriceCents: safePrice(fieldOf(product, 'salePriceCents'))
      });
    });

    if (missing.length > 0) {
      throw new HttpError(404, 'NOT_FOUND', PRODUCT_NOT_FOUND_MESSAGE, missing);
    }
    if (inactive.length > 0) {
      throw new HttpError(409, 'CONFLICT', PRODUCT_NOT_ENABLED_MESSAGE, inactive);
    }

    const totals = calculateSaleTotalsOrThrow({
      items: pricedItems.map(({ productId, quantity, unitPriceCents }) => ({
        productId,
        quantity,
        unitPriceCents
      })),
      discount
    });

    const lines = [];
    const tokenItems = [];

    totals.items.forEach((calculated, index) => {
      const product = pricedItems[index].product;
      const stock = safeStock(fieldOf(product, 'stock'), calculated.quantity);
      const line = {
        productId: calculated.productId,
        name: safeText(fieldOf(product, 'name'), 'name'),
        barcode: safeText(fieldOf(product, 'barcode'), 'barcode'),
        quantity: calculated.quantity,
        unitPriceCents: calculated.unitPriceCents,
        subtotalCents: calculated.subtotalCents,
        stockActual: fieldOf(product, 'stock'),
        ...stock
      };
      lines.push(line);
      tokenItems.push({
        productId: calculated.productId,
        quantity: calculated.quantity,
        unitPriceCents: calculated.unitPriceCents,
        priceRevision: safeRevision(fieldOf(product, 'priceRevision'), 'priceRevision'),
        stockRevision: safeRevision(fieldOf(product, 'stockRevision'), 'stockRevision'),
        deficitFinal: stock.deficitFinal
      });
    });

    const requiresAny = lines.some((line) => line.requiereAceptacionNegativo);
    if (requiresAny && !acceptsNegativeStock) {
      throw validationError([
        fieldError(
          'acceptsNegativeStock',
          'Debe aceptar explícitamente la venta con saldo negativo y solicitar un preview con la bandera'
        )
      ]);
    }
    if (!requiresAny && acceptsNegativeStock) {
      throw validationError([
        fieldError(
          'acceptsNegativeStock',
          'No corresponde: el preview no produce saldo negativo'
        )
      ]);
    }

    const { requestFingerprint } = buildSalesPreviewFingerprint({
      items,
      discount,
      paymentMethod,
      acceptsNegativeStock
    });

    const timestamp = typeof now === 'function' ? now() : now;
    const revisionToken = issueRevisionToken({
      jwtSecret,
      now: timestamp,
      payload: {
        sub: userId,
        items: tokenItems,
        discount,
        paymentMethod,
        acceptsNegativeStock,
        previewFingerprint: requestFingerprint
      }
    });

    return {
      items: lines,
      subtotalCents: totals.subtotalTotalCents,
      discount: totals.discount,
      totalCents: totals.totalCents,
      revisionToken
    };
  }

  return { preview };
}
