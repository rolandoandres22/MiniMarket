import mongoose, { Types } from 'mongoose';

import { HttpError, conflict, fieldError, notFound, validationError } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { buildInventoryFingerprint } from '../utils/inventoryIdempotency.js';
import {
  validatePurchaseOrderCancel,
  validatePurchaseOrderClose,
  validatePurchaseOrderIdempotencyHeader,
  validatePurchaseOrderObjectId,
  validatePurchaseOrderReceive
} from '../validators/purchaseOrder.validator.js';
import {
  buildPurchaseOrderNumberIncrement,
  ensurePurchaseOrderNumberCounter,
  readPurchaseOrderNumber
} from '../utils/purchaseOrderNumber.js';

/**
 * Servicio de pedidos de reposición (P3/P4).
 *
 * Crea borradores, confirma `draft → pending` y edita `draft` o `pending`
 * mientras no haya recepciones. No escribe stock, movimientos, ventas ni
 * tickets: esas responsabilidades pertenecen a 05/06/07. La confirmación y la
 * incorporación de productos a un `pending` escriben el guarda técnico de
 * ADR-033 dentro de la misma transacción del pedido.
 */

export const PENDING_EDIT_WITH_RECEIPTS_MESSAGE =
  'El pedido pending ya tiene recepciones y no puede editarse';

