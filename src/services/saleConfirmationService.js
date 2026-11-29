import { HttpError, conflict, fieldError, notFound, validationError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { calculateSaleTotalsOrThrow } from '../utils/salesMoney.js';
import { calculateStockDeficit } from '../utils/salesStock.js';
import {
  SALES_CONFIRM_FINGERPRINT_VERSION,
  buildSalesPreviewFingerprint,
  buildSalesRequestFingerprint,
  sortSaleItems
} from '../utils/salesFingerprint.js';
import { verifyRevisionToken } from '../utils/revisionToken.js';
import { canonicalizeJsonValue } from '../utils/inventoryIdempotency.js';
import { validateIdempotencyKey } from '../validators/inventory.validator.js';
import { validateObjectId } from '../validators/product.validator.js';
import { ensureCounter } from './counterService.js';

/**
 * Confirmación transaccional de ventas (I4). Reutiliza `withTransaction` sin
 * modificarlo: la función solo participa en la sesión que le entrega el
 * llamador y propaga cualquier error para que la transacción se aborte.
 */

export const SALES_CONFIRM_MESSAGE = 'preview obsoleto';
export const SALES_KEY_CONFLICT_MESSAGE =
  'La Idempotency-Key ya fue usada con una carga distinta';
/**
 * Compone el ámbito de idempotencia de cada vendedor para que la misma clave
 * usada por usuarios distintos no colisione en el registro.
 * @param {string} userId identificador del vendedor autenticado.
 * @returns {string} ámbito `sales.confirm:<userId>`.
 */
export const salesConfirmScope = (userId) => `sales.confirm:${userId}`;

const TRANSACTION_OPTIONS = { translateWriteConflict: true };
const IDEMPOTENCY_MAX_READ_RETRIES = 20;
const IDEMPOTENCY_READ_DELAY_MS = 50;

/**
 * Espera el tiempo indicado antes de volver a leer un registro de idempotencia
 * cuya escritura concurrente aún no se observa.
 * @param {number} ms milisegundos de espera.
 * @returns {Promise<void>} promesa resuelta después de la espera.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos persistidos
 * inválidos o fallos internos de la confirmación.
 * @param {string} message detalle del error interno.
 * @returns {HttpError} el error listo para propagar y abortar la transacción.
 */
function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Lee un campo de un documento Mongoose mediante `get` o de un objeto plano,
 * para usar el mismo acceso con modelos y con resultados ya serializados.
 * @param {object} document documento o objeto del que se lee el campo.
 * @param {string} name nombre del campo.
 * @returns {*} el valor del campo o `undefined` si no está.
 */
function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

/**
 * Valida una revisión persistida: ausencia equivale a cero y se aceptan solo
 * enteros seguros no negativos antes de compararla con la del token.
 * @param {*} value revisión leída del producto.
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
 * Comprueba que el precio persistido sea un importe entero en centavos antes
 * de recalcular totales y de guardarlo en el snapshot histórico.
 * @param {*} value precio leído del producto.
 * @returns {number} el precio válido en centavos.
 * @throws {HttpError} si el precio no es un entero seguro no negativo.
 */
function safePrice(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw internal('Precio persistido inválido');
  }
  return value;
}

/**
 * Exige que un dato copiado al snapshot de la venta sea texto no vacío.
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
 * ADR-037: el snapshot histórico conserva `null` para productos sin código.
 * Normaliza el código de barras que se copia al renglón confirmado: ausencia
 * y `null` quedan como `null`; los strings se validan como texto.
 * @param {*} value código leído del producto al confirmar.
 * @returns {string|null} el código para el snapshot o `null` si no hay código.
 */
function safeBarcode(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return safeText(value, 'barcode');
}

/**
 * Compone el número de venta con prefijo `S-` y la secuencia acolchada a 12 dígitos.
 * @param {number} sequence valor consecutivo asignado por el contador.
 * @returns {string} número de venta formateado.
 * @throws {HttpError} si la secuencia no es un entero seguro no negativo.
 */
