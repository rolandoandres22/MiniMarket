import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPurchaseOrderReceiptFingerprint,
  createPurchaseOrderService,
  estimateReceiptDocumentBytes
} from '../../src/services/purchaseOrderService.js';

const USER = '507f1f77bcf86cd799439001';
const SUPPLIER = '507f1f77bcf86cd799439101';
const P1 = '507f1f77bcf86cd799439201';
const P2 = '507f1f77bcf86cd799439202';
const FOREIGN = '507f1f77bcf86cd799439209';
const ORDER_ID = '507f1f77bcf86cd799439301';
const KEY = 'receipt-key-1';

function makeQuery(result) {
  const query = {
    session() {
      return query;
    },
    lean() {
      return Promise.resolve(result);
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    }
  };
  return query;
}

function makeConnection({ commitError = null, writeConflict = false } = {}) {
  const calls = { sessions: [], transactions: 0, commits: 0, aborts: 0, ends: 0 };
  const connection = {
    calls,
    async startSession() {
      const session = {
        startTransaction() {
          calls.transactions += 1;
          if (writeConflict) {
            const error = new Error('WriteConflict inyectado');
            error.code = 112;
            error.errorLabels = ['TransientTransactionError'];
            throw error;
          }
          if (calls.transactions === 1 && commitError) {
            session.commitTransaction = () => {
              calls.commits += 1;
              throw commitError;
            };
          }
        },
        commitTransaction() {
          calls.commits += 1;
        },
        abortTransaction() {
          calls.aborts += 1;
        },
        async endSession() {
          calls.ends += 1;
        }
      };
      calls.sessions.push(session);
      return session;
    }
  };
  return connection;
}

