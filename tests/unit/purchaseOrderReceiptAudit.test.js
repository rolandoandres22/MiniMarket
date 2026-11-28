import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import {
  buildPurchaseOrderReceiptFingerprint,
  createPurchaseOrderService,
  estimateReceiptDocumentBytes
} from '../../src/services/purchaseOrderService.js';
import { createInventoryService } from '../../src/services/inventoryService.js';

const USER = '507f1f77bcf86cd799439001';
const OTHER_ORDER = '507f1f77bcf86cd799439302';
const ORDER_ID = '507f1f77bcf86cd799439301';
const P1 = '507f1f77bcf86cd799439201';
const P2 = '507f1f77bcf86cd799439202';
const KEY = 'audit-key';

function makeQuery(result) {
  const query = {
    session() { return query; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return query;
}

function makeConnection({ commitError = null } = {}) {
  const calls = { transactions: 0, commits: 0, aborts: 0, sessions: [] };
  return {
    calls,
    async startSession() {
      const session = {
        startTransaction() {
          calls.transactions += 1;
          if (calls.transactions === 1 && commitError) {
            session.commitTransaction = () => {
              calls.commits += 1;
              throw commitError;
            };
          }
        },
        commitTransaction() { calls.commits += 1; },
        abortTransaction() { calls.aborts += 1; },
        async endSession() {}
      };
      calls.sessions.push(session);
      return session;
    }
  };
}

function makeIdempotencyModel({ records = new Map(), findOneHook = null } = {}) {
  const calls = { creates: [], updates: [], finds: 0 };
  const recordKey = (scope, key) => `${scope}:${key}`;
  return {
    calls,
    records,
    findOne(filter) {
      calls.finds += 1;
      if (findOneHook) {
        const hooked = findOneHook(calls.finds, records.get(recordKey(filter.scope, filter.key)));
        if (hooked !== undefined) return makeQuery(hooked);
      }
      return makeQuery(records.get(recordKey(filter.scope, filter.key)) ?? null);
    },
    async create(docs) {
      calls.creates.push(docs.map((doc) => ({ ...doc })));
      records.set(recordKey(docs[0].scope, docs[0].key), { ...docs[0] });
      return docs;
    },
    async updateOne(filter, update) {
      calls.updates.push({ filter, update });
      const stored = records.get(recordKey(filter.scope, filter.key));
      if (!stored) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(stored, update.$set);
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}

function makeOrderModel(overrides = {}) {
  const current = structuredClone(overrides.order ?? {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: '507f1f77bcf86cd799439101',
    status: 'pending',
    version: 2,
    items: [
      { productId: P1, ordered: 10, received: 2 },
      { productId: P2, ordered: 5, received: 0 }
    ],
    receipts: [],
    createdBy: USER
  });
  const calls = { updates: [] };
  return {
    current,
    calls,
    findById() { return makeQuery(current); },
    async updateOne(filter, update) {
      calls.updates.push({ filter, update });
      for (const [path, delta] of Object.entries(update.$inc ?? {})) {
        if (path === 'version') { current.version += delta; continue; }
        const match = /^items\.(\d+)\.received$/.exec(path);
        if (match) current.items[Number(match[1])].received += delta;
      }
      if (update.$push?.receipts) current.receipts.push(structuredClone(update.$push.receipts));
      Object.assign(current, update.$set ?? {});
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };
}

function makeInventory() {
  const calls = [];
  return {
    calls,
    service: {
      async applyStockVariations(payload) { calls.push(payload); return []; }
    }
  };
}

function setup(overrides = {}) {
  const tx = makeConnection(overrides.connection);
  const Orders = makeOrderModel({ order: overrides.order });
  const idem = makeIdempotencyModel(overrides.idempotency ?? {});
  const ProductModel = {
    find() {
      return makeQuery([
        { _id: P1, isActive: true },
        { _id: P2, isActive: true }
      ]);
    }
  };
  const inventory = makeInventory();
  const service = createPurchaseOrderService({
    PurchaseOrderModel: Orders,
    SupplierModel: {},
    ProductModel,
    CounterModel: {},
    IdempotencyRecordModel: idem,
    inventoryService: inventory.service,
    connection: tx
  });
  return { service, tx, Orders, idem, inventory };
}

function payload({ id = ORDER_ID, key = KEY, items = [{ productId: P1, quantity: 3 }], note } = {}) {
  return {
    id,
    idempotencyKey: key,
    userId: USER,
    dto: { items, ...(note === undefined ? {} : { note }) }
  };
}

async function expectConflict(promise) {
  return promise.then(
    () => assert.fail('Se esperaba 409/CONFLICT'),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'CONFLICT');
      return error;
    }
  );
}

test('AUD-01: igual carga con distinto orden de propiedades y de líneas replaya sin reescribir', async () => {
  const firstDto = {
    items: [{ productId: P1, quantity: 3 }, { productId: P2, quantity: 1 }],
    note: '  remito  '
  };
  const reorderedDto = {
    note: '  remito  ',
    items: [{ productId: P2, quantity: 1 }, { productId: P1, quantity: 3 }]
  };
  assert.equal(
    buildPurchaseOrderReceiptFingerprint({ orderId: ORDER_ID, dto: firstDto }).requestFingerprint,
    buildPurchaseOrderReceiptFingerprint({ orderId: ORDER_ID, dto: reorderedDto }).requestFingerprint
  );

  const ctx = setup();
  const first = await ctx.service.receive(payload({ items: firstDto.items, note: firstDto.note }));
  const replay = await ctx.service.receive(payload({ items: reorderedDto.items, note: reorderedDto.note }));

  assert.deepEqual(replay, first);
  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.Orders.calls.updates.length, 1);
  assert.equal(ctx.idem.calls.creates.length, 1);
});

test('AUD-02: la misma clave en otro pedido del mismo scope responde 409 sin efectos', async () => {
  const ctx = setup();
  const first = await ctx.service.receive(payload());
  const record = ctx.idem.records.get(`purchaseOrders.receipt:${USER}:${KEY}`);

  await expectConflict(ctx.service.receive(payload({ id: OTHER_ORDER })));

  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.Orders.calls.updates.length, 1);
  assert.equal(ctx.idem.calls.creates.length, 1);
  assert.equal(ctx.idem.records.size, 1);
  assert.deepEqual(record.resultBody, first);
});

test('AUD-03: replay posterior a otra recepción devuelve el cuerpo histórico sin nuevas escrituras', async () => {
  const ctx = setup();
  const first = await ctx.service.receive(payload({ key: 'audit-a', items: [{ productId: P1, quantity: 4 }] }));
  const second = await ctx.service.receive(payload({ key: 'audit-b', items: [{ productId: P1, quantity: 3 }] }));
  const replay = await ctx.service.receive(payload({ key: 'audit-a', items: [{ productId: P1, quantity: 4 }] }));

  assert.equal(second.items[0].received, 9);
  assert.deepEqual(replay, first);
  assert.equal(replay.items[0].received, 6);
  assert.equal(replay.receipts.length, 1);
  assert.equal(ctx.inventory.calls.length, 2);
  assert.equal(ctx.Orders.calls.updates.length, 2);
  assert.equal(ctx.idem.calls.creates.length, 2);
  assert.deepEqual(ctx.idem.records.get(`purchaseOrders.receipt:${USER}:audit-a`).resultBody, replay);
});

test('AUD-04: replay ignora el estado actual del pedido y no aplica reglas nuevas', async () => {
  const ctx = setup();
  const first = await ctx.service.receive(payload());
  ctx.Orders.current.status = 'cancelled';
  ctx.Orders.current.items[0].isActive = false;

  const replay = await ctx.service.receive(payload());

  assert.deepEqual(replay, first);
  assert.equal(ctx.inventory.calls.length, 1);
  assert.equal(ctx.Orders.calls.updates.length, 1);
  assert.equal(ctx.idem.calls.updates.length, 1);
});

test('AUD-05: tras commit ambiguo sin resultado visible, el reintento con la misma clave no duplica stock', async () => {
  const error = new Error('commit ambiguo inyectado');
  error.errorLabels = ['UnknownTransactionCommitResult'];
  const savedBody = { id: ORDER_ID, version: 3, receipts: [{ note: 'histórico' }] };
  const firstFingerprint = buildPurchaseOrderReceiptFingerprint({
    orderId: ORDER_ID,
    dto: { items: [{ productId: P1, quantity: 3 }] }
  }).requestFingerprint;
  const ctx = setup({
    connection: { commitError: error },
    idempotency: {
      findOneHook: (call) => call >= 2
        ? {
            scope: `purchaseOrders.receipt:${USER}`,
            key: KEY,
            requestFingerprint: firstFingerprint,
            resultStatus: 201,
            resultBody: savedBody
          }
        : undefined
    }
  });

  const recovered = await ctx.service.receive(payload());
  assert.deepEqual(recovered, savedBody);
  assert.equal(ctx.tx.calls.transactions, 1, 'el commit ambiguo no se reintentó ciegamente');
  const replay = await ctx.service.receive(payload());
  assert.deepEqual(replay, savedBody);

  assert.equal(ctx.inventory.calls.length, 1, 'el stock solo se aplicó en el primer intento');
  assert.equal(ctx.Orders.calls.updates.length, 1);
  assert.equal(ctx.tx.calls.transactions, 2, 'el replay usa su propia transacción, sin reejecutar stock');
});

test('AUD-06: ordered permanece fijo, pending es derivado y no se compensan faltantes entre productos', async () => {
  const ctx = setup();
  const result = await ctx.service.receive(payload({ items: [{ productId: P1, quantity: 3 }] }));

  assert.equal(result.items[0].ordered, 10);
  assert.equal(result.items[0].received, 5);
  assert.equal(result.items[0].pending, 5);
  assert.equal(result.items[1].ordered, 5);
  assert.equal(result.items[1].received, 0);
  assert.equal(result.items[1].pending, 5);
  assert.deepEqual(ctx.inventory.calls[0].variations, [{ productId: P1, quantityChange: 3 }]);
  assert.deepEqual(ctx.Orders.calls.updates[0].update.$inc, {
    version: 1,
    'items.0.received': 3
  });
});

test('AUD-07: el presupuesto BSON mide la representación real del driver y sigue bloqueando antes de stock', async () => {
  const receipt = { idempotencyKey: KEY, createdAt: new Date(), lines: [{ productId: P1, quantity: 3 }] };
  const order = {
    _id: new mongoose.Types.ObjectId(ORDER_ID),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    items: [{ productId: new mongoose.Types.ObjectId(P1), ordered: 10, received: 0 }],
    receipts: []
  };
  const projected = {
    ...order,
    receipts: [{ _id: new mongoose.Types.ObjectId(), ...receipt }]
  };
  const expected = mongoose.mongo.BSON.calculateObjectSize(projected);
  const measured = estimateReceiptDocumentBytes(order, receipt);
  const jsonBytes = Buffer.byteLength(JSON.stringify(projected), 'utf8');

  assert.equal(measured, expected);
  assert.ok(measured > 0);
  assert.ok(measured < jsonBytes, 'BSON debe ser menor que el respaldo JSON con ObjectId/fechas');

  const oversized = setup({
    order: {
      _id: ORDER_ID,
      supplierId: '507f1f77bcf86cd799439101',
      status: 'pending',
      version: 2,
      items: [{ productId: P1, ordered: 1, received: 0 }],
      receipts: Array.from({ length: 13000 }, () => ({ lines: 'x'.repeat(1024) })),
      createdBy: USER
    }
  });
  const error = await oversized.service.receive(payload()).then(
    () => assert.fail('Se esperaba 409 por presupuesto BSON'),
    (thrown) => thrown
  );
  assert.equal(error.status, 409);
  assert.equal(oversized.inventory.calls.length, 0);
});

test('AUD-08: applyStockVariations admite saldo negativo y encadena previousStock/newStock sin transacción propia', async () => {
  const products = new Map([[P1, { _id: P1, stock: -5, stockRevision: 4 }]]);
  const calls = { updates: [], movements: [], idempotency: 0, sessions: 0 };
  const ProductModel = {
    findById(id) { return makeQuery(products.get(String(id))); },
    async findOneAndUpdate(filter, update, options) {
      calls.updates.push({ update, options });
      const current = products.get(String(filter._id));
      const stock = current.stock + update.$inc.stock;
      const stockRevision = current.stockRevision + update.$inc.stockRevision;
      products.set(String(filter._id), { ...current, stock, stockRevision });
      return { _id: filter._id, stock, stockRevision };
    }
  };
  const StockMovementModel = {
    async create(docs) { calls.movements.push(...docs); return docs; }
  };
  const service = createInventoryService({
    ProductModel,
    StockMovementModel,
    IdempotencyRecordModel: { async create() { calls.idempotency += 1; return []; } },
    connection: { startSession() { calls.sessions += 1; return { endSession() {} }; } }
  });
  const session = { id: 'externa' };

  await service.applyStockVariations({
    variations: [{ productId: P1, quantityChange: 3 }],
    userId: USER,
    originRef: `purchaseOrders.receipt:${ORDER_ID}:a`,
    movementType: 'purchaseOrderReceipt',
    session
  });
  await service.applyStockVariations({
    variations: [{ productId: P1, quantityChange: 2 }],
    userId: USER,
    originRef: `purchaseOrders.receipt:${ORDER_ID}:b`,
    movementType: 'purchaseOrderReceipt',
    session
  });

  assert.deepEqual(calls.movements.map((movement) => [
    movement.previousStock, movement.newStock, movement.quantityChange
  ]), [[-5, -2, 3], [-2, 0, 2]]);
  assert.equal(products.get(P1).stockRevision, 6);
  assert.equal(calls.updates.length, 2);
  assert.ok(calls.updates.every((call) => call.options.session === session && call.options.timestamps === false));
  assert.equal(calls.idempotency, 0);
  assert.equal(calls.sessions, 0);
  assert.ok(calls.movements.every((movement) => movement.type === 'purchaseOrderReceipt'));
});