function formatSaleNumber(sequence) {
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw internal('Número de venta inválido');
  }
  return `S-${String(sequence).padStart(12, '0')}`;
}

/**
 * Reconoce una etiqueta de error de MongoDB tanto en `errorLabels` como en
 * `hasErrorLabel`, para decidir si un fallo es transitorio o requiere reconciliación.
 * @param {Error} error error capturado durante la transacción.
 * @param {string} label etiqueta buscada, por ejemplo `UnknownTransactionCommitResult`.
 * @returns {boolean} `true` si el error trae esa etiqueta.
 */
function hasLabel(error, label) {
  return (
    (Array.isArray(error?.errorLabels) && error.errorLabels.includes(label)) ||
    (typeof error?.hasErrorLabel === 'function' && error.hasErrorLabel(label))
  );
}

/**
 * Determina si un error E11000 proviene del índice único de (scope, key) del
 * registro de idempotencia y no de otro índice de la base.
 * @param {Error} error error de escritura capturado.
 * @returns {boolean} `true` si es una clave duplicada de idempotencia.
 */
function isIdempotencyDuplicateKeyError(error) {
  if (!error || error.code !== 11000) return false;
  const keyPattern = error.keyPattern ?? {};
  const keyValue = error.keyValue ?? {};
  const message = typeof error.message === 'string' ? error.message : '';
  return (
    (Object.prototype.hasOwnProperty.call(keyPattern, 'scope') &&
      Object.prototype.hasOwnProperty.call(keyPattern, 'key')) ||
    (Object.prototype.hasOwnProperty.call(keyValue, 'scope') &&
      Object.prototype.hasOwnProperty.call(keyValue, 'key')) ||
    message.includes('scope_1_key_1')
  );
}

/**
 * Construye el servicio de confirmación con modelos, servicios y conexión;
 * valida las dependencias indispensables antes de exponer `confirm`.
 * @param {object} [options] dependencias del servicio.
 * @param {object} options.ProductModel modelo de productos para releer precios y stock.
 * @param {object} options.SaleModel modelo donde se guarda la venta confirmada.
 * @param {object} options.CounterModel modelo del contador de número de venta.
 * @param {object} options.StockMovementModel modelo de movimientos de inventario.
 * @param {object} options.IdempotencyRecordModel modelo de claves de idempotencia.
 * @param {object} options.businessSettingsService servicio que entrega el snapshot vigente.
 * @param {object} options.inventoryService servicio que aplica las variaciones de stock.
 * @param {object} options.connection conexión usada para iniciar transacciones.
 * @param {string} options.jwtSecret clave para verificar el token de revisión.
 * @param {Function|number} [options.now] reloj inyectado; por defecto `Date.now`.
 * @returns {{confirm: Function}} servicio con la operación `confirm`.
 * @throws {TypeError} si faltan modelos, servicios o `connection`.
 */