function makeIdempotencyModel({ records = new Map(), createHook = null } = {}) {
  const calls = { finds: [], creates: [], updates: [] };
  const recordKey = (scope, key) => `${scope}:${key}`;
  const Model = {
    calls,
    records,
    findOne(filter) {
      calls.finds.push({ ...filter });
      return makeQuery(records.get(recordKey(filter.scope, filter.key)) ?? null);
    },
    async create(docs, options) {
      calls.creates.push({ docs: docs.map((doc) => ({ ...doc })), options });
      if (createHook) {
        await createHook(docs[0], { records, recordKey });
      } else {
        records.set(recordKey(docs[0].scope, docs[0].key), { ...docs[0] });
      }
      return docs;
    },
    async updateOne(filter, update, options) {
      calls.updates.push({ filter, update, options });
      const stored = records.get(recordKey(filter.scope, filter.key));
      if (!stored) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(stored, update.$set);
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
  return Model;
}

function makeOrderModel({ order, updateError = null, matchedCount = 1 } = {}) {
  const current = structuredClone(order);
  const calls = { finds: [], updates: [] };
  const Model = {
    calls,
    current,
    findById(id) {
      calls.finds.push(id);
      return makeQuery(current);
    },
    async updateOne(filter, update, options) {
      calls.updates.push({ filter, update, options });
      if (updateError) throw updateError;
      if (matchedCount !== 1) return { matchedCount, modifiedCount: 0 };
      for (const [path, delta] of Object.entries(update.$inc ?? {})) {
        if (path === 'version') {
          current.version += delta;
          continue;
        }
        const match = /^items\.(\d+)\.received$/.exec(path);
        if (match) current.items[Number(match[1])].received += delta;
      }
      if (update.$push?.receipts) current.receipts.push(structuredClone(update.$push.receipts));
      Object.assign(current, update.$set ?? {});
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
  return Model;
}

function makeProductModel(products) {
  const calls = [];
  return {
    calls,
    find(filter) {
      calls.push(filter);
      const ids = new Set(filter._id.$in.map((id) => String(id).toLowerCase()));
      return makeQuery(products.filter((product) => ids.has(String(product._id).toLowerCase())));
    }
  };
}

function makeInventoryService({ onCall = null } = {}) {
  const calls = [];
  return {
    calls,
    service: {
      async applyStockVariations(payload) {
        calls.push(payload);
        if (onCall) await onCall(payload);
        return [];
      }
    }
  };
}

function baseOrder(overrides = {}) {
  return {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: SUPPLIER,
    status: 'pending',
    version: 2,
    items: [
      { productId: P1, ordered: 20, received: 0 },
      { productId: P2, ordered: 5, received: 0 }
    ],
    receipts: [],
    createdBy: USER,
    ...overrides
  };
}

function setup(overrides = {}) {
  const tx = makeConnection(overrides.connection);
  const Orders = makeOrderModel({
    order: overrides.order ?? baseOrder(),
    updateError: overrides.updateError,
    matchedCount: overrides.matchedCount
  });
  const idem = makeIdempotencyModel(overrides.idempotency);
  const ProductModel = makeProductModel(overrides.products ?? [
    { _id: P1, isActive: true },
    { _id: P2, isActive: true }
  ]);
  const inventory = makeInventoryService({ onCall: overrides.onStockCall });

  const service = createPurchaseOrderService({
    PurchaseOrderModel: Orders,
    SupplierModel: {},
    ProductModel,
    CounterModel: {},
    IdempotencyRecordModel: idem,
    inventoryService: inventory.service,
    connection: tx
  });

  return { service, tx, Orders, idem, ProductModel, inventory };
}

function receivePayload({ dto = {}, ...overrides } = {}) {
  return {
    id: ORDER_ID,
    idempotencyKey: KEY,
    userId: USER,
    ...overrides,
    dto: {
      items: [{ productId: P1, quantity: 4 }],
      ...dto
    }
  };
}

function assertError(promise, status, code) {
  return promise.then(
    () => assert.fail(`Se esperaba error ${status}/${code}`),
    (error) => {
      assert.equal(error.status, status, error.message);
      assert.equal(error.code, code, error.message);
      return error;
    }
  );
}

test('P5-F01: fingerprint v1 ignora el orden de propiedades y fija el orden de líneas por productId', () => {
  const first = buildPurchaseOrderReceiptFingerprint({
    orderId: ORDER_ID,
    dto: { items: [{ productId: P2, quantity: 2 }, { productId: P1, quantity: 1 }], note: '  nota  ' }
  });
  const second = buildPurchaseOrderReceiptFingerprint({
    orderId: ORDER_ID.toUpperCase(),
    dto: { note: '  nota  ', items: [{ quantity: 1, productId: P1 }, { productId: P2, quantity: 2 }] }
  });
  assert.equal(first.fingerprintVersion, '1');
  assert.equal(first.requestFingerprint, second.requestFingerprint);

  const differentNote = buildPurchaseOrderReceiptFingerprint({
    orderId: ORDER_ID,
    dto: { items: [{ productId: P1, quantity: 1 }, { productId: P2, quantity: 2 }], note: 'otra' }
  });
  assert.notEqual(first.requestFingerprint, differentNote.requestFingerprint);
});

test('P5-F02: recepción parcial escribe stock, movimiento, acumulado, receipts y versión en una sola transacción', async () => {
  const ctx = setup();
  const result = await ctx.service.receive(receivePayload({
    dto: { items: [{ productId: P1, quantity: 4 }], note: '  remito 42 ' }
  }));

  assert.equal(result.status, 'pending');
  assert.equal(result.version, 3);
  assert.equal(result.items[0].received, 4);
  assert.equal(result.items[0].pending, 16);
  assert.equal(result.items[1].pending, 5);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].note, 'remito 42');
  assert.match(result.receipts[0].originRef, new RegExp(`^purchaseOrders\\.receipt:${ORDER_ID}:[a-f0-9]{24}$`));
  assert.equal(Object.hasOwn(result.receipts[0], 'idempotencyKey'), false);

  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.inventory.calls[0].movementType, 'purchaseOrderReceipt');
  assert.equal(ctx.inventory.calls[0].originRef, result.receipts[0].originRef);
  assert.equal(ctx.inventory.calls[0].userId, USER);
  assert.equal(ctx.inventory.calls[0].session, ctx.tx.calls.sessions[0]);
  assert.deepEqual(ctx.inventory.calls[0].variations, [
    { productId: P1, quantityChange: 4 }
  ]);

  const update = ctx.Orders.calls.updates[0];
  assert.deepEqual(update.filter, { _id: ORDER_ID, status: 'pending', version: 2 });
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$inc['items.0.received'], 4);
  assert.equal(update.update.$inc['items.1.received'], undefined);
  assert.equal(update.update.$push.receipts.idempotencyKey, KEY);
  assert.equal(update.options.session, ctx.tx.calls.sessions[0]);

  const record = ctx.idem.records.get(`purchaseOrders.receipt:${USER}:${KEY}`);
  assert.equal(record.resultStatus, 201);
  assert.deepEqual(record.resultBody, result);
  assert.equal(record.fingerprintVersion, '1');
  assert.equal(ctx.tx.calls.commits, 1);
  assert.equal(ctx.tx.calls.aborts, 0);
});

