import { HttpError, conflict, notFound, validationError, fieldError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { buildInventoryFingerprint } from '../utils/inventoryIdempotency.js';
import {
  validateIdempotencyKey,
  validateInventoryAdjustment,
  validateInventoryEntry
} from '../validators/inventory.validator.js';
import { validateObjectId } from '../validators/product.validator.js';

const TRANSACTION_OPTIONS = { translateWriteConflict: true };
const IDEMPOTENCY_MAX_READ_RETRIES = 20;
const IDEMPOTENCY_READ_DELAY_MS = 50;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function asId(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}

function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

function toPublicMovement(doc) {
  if (!doc) return doc;
  if (typeof doc.toJSON === 'function') return doc.toJSON();
  return { ...doc };
}

function assertSafeInteger(value, field, message) {
  if (!Number.isSafeInteger(value)) {
    throw validationError([fieldError(field, message)]);
  }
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

function buildReplayResponse(record) {
  return {
    replayed: true,
    status: record.resultStatus,
    body: record.resultBody
  };
}

function stableResultBody({ productId, previousStock, newStock, movement }) {
  return {
    productId: asId(productId),
    previousStock,
    newStock,
    movement: toPublicMovement(movement)
  };
}

function validateUserId(userId) {
  const details = [];
  const valid = validateObjectId(userId, 'userId', details);
  if (details.length > 0) throw validationError(details);
  return valid;
}

export function createInventoryService({
  ProductModel,
  StockMovementModel,
  IdempotencyRecordModel,
  connection
} = {}) {
  if (!ProductModel || !StockMovementModel || !IdempotencyRecordModel || !connection) {
    throw new Error('createInventoryService requiere modelos y connection');
  }

  async function findProduct(productId, session) {
    const query = ProductModel.findById(productId);
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

  async function readIdempotencyRecord(scope, key, session) {
    const query = IdempotencyRecordModel.findOne({ scope, key });
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

  async function resolveIdempotencyConflict({ scope, key, requestFingerprint }) {
    // Relectura en sesión nueva. Si el registro no es visible aún por commit
    // pendiente, reintentar acotadamente; nunca asumir inexistencia.
    for (let attempt = 0; attempt < IDEMPOTENCY_MAX_READ_RETRIES; attempt += 1) {
      const session = await connection.startSession();
      try {
        const existing = await readIdempotencyRecord(scope, key, session);
        if (existing) {
          if (existing.requestFingerprint !== requestFingerprint) {
            throw conflict('La Idempotency-Key ya fue usada con una carga distinta');
          }
          if (existing.resultStatus !== undefined && existing.resultBody !== undefined) {
            return buildReplayResponse(existing);
          }
          // Registro reclamado pero sin resultado confirmado visible aún.
        }
        // Registro no visible: puede ser commit pendiente o rollback. Reintentar.
      } finally {
        await session.endSession();
      }
      await sleep(IDEMPOTENCY_READ_DELAY_MS * (attempt + 1));
    }
    throw new HttpError(
      500,
      'INTERNAL_ERROR',
      'No se pudo confirmar el estado de la operación idempotente. Reintente con la misma clave'
    );
  }

  async function claimIdempotency({ scope, key, requestFingerprint, fingerprintVersion, session }) {
    try {
      await IdempotencyRecordModel.create(
        [
          {
            scope,
            key,
            requestFingerprint,
            fingerprintVersion,
            createdAt: new Date()
          }
        ],
        { session }
      );
      return { claimed: true };
    } catch (error) {
      if (!isIdempotencyDuplicateKeyError(error)) throw error;
      const sentinel = new Error('IDEMPOTENCY_KEY_CONFLICT');
      sentinel.code = 'IDEMPOTENCY_KEY_CONFLICT';
      sentinel.idempotency = { scope, key, requestFingerprint };
      throw sentinel;
    }
  }

  async function finalizeIdempotency({ scope, key, resultStatus, resultBody, session }) {
    const result = await IdempotencyRecordModel.updateOne(
      { scope, key },
      { $set: { resultStatus, resultBody } },
      { session }
    );
    if (!result || (result.matchedCount === 0 && result.modifiedCount === 0)) {
      // No debería ocurrir si la clave fue reclamada en la misma transacción.
      throw conflict('No se pudo confirmar el registro de idempotencia');
    }
  }

  async function executeMutation({
    scope,
    key,
    requestFingerprint,
    fingerprintVersion,
    userId,
    productId,
    delta,
    reason,
    originRef,
    type,
    session: externalSession
  }) {
    if (!Number.isSafeInteger(delta) || delta === 0) {
      throw validationError([
        fieldError(
          type === 'entry' ? 'quantity' : 'quantityChange',
          'La variación de stock debe ser un entero seguro distinto de cero'
        )
      ]);
    }

    const runInSession = async (session) => {
      await claimIdempotency({ scope, key, requestFingerprint, fingerprintVersion, session });

      const product = await findProduct(productId, session);
      if (!product) {
        throw notFound('Producto no encontrado');
      }

      const previousStock = product.stock;
      const previousRevision = product.stockRevision ?? 0;
      const newStock = previousStock + delta;
      const newRevision = previousRevision + 1;

      assertSafeInteger(previousStock, 'stock', 'El saldo actual no es un entero seguro');
      assertSafeInteger(newStock, 'stock', 'El saldo resultante no es un entero seguro');
      assertSafeInteger(previousRevision, 'stockRevision', 'La revisión de stock no es un entero seguro');
      assertSafeInteger(newRevision, 'stockRevision', 'La revisión de stock resultante no es un entero seguro');

      const updated = await ProductModel.findOneAndUpdate(
        { _id: productId },
        { $inc: { stock: delta, stockRevision: 1 } },
        { new: true, session, timestamps: false }
      );

      if (!updated) {
        throw notFound('Producto no encontrado');
      }

      const actualNewStock = updated.stock;
      const actualPreviousStock = actualNewStock - delta;
      if (actualPreviousStock !== previousStock || actualNewStock !== newStock) {
        // La coherencia debe sostenerse dentro de la transacción; ante rareza, abortar.
        throw conflict('Conflicto de concurrencia al actualizar stock');
      }

      const [movement] = await StockMovementModel.create(
        [
          {
            productId,
            type,
            quantityChange: delta,
            previousStock: actualPreviousStock,
            newStock: actualNewStock,
            userId,
            reason,
            originRef,
            timestamp: new Date()
          }
        ],
        { session }
      );

      const body = stableResultBody({
        productId,
        previousStock: actualPreviousStock,
        newStock: actualNewStock,
        movement
      });
      await finalizeIdempotency({ scope, key, resultStatus: 201, resultBody: body, session });
      return { replayed: false, status: 201, body };
    };

    if (externalSession) {
      try {
        return await runInSession(externalSession);
      } catch (error) {
        if (error?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
          // Sesión participante: el E11000 de idempotencia puede envenenar la tx
          // del llamador. No iniciamos/confirmamos/abortamos tx ajena. Propagamos
          // el error para que el llamador aborte y reintente la operación completa
          // con la misma clave. No leemos en sesión nueva dentro de la tx envenenada.
          const propagated = conflict(
            'Conflicto de idempotencia en sesión participante; la transacción del llamador debe abortarse y reintentarse con la misma clave'
          );
          propagated.details = [
            {
              field: 'Idempotency-Key',
              message: 'Conflicto de idempotencia; la transacción participante debe abortarse y reintentarse'
            }
          ];
          throw propagated;
        }
        throw error;
      }
    }

    let lastReplay = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await withTransaction(connection, runInSession, TRANSACTION_OPTIONS);
      } catch (error) {
        if (error?.code === 'IDEMPOTENCY_KEY_CONFLICT') {
          lastReplay = await resolveIdempotencyConflict({ scope, key, requestFingerprint });
          if (lastReplay?.replayed) return lastReplay;
          continue;
        }
        // Commit ambiguo: no reejecutar ciegamente. Recuperar por misma clave.
        const labels = Array.isArray(error?.errorLabels) ? error.errorLabels : [];
        const isAmbiguous =
          labels.includes('UnknownTransactionCommitResult') ||
          (typeof error?.hasErrorLabel === 'function' &&
            error.hasErrorLabel('UnknownTransactionCommitResult'));
        if (!isAmbiguous) throw error;
        lastReplay = await resolveIdempotencyConflict({ scope, key, requestFingerprint });
        if (lastReplay?.replayed) return lastReplay;
      }
    }
    if (lastReplay?.replayed) return lastReplay;
    throw new HttpError(
      500,
      'INTERNAL_ERROR',
      'No se pudo confirmar el estado de la operación idempotente. Reintente con la misma clave'
    );
  }

  async function registerEntry({ productId, quantity, userId, idempotencyKey, session } = {}) {
    const normalizedKey = validateIdempotencyKey(idempotencyKey);
    const normalizedUserId = validateUserId(userId);
    const entry = validateInventoryEntry({ productId, quantity });
    const scope = `inventory.entry:${normalizedUserId}`;
    const { requestFingerprint, fingerprintVersion } = buildInventoryFingerprint({
      operation: 'inventory.entry',
      body: { productId: asId(entry.productId), quantity: entry.quantity }
    });
    return executeMutation({
      scope,
      key: normalizedKey,
      requestFingerprint,
      fingerprintVersion,
      userId: normalizedUserId,
      productId: entry.productId,
      delta: entry.quantity,
      reason: undefined,
      originRef: 'inventory.entries',
      type: 'entry',
      session
    });
  }

  async function registerAdjustment({ productId, quantityChange, reason, userId, idempotencyKey, session } = {}) {
    const normalizedKey = validateIdempotencyKey(idempotencyKey);
    const normalizedUserId = validateUserId(userId);
    const adjustment = validateInventoryAdjustment({ productId, quantityChange, reason });
    const scope = `inventory.adjustment:${normalizedUserId}`;
    const { requestFingerprint, fingerprintVersion } = buildInventoryFingerprint({
      operation: 'inventory.adjustment',
      body: {
        productId: asId(adjustment.productId),
        quantityChange: adjustment.quantityChange,
        reason: adjustment.reason
      }
    });
    return executeMutation({
      scope,
      key: normalizedKey,
      requestFingerprint,
      fingerprintVersion,
      userId: normalizedUserId,
      productId: adjustment.productId,
      delta: adjustment.quantityChange,
      reason: adjustment.reason,
      originRef: 'inventory.adjustments',
      type: 'adjustment',
      session
    });
  }

  /**
   * Extensión controlada de I4 (diseño §8). Participa en la sesión que recibe;
   * nunca abre, confirma ni aborta transacciones y no crea IdempotencyRecord.
   */
  async function applyStockVariations({
    variations,
    userId,
    originRef,
    movementType,
    session
  } = {}) {
    if (!session) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'applyStockVariations requiere una sesión externa');
    }
    if (!Array.isArray(variations) || variations.length === 0) {
      throw validationError([
        fieldError('variations', 'Debe recibir al menos una variación de stock')
      ]);
    }
    // P5: se agrega el tipo de recepción de pedidos sin alterar la semántica de
    // `sale` ni `saleCancellation`; la operación sigue siendo participante.
    if (!['sale', 'saleCancellation', 'purchaseOrderReceipt'].includes(movementType)) {
      throw validationError([fieldError('movementType', 'Tipo de movimiento no válido')]);
    }
    if (typeof originRef !== 'string' || originRef.length === 0) {
      throw validationError([fieldError('originRef', 'La referencia de origen es obligatoria')]);
    }

    const normalizedUserId = validateUserId(userId);
    const details = [];
    const grouped = new Map();

    variations.forEach((variation, index) => {
      const prefix = `variations[${index}]`;
      if (!variation || typeof variation !== 'object' || Array.isArray(variation)) {
        details.push(fieldError(prefix, 'La variación debe ser un objeto'));
        return;
      }

      const productId = validateObjectId(variation.productId, `${prefix}.productId`, details);
      const delta = variation.quantityChange;
      if (!Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > 999999999) {
        details.push(
          fieldError(
            `${prefix}.quantityChange`,
            'Debe ser un entero seguro distinto de cero con magnitud máxima de 999999999'
          )
        );
      }

      if (productId === undefined || !Number.isSafeInteger(delta)) return;

      const key = String(productId).toLowerCase();
      const previous = grouped.get(key);
      const total = previous === undefined ? delta : previous.quantityChange + delta;
      if (!Number.isSafeInteger(total)) {
        details.push(fieldError(`${prefix}.quantityChange`, 'La variación agregada excede el rango seguro'));
        return;
      }
      grouped.set(key, { productId: key, quantityChange: total });
    });

    if (details.length > 0) throw validationError(details);

    for (const variation of grouped.values()) {
      if (variation.quantityChange === 0) {
        throw validationError([
          fieldError('variations', 'Las variaciones agregadas no pueden cancelarse entre sí')
        ]);
      }
    }

    const movements = [];

    for (const variation of grouped.values()) {
      const product = await findProduct(variation.productId, session);
      if (!product) {
        throw notFound('Producto no encontrado');
      }

      const previousStock = readField(product, 'stock');
      const previousRevision = readField(product, 'stockRevision') ?? 0;
      const expectedNewStock = previousStock + variation.quantityChange;
      const expectedNewRevision = previousRevision + 1;

      assertSafeInteger(previousStock, 'stock', 'El saldo actual no es un entero seguro');
      assertSafeInteger(expectedNewStock, 'stock', 'El saldo resultante no es un entero seguro');
      assertSafeInteger(previousRevision, 'stockRevision', 'La revisión de stock no es un entero seguro');
      assertSafeInteger(expectedNewRevision, 'stockRevision', 'La revisión resultante no es un entero seguro');

      const updated = await ProductModel.findOneAndUpdate(
        { _id: variation.productId },
        { $inc: { stock: variation.quantityChange, stockRevision: 1 } },
        { new: true, session, timestamps: false }
      );
      if (!updated) {
        throw notFound('Producto no encontrado');
      }

      const newStock = readField(updated, 'stock');
      const actualPreviousStock = newStock - variation.quantityChange;
      const newRevision = readField(updated, 'stockRevision');
      if (
        actualPreviousStock !== previousStock ||
        newStock !== expectedNewStock ||
        newRevision !== expectedNewRevision
      ) {
        throw conflict('Conflicto de concurrencia al actualizar stock');
      }

      const [movement] = await StockMovementModel.create(
        [
          {
            productId: variation.productId,
            type: movementType,
            quantityChange: variation.quantityChange,
            previousStock: actualPreviousStock,
            newStock,
            userId: normalizedUserId,
            reason: undefined,
            originRef,
            timestamp: new Date()
          }
        ],
        { session }
      );
      movements.push(toPublicMovement(movement));
    }

    return movements;
  }

  async function getStock({ productId } = {}) {
    const details = [];
    const validProductId = validateObjectId(productId, 'productId', details);
    if (details.length > 0) throw validationError(details);
    const product = await findProduct(validProductId);
    if (!product) throw notFound('Producto no encontrado');
    return { productId: asId(product._id), stock: product.stock };
  }

  async function listMovements({ productId, page = 1, limit = 20 } = {}) {
    const details = [];
    const validProductId = validateObjectId(productId, 'productId', details);
    if (details.length > 0) throw validationError(details);
    if (!Number.isSafeInteger(page) || page < 1) throw validationError([fieldError('page', 'page inválido')]);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw validationError([fieldError('limit', 'limit inválido')]);
    const product = await findProduct(validProductId);
    if (!product) throw notFound('Producto no encontrado');

    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip)) throw validationError([fieldError('page', 'Paginación fuera de rango seguro')]);

    const [items, total] = await Promise.all([
      StockMovementModel.find({ productId: validProductId })
        .sort({ timestamp: -1, _id: -1 })
        .skip(skip)
        .limit(limit),
      StockMovementModel.countDocuments({ productId: validProductId })
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return {
      items: items.map((m) => toPublicMovement(m)),
      page,
      limit,
      total,
      totalPages
    };
  }

  return {
    registerEntry,
    registerAdjustment,
    applyStockVariations,
    getStock,
    listMovements
  };
}