export function createSaleConfirmationService({
  ProductModel,
  SaleModel,
  CounterModel,
  StockMovementModel,
  IdempotencyRecordModel,
  businessSettingsService,
  inventoryService,
  connection,
  jwtSecret,
  now = Date.now
} = {}) {
  if (
    !ProductModel ||
    !SaleModel ||
    !CounterModel ||
    !IdempotencyRecordModel ||
    !businessSettingsService ||
    !inventoryService ||
    !connection
  ) {
    throw new TypeError('createSaleConfirmationService requiere modelos, servicios y connection');
  }

  /**
   * Busca el registro de idempotencia por ámbito y clave; con sesión adjunta
   * la consulta participa en la transacción para ver escrituras de la propia
   * operación o de intentos concurrentes ya confirmados.
   * @param {string} scope ámbito del vendedor.
   * @param {string} key clave de idempotencia normalizada.
   * @param {object} [session] sesión Mongoose opcional.
   * @returns {Query} consulta pendiente de resolver con `await`.
   */
  function readRecord(scope, key, session) {
    const query = IdempotencyRecordModel.findOne({ scope, key });
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

  /**
   * Ante una clave ya insertada por otro intento, relee el registro con esperas
   * crecientes hasta obtener el resultado guardado; exige que la carga sea la
   * misma antes de devolverlo como respuesta repetida.
   * @param {object} options datos de la operación.
   * @param {string} options.scope ámbito de idempotencia.
   * @param {string} options.key clave ya utilizada.
   * @param {string} options.requestFingerprint fingerprint de esta solicitud.
   * @returns {Promise<{replayed: boolean, status: number, body: object}>} resultado previo.
   * @throws {HttpError} si la carga difiere (409) o el resultado no aparece (500).
   */
  async function resolveIdempotencyConflict({ scope, key, requestFingerprint }) {
    for (let attempt = 0; attempt < IDEMPOTENCY_MAX_READ_RETRIES; attempt += 1) {
      const session = await connection.startSession();
      try {
        const existing = await readRecord(scope, key, session);
        if (existing) {
          if (existing.requestFingerprint !== requestFingerprint) {
            throw conflict(SALES_KEY_CONFLICT_MESSAGE);
          }
          if (existing.resultStatus !== undefined && existing.resultBody !== undefined) {
            return {
              replayed: true,
              status: existing.resultStatus,
              body: existing.resultBody
            };
          }
        }
      } finally {
        await session.endSession();
      }
      await sleep(IDEMPOTENCY_READ_DELAY_MS * (attempt + 1));
    }
    throw internal(
      'No se pudo confirmar el estado de la operación idempotente. Reintente con la misma clave'
    );
  }

  /**
   * Solo se invoca en operaciones nuevas; el replay nunca interpreta el token.
   * Verifica firma, usuario y vigencia del token, y comprueba que el fingerprint
   * del preview, pago, descuento, bandera e ítems sigan siendo los mostrados;
   * cualquier diferencia se considera preview obsoleto.
   * @param {object} dto cuerpo de la confirmación con `revisionToken` y la carga.
   * @param {string} userId vendedor autenticado, sujeto esperado del token.
   * @returns {object} payload firmado con ítems, precios y revisiones del preview.
   * @throws {HttpError} si el token no es válido o la carga no coincide (409).
   */
  function validateRevisionToken(dto, userId) {
    const payload = verifyRevisionToken(dto.revisionToken, {
      jwtSecret,
      now: typeof now === 'function' ? now() : now,
      subject: userId
    });
    if (!payload) {
      throw conflict(SALES_CONFIRM_MESSAGE);
    }

    const expectedPreviewFingerprint = buildSalesPreviewFingerprint({
      items: dto.items,
      discount: dto.discount,
      paymentMethod: dto.paymentMethod,
      acceptsNegativeStock: dto.acceptsNegativeStock
    }).requestFingerprint;

    if (
      payload.previewFingerprint !== expectedPreviewFingerprint ||
      payload.paymentMethod !== dto.paymentMethod ||
      canonicalizeJsonValue(payload.discount) !== canonicalizeJsonValue(dto.discount) ||
      payload.acceptsNegativeStock !== dto.acceptsNegativeStock
    ) {
      throw conflict(SALES_CONFIRM_MESSAGE);
    }

    const tokenItems = sortSaleItems(payload.items);
    if (tokenItems.length !== dto.items.length) {
      throw conflict(SALES_CONFIRM_MESSAGE);
    }
    tokenItems.forEach((item, index) => {
      if (
        item.productId !== dto.items[index].productId ||
        item.quantity !== dto.items[index].quantity
      ) {
        throw conflict(SALES_CONFIRM_MESSAGE);
      }
    });

    return payload;
  }

  /**
   * Valida carga y clave, devuelve el resultado previo cuando la operación ya
   * se registró y, si es nueva, confirma dentro de una transacción: reserva la
   * clave, relee productos, comprueba revisiones, asigna número, descuenta
   * stock y guarda la venta junto con su snapshot histórico.
   * @param {object} [options] datos de la confirmación.
   * @param {object} options.dto cuerpo con token, ítems, descuento y pago.
   * @param {string} options.idempotencyKey clave única de esta operación.
   * @param {string} options.userId vendedor autenticado.
   * @returns {Promise<{replayed: boolean, status: number, body: object}>} resultado
   * nuevo o repetido, con el estado HTTP y la venta serializada.
   * @throws {HttpError} si la carga o la clave son inválidas, la clave se usó
   * con otra carga, el preview está obsoleto, faltan productos, hay conflicto
   * de índice o no se puede finalizar el registro.
   */
  async function confirm({ dto, idempotencyKey, userId } = {}) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
    }
    const normalizedKey = validateIdempotencyKey(idempotencyKey);
    const details = [];
    const normalizedUserId = validateObjectId(userId, 'userId', details);
    if (details.length > 0) throw validationError(details);
    if (typeof dto.revisionToken !== 'string' || dto.revisionToken.length === 0) {
      throw validationError([fieldError('revisionToken', 'El revisionToken es obligatorio')]);
    }

    // Orden obligatorio (§5): fingerprint → idempotencia → token.
    const { requestFingerprint } = buildSalesRequestFingerprint({
      items: dto.items,
      discount: dto.discount,
      paymentMethod: dto.paymentMethod,
      acceptsNegativeStock: dto.acceptsNegativeStock,
      revisionToken: dto.revisionToken
    });
    const scope = salesConfirmScope(normalizedUserId);

    // IMPORTANTE: la Idempotency-Key identifica esta confirmación ante reintentos;
    // con la misma clave y otra carga se rechaza, y con la misma carga se devuelve
    // el resultado previo sin volver a descontar stock ni crear otra venta.
    const existing = await readRecord(scope, normalizedKey);
    if (existing) {
      if (existing.requestFingerprint !== requestFingerprint) {
        throw conflict(SALES_KEY_CONFLICT_MESSAGE);
      }
      if (existing.resultStatus !== undefined && existing.resultBody !== undefined) {
        return {
          replayed: true,
          status: existing.resultStatus,
          body: existing.resultBody
        };
      }
      const replay = await resolveIdempotencyConflict({
        scope,
        key: normalizedKey,
        requestFingerprint
      });
      return replay;
    }

    const tokenPayload = validateRevisionToken(dto, normalizedUserId);

    // Infraestructura previa: no asigna número y no consume la transacción.
    await ensureCounter(CounterModel);

    /**
     * Ejecuta dentro de la sesión recibida la reserva de la clave, la relectura
     * y validación de productos contra el token, el cálculo de totales y stock,
     * la numeración, el desstock y el guardado de la venta y su idempotencia.
     * @param {object} session sesión Mongoose de la transacción.
     * @returns {Promise<{replayed: boolean, status: number, body: object}>} venta
     * confirmada y ya guardada en el registro de idempotencia.
     * @throws {Error} si la clave fue insertada por otro intento (centinela).
     * @throws {HttpError} si faltan productos, están inactivos u obsoletos, el
     * saldo difiere del preview, no hay número o no se puede finalizar.
     */
    const runInSession = async (session) => {
      try {
        await IdempotencyRecordModel.create(
          [
            {
              scope,
              key: normalizedKey,
              requestFingerprint,
              fingerprintVersion: SALES_CONFIRM_FINGERPRINT_VERSION,
              createdAt: new Date()
            }
          ],
          { session }
        );
      } catch (error) {
        if (!isIdempotencyDuplicateKeyError(error)) throw error;
        const sentinel = new Error('IDEMPOTENCY_KEY_CONFLICT');
        sentinel.code = 'IDEMPOTENCY_KEY_CONFLICT';
        throw sentinel;
      }

      const products = await ProductModel.find({
        _id: { $in: dto.items.map((item) => item.productId) }
      }).session(session);
      const byId = new Map();
      for (const product of products) {
        const id = readField(product, '_id') ?? readField(product, 'id');
        if (id !== undefined && id !== null) {
          byId.set(String(id).toLowerCase(), product);
        }
      }

      const tokenItems = new Map(
        sortSaleItems(tokenPayload.items).map((item) => [item.productId, item])
      );
      const missing = [];
      const inactive = [];
      const stale = [];
      const pricedItems = [];

      dto.items.forEach((item, index) => {
        const id = item.productId.toLowerCase();
        const product = byId.get(id);
        const field = `items[${index}].productId`;
        if (!product) {
          missing.push(fieldError(field, 'El producto indicado no existe'));
          return;
        }
        if (readField(product, 'isActive') !== true) {
          inactive.push(fieldError(field, SALES_CONFIRM_MESSAGE));
          return;
        }

        // IMPORTANTE: las revisiones firmadas en el token se comparan con las
        // persistidas dentro de la sesión: si precio o stock cambiaron desde el
        // preview se rechaza, para no vender sobre datos que nadie aceptó.
        const priceRevision = safeRevision(readField(product, 'priceRevision'), 'priceRevision');
        const stockRevision = safeRevision(readField(product, 'stockRevision'), 'stockRevision');
        const unitPriceCents = safePrice(readField(product, 'salePriceCents'));
        const signed = tokenItems.get(id);

        if (
          !signed ||
          signed.priceRevision !== priceRevision ||
          signed.stockRevision !== stockRevision ||
          signed.unitPriceCents !== unitPriceCents ||
          signed.quantity !== item.quantity
        ) {
          stale.push(fieldError(field, SALES_CONFIRM_MESSAGE));
          return;
        }

        pricedItems.push({
          ...item,
          product,
          priceRevision,
          stockRevision,
          unitPriceCents,
          signed,
          stock: readField(product, 'stock')
        });
      });

      if (missing.length > 0) {
        throw new HttpError(404, 'NOT_FOUND', 'Producto no encontrado', missing);
      }
      if (inactive.length > 0 || stale.length > 0) {
        throw new HttpError(409, 'CONFLICT', SALES_CONFIRM_MESSAGE, [...inactive, ...stale]);
      }

      const totals = calculateSaleTotalsOrThrow({
        items: pricedItems.map(({ productId, quantity, unitPriceCents }) => ({
          productId,
          quantity,
          unitPriceCents
        })),
        discount: dto.discount
      });

      const stockLines = [];
      pricedItems.forEach((item, index) => {
        let deficit;
        try {
          deficit = calculateStockDeficit({ stockActual: item.stock, quantity: item.quantity });
        } catch {
          throw internal('Saldo persistido inválido');
        }
        if (deficit.deficitFinal !== item.signed.deficitFinal) {
          throw new HttpError(409, 'CONFLICT', SALES_CONFIRM_MESSAGE, [
            fieldError(`items[${index}].productId`, SALES_CONFIRM_MESSAGE)
          ]);
        }
        stockLines.push({
          ...item,
          subtotalCents: totals.items[index].subtotalCents,
          deficit
        });
      });

      // D14: la bandera firmada debe corresponder exactamente a la existencia
      // de algún saldo final negativo recalculado dentro de la transacción.
      const anyRequiresNegative = stockLines.some(
        (item) => item.deficit.requiereAceptacionNegativo
      );
      if (anyRequiresNegative !== tokenPayload.acceptsNegativeStock) {
        throw conflict(SALES_CONFIRM_MESSAGE);
      }

      // IMPORTANTE: el snapshot congela la configuración vigente al confirmar;
      // cambios posteriores en catálogo o ajustes no deben reescribir ventas
      // históricas ni alterar lo que el cliente vio en el preview.
      const businessSnapshot = await businessSettingsService.getSnapshot({ session });

      const counter = await CounterModel.findOneAndUpdate(
        { key: 'saleNumber' },
        { $inc: { sequence: 1 } },
        { new: true, session }
      );
      if (!counter) {
        throw internal('No se pudo asignar el número de venta');
      }
      const saleNumber = formatSaleNumber(readField(counter, 'sequence'));

      const sale = new SaleModel({
        saleNumber,
        sellerId: normalizedUserId,
        items: stockLines.map((item) => ({
          productId: item.productId,
          name: safeText(readField(item.product, 'name'), 'name'),
          barcode: safeBarcode(readField(item.product, 'barcode')),
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          subtotalCents: item.subtotalCents
        })),
        discount: totals.discount,
        totalCents: totals.totalCents,
        paymentMethod: dto.paymentMethod,
        status: 'confirmed',
        businessSnapshot,
        confirmation: {
          previewFingerprint: tokenPayload.previewFingerprint,
          priceRevisions: Object.fromEntries(
            stockLines.map((item) => [item.productId, item.priceRevision])
          ),
          stockRevisions: Object.fromEntries(
            stockLines.map((item) => [item.productId, item.stockRevision])
          ),
          acceptedNegativeStock: tokenPayload.acceptsNegativeStock,
          deficitFinalAtPreview: Math.max(...stockLines.map((item) => item.deficit.deficitFinal)),
          incrementoDeficitAtPreview: Math.max(
            ...stockLines.map((item) => item.deficit.incrementoDeficit)
          )
        }
      });

      // IMPORTANTE: una venta confirmada debe desconstock y registrarse de forma
      // atómica para evitar inconsistencias ante errores concurrentes: la sesión
      // compartida evita dejar stock descontado sin venta guardada.
      await inventoryService.applyStockVariations({
        variations: stockLines.map((item) => ({
          productId: item.productId,
          quantityChange: -item.quantity
        })),
        userId: normalizedUserId,
        originRef: `sales.confirm:${String(sale._id)}`,
        movementType: 'sale',
        session
      });

      await sale.save({ session });

      // Se guarda la representación JSON exacta que se devolvió: el replay no
      // debe depender de que Mongoose vuelva a serializar ObjectId/Date desde
      // un campo Mixed.
      const body = JSON.parse(JSON.stringify(sale.toJSON()));
      const finalized = await IdempotencyRecordModel.updateOne(
        { scope, key: normalizedKey },
        { $set: { resultStatus: 201, resultBody: body } },
        { session }
      );
      if (!finalized || finalized.matchedCount === 0) {
        throw conflict('No se pudo confirmar el registro de idempotencia');
      }

      return { replayed: false, status: 201, body };
    };

    // IMPORTANTE: los WriteConflict se reintentan dentro de withTransaction con
    // TRANSACTION_OPTIONS; si el commit queda dudoso se relee la idempotencia en
    // vez de reenviar la venta, para no descontar dos veces el mismo stock.
    try {
      return await withTransaction(connection, runInSession, TRANSACTION_OPTIONS);
    } catch (error) {
      if (error?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
        return await resolveIdempotencyConflict({
          scope,
          key: normalizedKey,
          requestFingerprint
        });
      }
      if (error?.code === 11000) {
        // E11000 no es transitorio: nunca se convierte en número alternativo.
        throw internal('Conflicto de índice inesperado durante la confirmación de la venta');
      }
      if (hasLabel(error, 'UnknownTransactionCommitResult')) {
        return await resolveIdempotencyConflict({
          scope,
          key: normalizedKey,
          requestFingerprint
        });
      }
      throw error;
    }
  }

  return { confirm };
}