test('P5-F03: recepciones sucesivas con claves distintas acumulan sin reescribir el historial', async () => {
  const ctx = setup();
  await ctx.service.receive(receivePayload({
    dto: { items: [{ productId: P1, quantity: 4 }] }
  }));
  const second = await ctx.service.receive(receivePayload({
    idempotencyKey: 'receipt-key-2',
    dto: { items: [{ productId: P1, quantity: 18 }, { productId: P2, quantity: 2 }] }
  }));

  assert.equal(second.items[0].received, 22);
  assert.equal(second.items[0].pending, 0);
  assert.equal(second.items[1].received, 2);
  assert.equal(second.items[1].pending, 3);
  assert.equal(second.receipts.length, 2);
  assert.notEqual(second.receipts[0].originRef, second.receipts[1].originRef);
  assert.equal(ctx.inventory.calls.length, 2);
  assert.equal(ctx.tx.calls.commits, 2);
});

test('P5-F04: replay con la misma clave y carga no vuelve a escribir stock ni movimientos', async () => {
  const savedBody = { id: ORDER_ID, version: 9, receipts: [{ note: 'congelado' }] };
  const ctx = setup({
    idempotency: {
      records: new Map([[
        `purchaseOrders.receipt:${USER}:${KEY}`,
        {
          scope: `purchaseOrders.receipt:${USER}`,
          key: KEY,
          requestFingerprint: buildPurchaseOrderReceiptFingerprint({
            orderId: ORDER_ID,
            dto: { items: [{ productId: P1, quantity: 4 }] }
          }).requestFingerprint,
          resultStatus: 201,
          resultBody: savedBody
        }
      ]])
    }
  });

  const result = await ctx.service.receive(receivePayload());
  assert.deepEqual(result, savedBody);
  assert.equal(ctx.inventory.calls.length, 0);
  assert.equal(ctx.idem.calls.creates.length, 0);
  assert.equal(ctx.idem.calls.updates.length, 0);
  assert.equal(ctx.Orders.calls.updates.length, 0);
  assert.equal(ctx.tx.calls.commits, 1);
});

