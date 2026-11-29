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

/**
 * Devuelve una promesa que se resuelve después de `ms` milisegundos. Se usa
 * para espaciar las relecturas de una clave idempotente cuyo resultado todavía
 * no es visible, evitando consultar la base en un bucle cerrado.
 *
 * @param {number} ms Milisegundos que debe esperar la promesa.
 * @returns {Promise<void>} Promesa que se resuelve sin valor al vencer el plazo.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Convierte un identificador a texto para usarlo de forma estable en respuestas
 * y huellas; `null` y `undefined` se conservan como `null`, no como «null».
 *
 * @param {*} value Identificador, normalmente un ObjectId de Mongoose.
 * @returns {string|null} Texto del identificador o `null` si no hay valor.
 */
function asId(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}

/**
 * Lee un campo usando `get()` cuando el documento lo ofrece y accediendo por
 * propiedad en caso contrario, para admitir tanto documentos Mongoose como
 * objetos planos o simulaciones en las pruebas.
 *
 * @param {*} document Documento o objeto del que se quiere leer el campo.
 * @param {string} name Nombre del campo.
 * @returns {*} Valor del campo o `undefined` si no existe.
 */
function readField(document, name) {
  if (document && typeof document.get === 'function') {
    return document.get(name);
  }
  return document?.[name];
}

/**
 * Prepara un movimiento para responder al cliente: usa `toJSON()` si el
 * documento la provee y, si no, copia sus propiedades. Sin documento, devuelve
 * el valor recibido tal cual.
 *
 * @param {*} doc Documento de movimiento o valor a publicar.
 * @returns {*} Movimiento serializado, copia del objeto o el propio `doc`.
 */
function toPublicMovement(doc) {
  if (!doc) return doc;
  if (typeof doc.toJSON === 'function') return doc.toJSON();
  return { ...doc };
}

/**
 * Comprueba que un valor sea un entero seguro de JavaScript y, si no lo es,
 * agrega un error de validación asociado al campo indicado.
 *
 * @param {*} value Valor a comprobar.
 * @param {string} field Nombre del campo que se reporta en el error.
 * @param {string} message Mensaje descriptivo incluido en el error.
 * @returns {void}
 * @throws {Error} Lanza un error de validación si `value` no es entero seguro.
 */
function assertSafeInteger(value, field, message) {
  if (!Number.isSafeInteger(value)) {
    throw validationError([fieldError(field, message)]);
  }
}

/**
 * Reconoce un E11000 provocado por el índice único `(scope, key)` de los
 * registros de idempotencia, inspeccionando `keyPattern`, `keyValue` o el texto
 * del mensaje. Otros índices duplicados no cuentan como colisión de clave.
 *
 * @param {*} error Error de escritura a inspeccionar.
 * @returns {boolean} `true` si el error corresponde a la clave de idempotencia.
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
 * Arma la respuesta de repetición cuando la operación ya había sido confirmada:
 * devuelve el estado y el cuerpo guardados y marca el resultado como `replayed`.
 *
 * @param {*} record Registro de idempotencia con `resultStatus` y `resultBody`.
 * @returns {{replayed: boolean, status: *, body: *}} Respuesta a reenviar al cliente.
 */
function buildReplayResponse(record) {
  return {
    replayed: true,
    status: record.resultStatus,
    body: record.resultBody
  };
}

/**
 * Compone el cuerpo estable de la respuesta de una variación de stock:
 * identificador en texto, saldos anterior y nuevo y el movimiento publicado.
 *
 * @param {{productId: *, previousStock: number, newStock: number, movement: *}} data Datos de la operación realizada.
 * @returns {{productId: string|null, previousStock: number, newStock: number, movement: *}} Cuerpo de respuesta.
 */
function stableResultBody({ productId, previousStock, newStock, movement }) {
  return {
    productId: asId(productId),
    previousStock,
    newStock,
    movement: toPublicMovement(movement)
  };
}

/**
 * Valida que `userId` sea un ObjectId y devuelve el valor normalizado.
 *
 * @param {*} userId Identificador del usuario que ejecuta la operación.
 * @returns {*} Identificador validado.
 * @throws {Error} Lanza un error de validación si `userId` no es un ObjectId.
 */
function validateUserId(userId) {
  const details = [];
  const valid = validateObjectId(userId, 'userId', details);
  if (details.length > 0) throw validationError(details);
  return valid;
}