const TRANSACTION_OPTIONS = { translateWriteConflict: true };
const RECEIPT_OPERATION = 'purchaseOrders.receipt';
const RECEIPT_MAX_COUNT = 999999999;
// Guarda técnica preventiva: muy por debajo del límite BSON de 16 MB para dejar
// margen a índices, auditoría y crecimiento concurrente del pedido.
const RECEIPT_MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
// API ya incluida en el driver que usa Mongoose; no agrega dependencias.
const BSON = mongoose.mongo?.BSON;
const RECEIPT_READ_MAX_ATTEMPTS = 20;
const RECEIPT_READ_DELAY_MS = 50;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function internalInvalid(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function read(document, field) {
  if (document && typeof document.get === 'function') {
    return document.get(field);
  }
  return document?.[field];
}

function plainOf(value) {
  if (value && typeof value.toObject === 'function') {
    return value.toObject();
  }
  return value;
}

function stringId(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}

function keyOf(value) {
  const id = stringId(value);
  return id === null ? null : id.toLowerCase();
}

function integer(value, field) {
  if (!Number.isSafeInteger(value)) {
    throw internalInvalid(`Dato interno inválido: ${field}`);
  }
  return value;
}

function applySession(query, session) {
  if (session && typeof query?.session === 'function') {
    query.session(session);
  }
  return query;
}

function associatedSupplierKeys(product) {
  const raw = read(product, 'suppliers') ?? [];
  if (!Array.isArray(raw)) {
    throw internalInvalid('Asociación de proveedores inválida');
  }
  return new Set(raw.map(keyOf).filter(Boolean));
}

function warningsForSelection(products, chosenSupplierId) {
  const warnings = new Set();
  const chosenKey = keyOf(chosenSupplierId);

  for (const product of products) {
    const primary = read(product, 'primarySupplier');
    if (primary === null || primary === undefined) {
      warnings.add('Falta la asignación de proveedor principal; se conserva la selección manual');
      continue;
    }
    if (keyOf(primary) !== chosenKey) {
      warnings.add('Proveedor alternativo seleccionado manualmente');
    }
  }

  return [...warnings];
}

/** DTO público: `pending` es derivado y los campos técnicos no se exponen. */
export function toPurchaseOrderDto(order, { warnings = [] } = {}) {
  const source = plainOf(order);
  if (!source || typeof source !== 'object') {
    throw internalInvalid('Pedido interno inválido');
  }

  const items = (source.items ?? []).map((item) => {
    const ordered = integer(item.ordered, 'ordered');
    const received = integer(item.received ?? 0, 'received');
    return {
      productId: stringId(item.productId),
      ordered,
      received,
      pending: Math.max(0, ordered - received)
    };
  });

  const receipts = (source.receipts ?? []).map((receipt) => {
    const clean = { ...receipt };
    delete clean._id;
    delete clean.id;
    delete clean.__v;
    delete clean.idempotencyKey;
    if (Array.isArray(clean.lines)) {
      clean.lines = clean.lines.map((line) => {
        const lineClean = { ...line };
        delete lineClean._id;
        delete lineClean.__v;
        return lineClean;
      });
    }
    return clean;
  });

  const dto = { ...source, items, receipts };
  dto.id = stringId(source.id ?? source._id);
  delete dto._id;
  delete dto.__v;
  delete dto.idempotencyKey;
  delete dto.originRef;
  delete dto.pendingOrderGuardRevision;
  delete dto.save;

  if (warnings.length > 0) {
    dto.warnings = [...warnings];
  }
  return dto;
}

function sameComposition(leftItems, rightItems) {
  const normalize = (items) => items
    .map((item) => ({
      productId: keyOf(item.productId),
      quantity: integer(item.quantity ?? item.ordered, 'quantity')
    }))
    .sort((a, b) => String(a.productId).localeCompare(String(b.productId)));

  const left = normalize(leftItems);
  const right = normalize(rightItems);
  return JSON.stringify(left) === JSON.stringify(right);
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

function hasUnknownCommitResult(error) {
  if (!error) return false;
  const labels = Array.isArray(error.errorLabels) ? error.errorLabels : [];
  return (
    labels.includes('UnknownTransactionCommitResult') ||
    (typeof error.hasErrorLabel === 'function' &&
      error.hasErrorLabel('UnknownTransactionCommitResult'))
  );
}

/**
 * Huella v1 de recepciones (ADR-003). El orden de propiedades lo resuelve
 * `canonicalizeJsonValue`; el orden de líneas se fija aquí por `productId` para
 * que el orden del JSON recibido no altere la huella.
 */
export function buildPurchaseOrderReceiptFingerprint({ orderId, dto } = {}) {
  const items = dto.items
    .map((item) => ({
      productId: String(item.productId).toLowerCase(),
      quantity: item.quantity
    }))
    .sort((left, right) => left.productId.localeCompare(right.productId));

  return buildInventoryFingerprint({
    operation: RECEIPT_OPERATION,
    body: {
      orderId: String(orderId).toLowerCase(),
      items,
      ...(dto.note === undefined ? {} : { note: dto.note })
    }
  });
}

/**
 * P6: resultado del cierre calculado por producto. Un excedente nunca compensa
 * el faltante de otro producto; `none` exige cero unidades recibidas en todos.
 */
export function computeClosureOutcome(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw internalInvalid('Ítems del pedido inválidos');
  }

  let anyReceived = false;
  let allComplete = true;
  for (const item of items) {
    const ordered = integer(read(item, 'ordered'), 'ordered');
    const received = integer(read(item, 'received') ?? 0, 'received');
    if (received > 0) anyReceived = true;
    if (received < ordered) allComplete = false;
  }

  if (!anyReceived) return 'none';
  return allComplete ? 'complete' : 'short';
}

/**
 * Proyección de la recepción tal como Mongoose la persistirá. El subdocumento
 * `receiptSchema` no declara `_id: false`, por lo que `$push` agrega un ObjectId.
 * Todo ObjectId ocupa 12 bytes en BSON, así que la proyección manual con un
 * `_id` mide lo mismo que la instancia casteada sin depender del modelo inyectado.
 */
function projectReceiptForSize(receipt) {
  return { _id: new Types.ObjectId(), ...receipt };
}

/**
 * Tamaño BSON del pedido con la recepción proyectada, antes de escribir stock.
 * `calculateObjectSize` pertenece al driver ya instalado con Mongoose. Si la
 * medición confiable no está disponible, falla o devuelve un valor inválido, se
 * rechaza con error interno controlado: JSON.stringify NO es un respaldo seguro
 * porque puede subestimar la representación BSON persistida.
 */
export function estimateReceiptDocumentBytes(order, receipt, bson = BSON) {
  const source = plainOf(order);
  const projected = {
    ...source,
    receipts: [...(source?.receipts ?? []), projectReceiptForSize(receipt)]
  };

  if (!bson || typeof bson.calculateObjectSize !== 'function') {
    throw internalInvalid('No se pudo medir el documento de la recepción');
  }

  let bytes;
  try {
    bytes = bson.calculateObjectSize(projected);
  } catch {
    throw internalInvalid('No se pudo medir el documento de la recepción');
  }
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw internalInvalid('La medición del documento no es válida');
  }
  return bytes;
}

