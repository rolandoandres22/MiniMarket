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
export const salesConfirmScope = (userId) => `sales.confirm:${userId}`;

const TRANSACTION_OPTIONS = { translateWriteConflict: true };
const IDEMPOTENCY_MAX_READ_RETRIES = 20;
const IDEMPOTENCY_READ_DELAY_MS = 50;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function internal(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

function safeRevision(value, name) {
  const revision = value === undefined || value === null ? 0 : value;
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw internal(`Revisión persistida inválida: ${name}`);
  }
  return revision;
}

function safePrice(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw internal('Precio persistido inválido');
  }
  return value;
}

function safeText(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw internal(`Dato de producto inválido: ${name}`);
  }
  return value;
}

function formatSaleNumber(sequence) {
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw internal('Número de venta inválido');
  }
  return `S-${String(sequence).padStart(12, '0')}`;
}

function hasLabel(error, label) {
  return (
    (Array.isArray(error?.errorLabels) && error.errorLabels.includes(label)) ||
    (typeof error?.hasErrorLabel === 'function' && error.hasErrorLabel(label))
  );
}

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

  function readRecord(scope, key, session) {
    const query = IdempotencyRecordModel.findOne({ scope, key });
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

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

  /** Solo se invoca en operaciones nuevas; el replay nunca interpreta el token. */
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
          barcode: safeText(readField(item.product, 'barcode'), 'barcode'),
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