test('P5-F05: misma clave con carga distinta responde 409 sin escrituras', async () => {
  const ctx = setup({
    idempotency: {
      records: new Map([[
        `purchaseOrders.receipt:${USER}:${KEY}`,
        {
          scope: `purchaseOrders.receipt:${USER}`,
          key: KEY,
          requestFingerprint: 'otra-huella',
          resultStatus: 201,
          resultBody: { id: ORDER_ID }
        }
      ]])
    }
  });

  await assertError(ctx.service.receive(receivePayload()), 409, 'CONFLICT');
  assert.equal(ctx.inventory.calls.length, 0);
  assert.equal(ctx.Orders.calls.updates.length, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
});

test('P5-F06: E11000 acotado se resuelve por relectura en sesión nueva sin reejecutar stock', async () => {
  const initialFingerprint = buildPurchaseOrderReceiptFingerprint({
    orderId: ORDER_ID,
    dto: { items: [{ productId: P1, quantity: 4 }] }
  }).requestFingerprint;
  const savedBody = { id: ORDER_ID, version: 3, replayReal: true };
  const ctx = setup({
    idempotency: {
      createHook: async (doc, { records, recordKey }) => {
        records.set(recordKey(doc.scope, doc.key), {
          ...doc,
          resultStatus: 201,
          resultBody: savedBody
        });
        const error = new Error('duplicate key');
        error.code = 11000;
        error.keyPattern = { scope: 1, key: 1 };
        throw error;
      }
    }
  });

  const result = await ctx.service.receive(receivePayload());
  assert.deepEqual(result, savedBody);
  assert.equal(initialFingerprint.length, 64);
  assert.equal(ctx.inventory.calls.length, 0);
  assert.equal(ctx.Orders.calls.updates.length, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
  assert.equal(ctx.tx.calls.sessions.length, 2);
});

test('P5-F07: commit ambiguo se resuelve por la clave confirmada sin reintento ciego', async () => {
  const error = new Error('commit ambiguo');
  error.errorLabels = ['UnknownTransactionCommitResult'];
  const ctx = setup({ connection: { commitError: error } });

  const result = await ctx.service.receive(receivePayload());
  // El resultado se persistió dentro de la transacción antes del commit ambiguo;
  // la recuperación debe devolver ese cuerpo, no volver a ejecutar el stock.
  assert.equal(result.id, ORDER_ID);
  assert.equal(result.version, 3);
  assert.equal(result.receipts.length, 1);
  assert.equal(ctx.tx.calls.transactions, 1);
  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.Orders.calls.updates.length, 1);
});

test('P5-F08: WriteConflict agotado se traduce a 409 sin escrituras parciales', async () => {
  const ctx = setup({ connection: { writeConflict: true } });
  await assertError(ctx.service.receive(receivePayload()), 409, 'CONFLICT');
  assert.equal(ctx.inventory.calls.length, 0);
  assert.equal(ctx.Orders.calls.updates.length, 0);
  assert.equal(ctx.idem.calls.creates.length, 0);
  assert.equal(ctx.tx.calls.commits, 0);
});

test('P5-F09: fallo de stock después de la lectura aborta sin acumulados ni resultado idempotente', async () => {
  const ctx = setup({
    onStockCall: () => {
      throw new Error('stock-write-failed');
    }
  });
  await assert.rejects(
    () => ctx.service.receive(receivePayload()),
    (error) => error.message === 'stock-write-failed'
  );
  assert.equal(ctx.Orders.calls.updates.length, 0);
  assert.equal(ctx.idem.calls.updates.length, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
  assert.equal(ctx.tx.calls.commits, 0);
});

test('P5-F10: fallo de la escritura del pedido aborta sin confirmar idempotencia', async () => {
  const ctx = setup({ updateError: new Error('order-update-failed') });
  await assert.rejects(
    () => ctx.service.receive(receivePayload()),
    (error) => error.message === 'order-update-failed'
  );
  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.idem.calls.updates.length, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
  assert.equal(ctx.tx.calls.commits, 0);
});

test('P5-F11: estado no pending, producto ajeno e inactivo se rechazan sin stock', async () => {
  const draft = setup({ order: baseOrder({ status: 'draft' }) });
  await assertError(draft.service.receive(receivePayload()), 409, 'CONFLICT');

  const foreign = setup();
  await assertError(
    foreign.service.receive(receivePayload({ dto: { items: [{ productId: FOREIGN, quantity: 1 }] } })),
    400,
    'VALIDATION_ERROR'
  );

  const inactive = setup({
    products: [{ _id: P1, isActive: false }, { _id: P2, isActive: true }]
  });
  await assertError(inactive.service.receive(receivePayload()), 409, 'CONFLICT');

  for (const ctx of [draft, foreign, inactive]) {
    assert.equal(ctx.inventory.calls.length, 0);
    assert.equal(ctx.Orders.calls.updates.length, 0);
    assert.equal(ctx.idem.calls.updates.length, 0);
  }
});

test('P5-F12: acumulado fuera de rango y presupuesto BSON se rechazan antes de escribir', async () => {
  const overflow = setup({
    order: baseOrder({ items: [{ productId: P1, ordered: 20, received: 999999999 }] })
  });
  await assertError(overflow.service.receive(receivePayload()), 400, 'VALIDATION_ERROR');
  assert.equal(overflow.inventory.calls.length, 0);

  const hugeReceipt = { lines: 'x'.repeat(1024) };
  const oversized = setup({
    order: baseOrder({
      receipts: Array.from(
        { length: 13000 },
        () => structuredClone(hugeReceipt)
      )
    })
  });
  const error = await assertError(
    oversized.service.receive(receivePayload()),
    409,
    'CONFLICT'
  );
  assert.match(error.message, /límite técnico/);
  assert.equal(oversized.inventory.calls.length, 0);
  assert.ok(estimateReceiptDocumentBytes(baseOrder(), hugeReceipt) > 0);
});