export function createPurchaseOrderService({
  PurchaseOrderModel,
  SupplierModel,
  ProductModel,
  CounterModel,
  IdempotencyRecordModel,
  inventoryService,
  connection,
  bson = BSON
} = {}) {
  if (!PurchaseOrderModel || !SupplierModel || !ProductModel || !CounterModel || !connection) {
    throw new TypeError('createPurchaseOrderService requiere modelos y connection');
  }

  /**
   * Relectura obligatoria dentro de la sesión de la transacción. En creación
   * y edición de draft los datos inválidos son 400; al confirmar, cualquiera
   * cambio vigente desde el borrador es un conflicto 409.
   */
  async function assertCatalog({ supplierId, items, session, conflictOnInactive = false } = {}) {
    const catalogIssue = (message, field) => (conflictOnInactive
      ? conflict(message)
      : validationError([fieldError(field, message)]));

    const supplierQuery = applySession(SupplierModel.findById(supplierId), session);
    const supplier = await (supplierQuery.lean
      ? supplierQuery.lean()
      : supplierQuery);

    if (!supplier) {
      throw notFound('Proveedor no encontrado');
    }
    if (read(supplier, 'isActive') !== true) {
      throw catalogIssue('El proveedor está inactivo', 'supplierId');
    }

    const productIds = items.map((item) => item.productId);
    const productsQuery = applySession(
      ProductModel.find({ _id: { $in: productIds } }),
      session
    );
    const products = await (productsQuery.lean ? productsQuery.lean() : productsQuery);
    const byId = new Map(products.map((product) => [keyOf(read(product, '_id')), product]));

    for (const [index, item] of items.entries()) {
      const product = byId.get(keyOf(item.productId));
      if (!product) {
        throw notFound('Producto no encontrado');
      }
      if (read(product, 'isActive') !== true) {
        throw catalogIssue('El producto está inactivo', `items[${index}].productId`);
      }
      if (!associatedSupplierKeys(product).has(keyOf(supplierId))) {
        throw catalogIssue(
          'El producto no está asociado al proveedor elegido',
          `items[${index}].productId`
        );
      }
    }

    return { supplier, products, warnings: warningsForSelection(products, supplierId) };
  }

  /**
   * Unión determinista de productos originales y nuevos. `Map` conserva el
   * primer identificador válido por clave y evita duplicar la guarda.
   */
  function productIdsFrom(items) {
    const byKey = new Map();
    for (const item of items ?? []) {
      const productId = stringId(read(item, 'productId'));
      if (!productId) {
        throw internalInvalid('Producto del pedido inválido');
      }
      byKey.set(keyOf(productId), productId);
    }
    return [...byKey.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, productId]) => productId);
  }

  async function assertActiveProducts(productIds, session) {
    if (productIds.length === 0) {
      throw internalInvalid('El pedido no tiene productos');
    }

    const productsQuery = applySession(
      ProductModel.find({ _id: { $in: productIds } }),
      session
    );
    const products = await (productsQuery.lean ? productsQuery.lean() : productsQuery);
    const byId = new Map(products.map((product) => [keyOf(read(product, '_id')), product]));

    for (const productId of productIds) {
      const product = byId.get(keyOf(productId));
      if (!product) {
        throw notFound('Producto no encontrado');
      }
      if (read(product, 'isActive') !== true) {
        throw conflict('El catálogo cambió durante la operación');
      }
    }
  }

  /**
   * P6/Decisión B: cancelación solo con historial vacío. Se comprueban por
   * separado los acumulados `items[].received` y `receipts[]`; una discrepancia
   * interna se rechaza de forma segura, nunca se interpreta como cancelación.
   */
  function assertCleanForCancellation(order) {
    const receipts = read(order, 'receipts') ?? [];
    const items = read(order, 'items');
    if (!Array.isArray(receipts) || !Array.isArray(items) || items.length === 0) {
      throw internalInvalid('Historial del pedido inválido');
    }

    const itemKeys = new Set();
    for (const item of items) {
      const key = keyOf(read(item, 'productId'));
      if (!key) throw internalInvalid('Producto del pedido inválido');
      itemKeys.add(key);
      if (integer(read(item, 'received') ?? 0, 'received') !== 0) {
        throw conflict('El pedido ya tiene unidades recibidas y no puede cancelarse');
      }
    }

    let historyUnits = 0;
    for (const receipt of receipts) {
      const lines = read(receipt, 'lines') ?? [];
      if (!Array.isArray(lines)) throw internalInvalid('Líneas de recepción inválidas');
      for (const line of lines) {
        const key = keyOf(read(line, 'productId'));
        if (!key || !itemKeys.has(key)) {
          throw internalInvalid('El historial de recepciones es inconsistente con el pedido');
        }
        historyUnits += integer(read(line, 'quantity'), 'quantity');
      }
    }

    if (receipts.length > 0 || historyUnits > 0) {
      throw conflict('El pedido tiene recepciones y no puede cancelarse');
    }
  }

  function readReceiptRecord(scope, key, session) {
    const query = applySession(IdempotencyRecordModel.findOne({ scope, key }), session);
    return query;
  }

  async function claimReceiptIdempotency({ scope, key, requestFingerprint, fingerprintVersion, session }) {
    try {
      await IdempotencyRecordModel.create(
        [{ scope, key, requestFingerprint, fingerprintVersion, createdAt: new Date() }],
        { session }
      );
    } catch (error) {
      if (!isIdempotencyDuplicateKeyError(error)) throw error;
      const sentinel = new Error('IDEMPOTENCY_KEY_CONFLICT');
      sentinel.code = 'IDEMPOTENCY_KEY_CONFLICT';
      throw sentinel;
    }
  }

  async function finalizeReceiptIdempotency({ scope, key, resultBody, session }) {
    const result = await IdempotencyRecordModel.updateOne(
      { scope, key },
      { $set: { resultStatus: 201, resultBody } },
      { session }
    );
    if (!result || (result.matchedCount === 0 && result.modifiedCount === 0)) {
      throw conflict('No se pudo confirmar el registro de idempotencia');
    }
  }

  async function resolveReceiptIdempotency({ scope, key, requestFingerprint }) {
    // Relectura acotada en sesiones nuevas: nunca asumir inexistencia por
    // visibilidad diferida ni reejecutar variaciones de stock.
    for (let attempt = 0; attempt < RECEIPT_READ_MAX_ATTEMPTS; attempt += 1) {
      const session = await connection.startSession();
      try {
        const record = await readReceiptRecord(scope, key, session);
        if (record) {
          if (record.requestFingerprint !== requestFingerprint) {
            throw conflict('La Idempotency-Key ya fue usada con una carga distinta');
          }
          if (record.resultStatus === 201 && record.resultBody !== undefined) {
            return record.resultBody;
          }
        }
      } finally {
        await session.endSession();
      }
      await sleep(RECEIPT_READ_DELAY_MS * (attempt + 1));
    }
    return null;
  }

  /**
   * ADR-033: escritura condicional y orden fija. Si otra transacción desactivó
   * el producto, el filtro deja de coincidir y la transacción se aborta.
   */
  async function writePendingGuards(productIds, session) {
    for (const productId of productIds) {
      const result = await ProductModel.updateOne(
        { _id: productId, isActive: true },
        { $inc: { pendingOrderGuardRevision: 1 } },
        { session, timestamps: false }
      );
      const matched = result?.matchedCount ?? result?.n;
      const modified = result?.modifiedCount ?? result?.nModified;
      if (!result || matched === 0 || modified === 0) {
        throw conflict('El catálogo cambió durante la operación');
      }
    }
  }

  async function create({ dto, userId } = {}) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
    }
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }

    // Fuera de la transacción, como exige el diseño: crea el documento con
    // sequence 0 si no existe, sin asignar número ni tocar `saleNumber`.
    await ensurePurchaseOrderNumberCounter(CounterModel);

    return withTransaction(connection, async (session) => {
      const { warnings } = await assertCatalog({
        supplierId: dto.supplierId,
        items: dto.items,
        session
      });

      const { filter, update, options } = buildPurchaseOrderNumberIncrement();
      const counter = await CounterModel.findOneAndUpdate(filter, update, {
        ...options,
        new: true,
        session
      });
      const orderNumber = readPurchaseOrderNumber(counter);

      const order = new PurchaseOrderModel({
        orderNumber,
        supplierId: dto.supplierId,
        status: 'draft',
        items: dto.items.map((item) => ({
          productId: item.productId,
          ordered: item.quantity,
          received: 0
        })),
        createdBy: userId,
        version: 1
      });
      await order.save({ session });

      return toPurchaseOrderDto(order, { warnings });
    }, TRANSACTION_OPTIONS);
  }

  /** Confirmación transaccional: guarda ADR-033 y pedido `pending` juntos. */
  async function confirm({ id, userId } = {}) {
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }

    return withTransaction(connection, async (session) => {
      const order = await applySession(PurchaseOrderModel.findById(id), session);
      if (!order) {
        throw notFound('Pedido no encontrado');
      }

      const status = read(order, 'status');
      if (status === 'pending') {
        throw conflict('El pedido ya fue confirmado');
      }
      if (status === 'received' || status === 'cancelled') {
        throw conflict('El pedido está en un estado terminal y no puede confirmarse');
      }
      if (status !== 'draft') {
        throw conflict('El estado del pedido no permite la confirmación');
      }

      const currentVersion = integer(read(order, 'version'), 'version');
      const items = read(order, 'items');
      if (!Array.isArray(items) || items.length === 0) {
        throw internalInvalid('Ítems del pedido inválidos');
      }

      await assertCatalog({
        supplierId: read(order, 'supplierId'),
        items,
        session,
        conflictOnInactive: true
      });

      // Todas las guardas se escriben antes de persistir el estado `pending`.
      await writePendingGuards(productIdsFrom(items), session);

      const result = await PurchaseOrderModel.updateOne(
        { _id: id, status: 'draft', version: currentVersion },
        {
          $set: {
            status: 'pending',
            confirmedBy: userId,
            confirmedAt: new Date(),
            updatedBy: userId
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!result || (result.matchedCount ?? result.n) !== 1) {
        throw conflict('El pedido cambió durante la confirmación');
      }

      const confirmed = await applySession(PurchaseOrderModel.findById(id), session);
      return toPurchaseOrderDto(confirmed);
    }, TRANSACTION_OPTIONS);
  }

  async function list({ supplierId, status, skip = 0, limit } = {}) {
    const filter = {};
    if (supplierId) filter.supplierId = supplierId;
    if (status) filter.status = status;

    let query = PurchaseOrderModel.find(filter).sort({ createdAt: -1, _id: -1 });
    if (skip) query = query.skip(skip);
    if (limit) query = query.limit(limit);
    const orders = await query.lean();

    return orders.map((order) => toPurchaseOrderDto(order));
  }

  async function getById(id) {
    const order = await PurchaseOrderModel.findById(id).lean();
    if (!order) {
      throw notFound('Pedido no encontrado');
    }
    return toPurchaseOrderDto(order);
  }

  async function update({ id, dto, userId } = {}) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
    }
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }

    return withTransaction(connection, async (session) => {
      const order = await applySession(PurchaseOrderModel.findById(id), session);
      if (!order) {
        throw notFound('Pedido no encontrado');
      }

      const status = read(order, 'status');
      if (status === 'received' || status === 'cancelled') {
        throw conflict('El pedido está en un estado terminal y no puede editarse');
      }
      if (status !== 'draft' && status !== 'pending') {
        throw conflict('El estado del pedido no permite edición');
      }

      const currentVersion = integer(read(order, 'version'), 'version');
      if (dto.version !== currentVersion) {
        throw conflict('La versión indicada no coincide');
      }

      if (status === 'pending') {
        const receipts = read(order, 'receipts') ?? [];
        if (!Array.isArray(receipts)) {
          throw internalInvalid('Recepciones del pedido inválidas');
        }
        if (receipts.length > 0) {
          throw conflict(PENDING_EDIT_WITH_RECEIPTS_MESSAGE);
        }
      }

      const { warnings } = await assertCatalog({
        supplierId: dto.supplierId,
        items: dto.items,
        session
      });

      const currentItems = (read(order, 'items') ?? []).map((item) => ({
        productId: read(item, 'productId'),
        ordered: read(item, 'ordered')
      }));
      if (
        keyOf(read(order, 'supplierId')) === keyOf(dto.supplierId) &&
        sameComposition(currentItems, dto.items)
      ) {
        return toPurchaseOrderDto(order, { warnings });
      }

      if (status === 'pending') {
        // Proteger la unión evita que una baja concurrente de un producto
        // original o incorporado deje un pedido pending desprotegido.
        const affectedIds = productIdsFrom([...currentItems, ...dto.items]);
        await assertActiveProducts(affectedIds, session);
        await writePendingGuards(affectedIds, session);

        const result = await PurchaseOrderModel.updateOne(
          { _id: id, status: 'pending', version: currentVersion },
          {
            $set: {
              supplierId: dto.supplierId,
              items: dto.items.map((item) => ({
                productId: item.productId,
                ordered: item.quantity,
                received: 0
              })),
              updatedBy: userId
            },
            $inc: { version: 1 }
          },
          { session }
        );
        if (!result || (result.matchedCount ?? result.n) !== 1) {
          throw conflict('El pedido cambió durante la edición');
        }

        const edited = await applySession(PurchaseOrderModel.findById(id), session);
        return toPurchaseOrderDto(edited, { warnings });
      }

      // El borrador conserva la persistencia de documento validada en P3.
      order.supplierId = dto.supplierId;
      order.items = dto.items.map((item) => ({
        productId: item.productId,
        ordered: item.quantity,
        received: 0
      }));
      order.updatedBy = userId;
      order.version = currentVersion + 1;
      await order.save({ session });

      return toPurchaseOrderDto(order, { warnings });
    }, TRANSACTION_OPTIONS);
  }

  /**
   * P5: recepción idempotente y transaccional. `InventoryService` sigue siendo
   * el único propietario de stock y movimientos; aquí solo se coordina el
   * pedido, la huella y el resultado reproducible.
   */
  async function receive({ id, dto, idempotencyKey, userId } = {}) {
    if (!IdempotencyRecordModel ||
      !inventoryService ||
      typeof inventoryService.applyStockVariations !== 'function') {
      throw internalInvalid('La recepción requiere IdempotencyRecordModel e inventoryService');
    }

    const orderId = validatePurchaseOrderObjectId(id);
    const key = validatePurchaseOrderIdempotencyHeader(idempotencyKey);
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }
    const normalizedDto = validatePurchaseOrderReceive(dto);
    const { requestFingerprint, fingerprintVersion } = buildPurchaseOrderReceiptFingerprint({
      orderId,
      dto: normalizedDto
    });
    const scope = `${RECEIPT_OPERATION}:${userId}`;

    const runInTransaction = async (session) => {
      const existing = await readReceiptRecord(scope, key, session);
      if (existing) {
        if (existing.requestFingerprint !== requestFingerprint) {
          throw conflict('La Idempotency-Key ya fue usada con una carga distinta');
        }
        if (existing.resultStatus === 201 && existing.resultBody !== undefined) {
          return existing.resultBody;
        }
        const pending = new Error('RECEIPT_IDEMPOTENCY_PENDING');
        pending.code = 'RECEIPT_IDEMPOTENCY_PENDING';
        throw pending;
      }

      await claimReceiptIdempotency({ scope, key, requestFingerprint, fingerprintVersion, session });

      const order = await applySession(PurchaseOrderModel.findById(orderId), session);
      if (!order) {
        throw notFound('Pedido no encontrado');
      }
      if (read(order, 'status') !== 'pending') {
        throw conflict('El pedido no admite recepciones en su estado actual');
      }

      const currentVersion = integer(read(order, 'version'), 'version');
      const items = read(order, 'items');
      if (!Array.isArray(items) || items.length === 0) {
        throw internalInvalid('Ítems del pedido inválidos');
      }
      const receipts = read(order, 'receipts') ?? [];
      if (!Array.isArray(receipts)) {
        throw internalInvalid('Recepciones del pedido inválidas');
      }

      const byKey = new Map();
      items.forEach((item, index) => {
        const productKey = keyOf(read(item, 'productId'));
        if (productKey && !byKey.has(productKey)) byKey.set(productKey, { item, index });
      });

      const details = [];
      const lines = [];
      normalizedDto.items.forEach((line, lineIndex) => {
        const productKey = keyOf(line.productId);
        const current = byKey.get(productKey);
        if (!current) {
          details.push(fieldError(
            `items[${lineIndex}].productId`,
            'El producto no pertenece al pedido'
          ));
          return;
        }
        const receivedBefore = integer(read(current.item, 'received') ?? 0, 'received');
        const receivedAfter = receivedBefore + line.quantity;
        if (!Number.isSafeInteger(receivedAfter) || receivedAfter > RECEIPT_MAX_COUNT) {
          details.push(fieldError(
            `items[${lineIndex}].quantity`,
            'El acumulado recibido supera el máximo permitido'
          ));
          return;
        }
        lines.push({
          productId: line.productId,
          quantity: line.quantity,
          itemIndex: current.index,
          receivedAfter
        });
      });
      if (details.length > 0) throw validationError(details);

      await assertActiveProducts(normalizedDto.items.map((item) => item.productId), session);

      const receiptId = new Types.ObjectId().toString();
      const originRef = `${RECEIPT_OPERATION}:${String(orderId).toLowerCase()}:${receiptId}`;
      const receipt = {
        idempotencyKey: key,
        createdBy: userId,
        createdAt: new Date(),
        originRef,
        ...(normalizedDto.note === undefined ? {} : { note: normalizedDto.note }),
        lines: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity
        }))
      };

      const projectedBytes = estimateReceiptDocumentBytes(order, receipt, bson);
      if (!Number.isSafeInteger(projectedBytes) || projectedBytes > RECEIPT_MAX_DOCUMENT_BYTES) {
        throw conflict('El historial de recepciones alcanzó el límite técnico seguro');
      }

      await inventoryService.applyStockVariations({
        variations: lines.map((line) => ({
          productId: line.productId,
          quantityChange: line.quantity
        })),
        userId,
        originRef,
        movementType: 'purchaseOrderReceipt',
        session
      });

      const increment = { version: 1 };
      for (const line of lines) {
        increment[`items.${line.itemIndex}.received`] = line.quantity;
      }
      const updatedResult = await PurchaseOrderModel.updateOne(
        { _id: orderId, status: 'pending', version: currentVersion },
        {
          $inc: increment,
          $push: { receipts: receipt },
          $set: { updatedBy: userId }
        },
        { session }
      );
      if (!updatedResult || (updatedResult.matchedCount ?? updatedResult.n) !== 1) {
        throw conflict('El pedido cambió durante la recepción');
      }

      const updated = await applySession(PurchaseOrderModel.findById(orderId), session);
      if (!updated) {
        throw internalInvalid('Pedido no encontrado tras la recepción');
      }
      const body = toPurchaseOrderDto(updated);
      await finalizeReceiptIdempotency({ scope, key, resultBody: body, session });
      return body;
    };

    try {
      return await withTransaction(connection, runInTransaction, TRANSACTION_OPTIONS);
    } catch (error) {
      const recoverable =
        error?.code === 'IDEMPOTENCY_KEY_CONFLICT' ||
        error?.code === 'RECEIPT_IDEMPOTENCY_PENDING' ||
        hasUnknownCommitResult(error);
      if (!recoverable) throw error;

      const replay = await resolveReceiptIdempotency({ scope, key, requestFingerprint });
      if (replay) return replay;
      throw new HttpError(
        500,
        'INTERNAL_ERROR',
        'No se pudo confirmar la recepción. Reintente con la misma Idempotency-Key'
      );
    }
  }

  /**
   * P6: cierre administrativo `pending → received`. No es una recepción
   * física: conserva ordered, received, receipts y el número de pedido.
   * No escribe stock, movimientos ni contadores; ADR-033 deja de bloquear
   * porque el guard solo consulta pedidos `pending`.
   */
  async function close({ id, dto, userId } = {}) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw validationError([fieldError('body', 'El cuerpo debe ser un objeto JSON')]);
    }
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }
    const orderId = validatePurchaseOrderObjectId(id);
    const normalized = validatePurchaseOrderClose(dto);

    return withTransaction(connection, async (session) => {
      const order = await applySession(PurchaseOrderModel.findById(orderId), session);
      if (!order) throw notFound('Pedido no encontrado');

      const status = read(order, 'status');
      if (status !== 'pending') {
        if (status === 'draft') throw conflict('El pedido debe confirmarse antes de cerrarse');
        throw conflict('El pedido está en un estado terminal y no puede cerrarse');
      }

      const currentVersion = integer(read(order, 'version'), 'version');
      const closureOutcome = computeClosureOutcome(read(order, 'items'));

      const result = await PurchaseOrderModel.updateOne(
        { _id: orderId, status: 'pending', version: currentVersion },
        {
          $set: {
            status: 'received',
            closureReason: normalized.reason,
            closureOutcome,
            closedBy: userId,
            closedAt: new Date(),
            updatedBy: userId
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!result || (result.matchedCount ?? result.n) !== 1) {
        throw conflict('El pedido cambió durante el cierre');
      }

      const closed = await applySession(PurchaseOrderModel.findById(orderId), session);
      return toPurchaseOrderDto(closed);
    }, TRANSACTION_OPTIONS);
  }

  /**
   * P6: cancelación `draft|pending → cancelled` (Decisión B) sin recepciones.
   * Es atómica y no hace compensaciones: no stock, movimientos ni contador.
   */
  async function cancel({ id, dto, userId } = {}) {
    if (typeof userId !== 'string' || userId.length === 0) {
      throw validationError([fieldError('userId', 'El usuario autenticado es obligatorio')]);
    }
    const orderId = validatePurchaseOrderObjectId(id);
    const normalized = validatePurchaseOrderCancel(dto ?? {});

    return withTransaction(connection, async (session) => {
      const order = await applySession(PurchaseOrderModel.findById(orderId), session);
      if (!order) throw notFound('Pedido no encontrado');

      const status = read(order, 'status');
      if (status !== 'draft' && status !== 'pending') {
        throw conflict('El pedido no admite cancelación en su estado actual');
      }

      assertCleanForCancellation(order);
      const currentVersion = integer(read(order, 'version'), 'version');

      const result = await PurchaseOrderModel.updateOne(
        { _id: orderId, status, version: currentVersion },
        {
          $set: {
            status: 'cancelled',
            cancelledBy: userId,
            cancelledAt: new Date(),
            updatedBy: userId,
            ...(normalized.reason === undefined ? {} : { cancellationReason: normalized.reason })
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!result || (result.matchedCount ?? result.n) !== 1) {
        throw conflict('El pedido cambió durante la cancelación');
      }

      const cancelled = await applySession(PurchaseOrderModel.findById(orderId), session);
      return toPurchaseOrderDto(cancelled);
    }, TRANSACTION_OPTIONS);
  }

  return { create, confirm, list, getById, update, receive, close, cancel };
}