/**
 * Construye el servicio de inventario con los modelos y la conexión inyectados.
 * Expone registro de entradas y ajustes, aplicación de variaciones en una
 * sesión ajena, consulta de stock y listado paginado de movimientos.
 *
 * @param {{ProductModel: *, StockMovementModel: *, IdempotencyRecordModel: *, connection: *}} [dependencies={}] Modelos Mongoose y conexión necesarios para las transacciones.
 * @returns {{registerEntry: Function, registerAdjustment: Function, applyStockVariations: Function, getStock: Function, listMovements: Function}} Servicio listo para usar.
 * @throws {Error} Lanza un error si falta alguno de los modelos o la conexión.
 */
export function createInventoryService({
  ProductModel,
  StockMovementModel,
  IdempotencyRecordModel,
  connection
} = {}) {
  if (!ProductModel || !StockMovementModel || !IdempotencyRecordModel || !connection) {
    throw new Error('createInventoryService requiere modelos y connection');
  }

  /**
   * Busca un producto por id y, cuando se recibe una sesión, hace que la lectura
   * participe de esa transacción para ver los cambios todavía no confirmados.
   *
   * @param {*} productId Identificador del producto.
   * @param {*} [session] Sesión Mongoose opcional.
   * @returns {Promise<*>} Promesa que resuelve al producto encontrado o `null`.
   */
  async function findProduct(productId, session) {
    const query = ProductModel.findById(productId);
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

  /**
   * Busca el registro de idempotencia por `scope` y `key`, adjuntando la sesión
   * cuando se proporciona para leer dentro de la transacción correspondiente.
   *
   * @param {string} scope Ámbito de la operación, por ejemplo `inventory.entry:<userId>`.
   * @param {string} key Clave de idempotencia recibida del cliente.
   * @param {*} [session] Sesión Mongoose opcional.
   * @returns {Promise<*>} Promesa que resuelve al registro o `null`.
   */
  async function readIdempotencyRecord(scope, key, session) {
    const query = IdempotencyRecordModel.findOne({ scope, key });
    if (session && typeof query.session === 'function') query.session(session);
    return query;
  }

  /**
   * Resuelve una colisión de clave idempotente releyendo el registro en sesiones
   * nuevas: si la huella coincide y ya hay resultado, devuelve la respuesta
   * anterior; si la huella difiere, reporta conflicto. Tras agotar los reintentos
   * falla con error interno antes que asumir que la clave está libre.
   *
   * @param {{scope: string, key: string, requestFingerprint: string}} data Ámbito, clave y huella de la petición recibida.
   * @returns {Promise<{replayed: boolean, status: *, body: *}>} Respuesta repetida cuando el registro ya tiene resultado.
   * @throws {Error} Lanza conflicto si la clave se usó con otra carga y error 500 si no se puede confirmar el estado.
   */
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

  /**
   * Intenta reservar la clave de idempotencia creando su registro dentro de la
   * sesión recibida. Si otro proceso ya la creó, convierte el E11000 en un error
   * interno de colisión para que el llamador recupere el resultado ajeno.
   *
   * @param {{scope: string, key: string, requestFingerprint: string, fingerprintVersion: *, session: *}} data Datos del registro que se quiere reclamar.
   * @returns {Promise<{claimed: boolean}>} Indicador de que la clave pudo reservarse.
   * @throws {Error} Propaga fallos de escritura y marca la colisión con `IDEMPOTENCY_KEY_CONFLICT`.
   */
  async function claimIdempotency({ scope, key, requestFingerprint, fingerprintVersion, session }) {
    try {
      // IMPORTANTE: el índice único (scope, key) es la barrera de idempotencia:
      // si dos peticiones llegan juntas solo una puede reclamar la clave; la
      // otra debe reutilizar el resultado, no repetir el movimiento de stock.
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

  /**
   * Guarda en el registro ya reclamado el estado y el cuerpo de la respuesta,
   * usando la misma sesión. Si no encuentra el registro, no da por confirmada
   * la operación y avisa de que la idempotencia quedó incompleta.
   *
   * @param {{scope: string, key: string, resultStatus: number, resultBody: *, session: *}} data Clave, resultado y sesión de la operación.
   * @returns {Promise<void>} Promesa que se resuelve cuando el resultado quedó guardado.
   * @throws {Error} Lanza conflicto si el registro reclamado no pudo actualizarse.
   */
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

  /**
   * Aplica una variación de stock de forma idempotente: valida el delta, reclama
   * la clave, ajusta el producto, crea el movimiento y guarda el resultado. Si
   * recibe una sesión externa solo participa en ella; si no, abre su propia
   * transacción y se recupera de colisiones de clave y commits ambiguos releyendo
   * por la misma clave en lugar de reejecutar ciegamente.
   *
   * @param {{scope: string, key: string, requestFingerprint: string, fingerprintVersion: *, userId: *, productId: *, delta: number, reason: *, originRef: string, type: string, session?: *}} data Parámetros de la operación de inventario.
   * @returns {Promise<{replayed: boolean, status: number, body: *}>} Respuesta nueva o repetida de la operación.
   * @throws {Error} Lanza validación si el delta es inválido, `notFound` si falta el producto, conflictos de concurrencia o idempotencia y error 500 si no se puede confirmar.
   */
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

    // IMPORTANTE: el ajuste de stock, su movimiento y el resultado idempotente
    // se escriben en una sola transacción: así un movimiento nunca queda sin su
    // variación (ni la variación sin auditoría) si alguna escritura falla.
    /**
     * Cuerpo de la mutación ejecutado dentro de una sesión: reserva la clave,
     * lee y actualiza el stock con `$inc`, verifica la revisión, crea el
     * movimiento y persiste el resultado para poder repetir la respuesta.
     *
     * @param {*} session Sesión Mongoose en la que deben ocurrir todas las escrituras.
     * @returns {Promise<{replayed: boolean, status: number, body: *}>} Resultado de la operación dentro de la transacción.
     * @throws {Error} Lanza `notFound`, conflicto de concurrencia o de idempotencia según el fallo.
     */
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

      // IMPORTANTE: se compara el saldo y la revisión leídos contra el `$inc`
      // aplicado para detectar escrituras concurrentes; sin esta comprobación
      // el movimiento podría auditar un saldo que ya no era el real.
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

  /**
   * Registra una entrada de stock: valida clave, usuario, producto y cantidad,
   * calcula la huella de la petición y delega en `executeMutation` con un delta
   * positivo y tipo `entry`.
   *
   * @param {{productId: *, quantity: number, userId: *, idempotencyKey: string, session?: *}} [data={}] Datos de la entrada a registrar.
   * @returns {Promise<{replayed: boolean, status: number, body: *}>} Resultado de la entrada.
   */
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

  /**
   * Registra un ajuste de stock: valida clave, usuario, producto, variación y
   * motivo, calcula la huella de la petición y delega en `executeMutation` con
   * el delta recibido y tipo `adjustment`.
   *
   * @param {{productId: *, quantityChange: number, reason: *, userId: *, idempotencyKey: string, session?: *}} [data={}] Datos del ajuste a registrar.
   * @returns {Promise<{replayed: boolean, status: number, body: *}>} Resultado del ajuste.
   */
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
   *
   * Agrupa las variaciones por producto, valida cada una, incrementa el stock y
   * su revisión dentro de la sesión recibida y crea un movimiento por cada
   * producto ajustado (venta, cancelación o recepción). Comprueba además que el
   * saldo y la revisión leídos sigan siendo los esperados para detectar cambios
   * concurrentes antes de auditar la variación.
   *
   * @param {{variations: Array<{productId: *, quantityChange: number}>, userId: *, originRef: string, movementType: string, session: *}} [data={}] Variaciones, usuario, referencia de origen, tipo de movimiento y sesión externa obligatoria.
   * @returns {Promise<Array<*>>} Movimientos creados, ya serializados para responder.
   * @throws {Error} Lanza error 500 sin sesión, validación por datos inválidos, `notFound` si falta un producto y conflicto por concurrencia.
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

    // IMPORTANTE: cada `$inc` y su movimiento se escriben con la sesión recibida
    // para que la operación del llamador confirme o aborte todo junto; el
    // movimiento debe registrarse en la misma transacción que el ajuste.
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

  /**
   * Devuelve el stock actual de un producto, validando el id antes de leerlo.
   *
   * @param {{productId: *}} [data={}] Identificador del producto consultado.
   * @returns {Promise<{productId: string|null, stock: number}>} Id del producto y saldo disponible.
   * @throws {Error} Lanza validación si el id es inválido o `notFound` si el producto no existe.
   */
  async function getStock({ productId } = {}) {
    const details = [];
    const validProductId = validateObjectId(productId, 'productId', details);
    if (details.length > 0) throw validationError(details);
    const product = await findProduct(validProductId);
    if (!product) throw notFound('Producto no encontrado');
    return { productId: asId(product._id), stock: product.stock };
  }

  /**
   * Lista los movimientos de un producto del más reciente al más antiguo,
   * aplicando paginación y devolviendo los totales necesarios para la respuesta.
   *
   * @param {{productId: *, page?: number, limit?: number}} [data={}] Producto, página (desde 1) y tamaño de página (entre 1 y 100).
   * @returns {Promise<{items: Array<*>, page: number, limit: number, total: number, totalPages: number}>} Página de movimientos y sus metadatos.
   * @throws {Error} Lanza validación por id, página o límite inválidos, o `notFound` si el producto no existe.
   */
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
