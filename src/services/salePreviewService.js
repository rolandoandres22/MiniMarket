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

/**
 * Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos persistidos
 * inválidos o dependencias del servicio no disponibles.
 * @param {string} message detalle del error interno.
 * @returns {HttpError} el error listo para propagar.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Lee un campo del producto tanto de documentos Mongoose (mediante `get`)
 * como de objetos planos, sin suponer que siempre es una instancia del modelo.
 * @param {object} product producto devuelto por el repositorio.
 * @param {string} name nombre del campo a leer.
 * @returns {*} el valor del campo o `undefined` si no existe.
 */
function fieldOf(product, name) {
  if (product && typeof product.get === 'function') {
    return product.get(name);
  }
  return product?.[name];
}

/**
 * Valida la revisión de precio o stock leída del producto: ausencia se toma
 * como cero y cualquier otro valor debe ser entero seguro y no negativo.
 * @param {*} value revisión persistida.
 * @param {string} name nombre del campo, usado en el mensaje de error.
 * @returns {number} la revisión válida.
 * @throws {HttpError} si la revisión no es un entero seguro no negativo.
 */
function safeRevision(value, name) {
  const revision = value === undefined || value === null ? 0 : value;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw internal(`Revisión persistida inválida: ${name}`);
  }
  return revision;
}

/**
 * Comprueba que el precio persistido sea un importe entero en centavos dentro
 * del rango permitido antes de usarlo en el cálculo del preview.
 * @param {*} value precio leído del producto.
 * @returns {number} el precio válido en centavos.
 * @throws {HttpError} si el precio no es un entero seguro dentro del rango.
 */
function safePrice(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SALE_MONEY_CENTS) {
    throw internal('Precio persistido inválido');
  }
  return value;
}

/**
 * Calcula las magnitudes de déficit del renglón y convierte un fallo del
 * cálculo en error interno, sin exponer problemas de datos persistidos.
 * @param {*} value saldo de stock leído del producto.
 * @param {number} quantity cantidad solicitada en el preview.
 * @returns {{stockResultante: number, deficitFinal: number, deficitInicial: number, incrementoDeficit: number, requiereAceptacionNegativo: boolean}} magnitudes calculadas.
 * @throws {HttpError} si el saldo persistido no permite calcular el déficit.
 */
function safeStock(value, quantity) {
  try {
    return calculateStockDeficit({ stockActual: value, quantity });
  } catch {
    throw internal('Saldo persistido inválido');
  }
}

/**
 * Exige que un dato del producto sea texto no vacío antes de mostrarlo.
 * @param {*} value dato leído del producto.
 * @param {string} name nombre del campo, usado en el mensaje de error.
 * @returns {string} el texto validado.
 * @throws {HttpError} si el valor no es texto o está vacío.
 */
function safeText(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw internal(`Dato de producto inválido: ${name}`);
  }
  return value;
}

/**
 * ADR-037: ausencia y null son "sin código"; los strings conservan safeText.
 * Deja `undefined` y `null` como `null` y valida como texto cualquier otro
 * código, de modo que el preview muestre la ausencia de código sin inventarlo.
 * @param {*} value código de barras leído del producto.
 * @returns {string|null} el código validado o `null` si no hay código.
 */
function safeBarcode(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return safeText(value, 'barcode');
}

/**
 * Construye el servicio de preview con sus dependencias; `now` permite
 * inyectar el reloj para emitir el token con una fecha controlada.
 * @param {object} [options] dependencias del servicio.
 * @param {object} options.ProductModel modelo con `find` para consultar productos.
 * @param {string} options.jwtSecret clave para firmar el token de revisión.
 * @param {Function|number} [options.now] reloj inyectado; por defecto `Date.now`.
 * @returns {{preview: Function}} servicio con la operación `preview`.
 */
export function createSalePreviewService({ ProductModel, jwtSecret, now = Date.now } = {}) {
  /**
   * Consulta los productos vigentes, recalcula importes y déficit y devuelve
   * el detalle a mostrar con un token firmado de esa revisión; no crea ni
   * modifica ventas, contadores, registros de idempotencia ni inventario.
   * @param {object} options carga del preview.
   * @param {Array<{productId: string, quantity: number}>} options.items renglones pedidos.
   * @param {object} options.discount descuento solicitado.
   * @param {string} options.paymentMethod forma de pago elegida.
   * @param {boolean} options.acceptsNegativeStock aceptación explícita de saldo negativo.
   * @param {string} options.userId vendedor autenticado, sujeto del token.
   * @returns {Promise<object>} renglones con precios y stock, totales y `revisionToken`.
   * @throws {HttpError} si faltan dependencias o usuario, si hay productos
   * inexistentes o inactivos, si la bandera de negativo no coincide con el
   * resultado o si los datos persistidos son inválidos.
   */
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
        barcode: safeBarcode(fieldOf(product, 'barcode')),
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

    // IMPORTANTE: el fingerprint del preview congela ítems, descuento, forma de
    // pago y bandera de negativo; la confirmación lo compara con la carga enviada
    // para rechazar cambios en vez de vender algo distinto de lo mostrado.
    const { requestFingerprint } = buildSalesPreviewFingerprint({
      items,
      discount,
      paymentMethod,
      acceptsNegativeStock
    });

    const timestamp = typeof now === 'function' ? now() : now;
    // IMPORTANTE: las revisiones de precio y stock se firman en el token junto
    // con el fingerprint; así la confirmación detecta cambios posteriores del
    // catálogo y no opera sobre datos que el cliente nunca vio.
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
