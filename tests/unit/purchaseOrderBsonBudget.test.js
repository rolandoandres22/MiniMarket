import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createPurchaseOrderService, estimateReceiptDocumentBytes } from '../../src/services/purchaseOrderService.js';

const USER = '507f1f77bcf86cd799439001';
const ORDER_ID = '507f1f77bcf86cd799439301';
const P1 = '507f1f77bcf86cd799439201';
const KEY = 'bson-audit-key';
const BSON = mongoose.mongo.BSON;

function query(result) {
  const value = {
    session() { return value; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return value;
}

function makeConnection() {
  return {
    async startSession() {
      return {
        startTransaction() {},
        commitTransaction() {},
        abortTransaction() {},
        async endSession() {}
      };
    }
  };
}

function setup(overrides = {}) {
  const order = structuredClone(overrides.order ?? {
    _id: ORDER_ID,
    supplierId: '507f1f77bcf86cd799439101',
    status: 'pending',
    version: 2,
    items: [{ productId: P1, ordered: 10, received: 0 }],
    receipts: [],
    createdBy: USER
  });
  const calls = { variations: [], updates: [], movements: 0, idempotencyConfirmed: 0 };
  const Orders = {
    current: order,
    calls,
    findById() { return query(order); },
    async updateOne(filter, update) { calls.updates.push(update); return { matchedCount: 1 }; }
  };
  const inventoryService = {
    async applyStockVariations(payload) { calls.variations.push(payload); calls.movements += 1; }
  };
  const IdempotencyRecordModel = {
    findOne() { return query(null); },
    async create() { return []; },
    async updateOne() { calls.idempotencyConfirmed += 1; return { matchedCount: 1 }; }
  };
  const bson = overrides.bson ?? { calculateObjectSize: (value) => BSON.calculateObjectSize(value) };
  const service = createPurchaseOrderService({
    PurchaseOrderModel: Orders,
    SupplierModel: {},
    ProductModel: { find() { return query([{ _id: P1, isActive: true }]); } },
    CounterModel: {},
    IdempotencyRecordModel,
    inventoryService,
    connection: makeConnection(),
    bson
  });
  return { service, calls, order, bson };
}

function receive(service) {
  return service.receive({
    id: ORDER_ID,
    idempotencyKey: KEY,
    userId: USER,
    dto: { items: [{ productId: P1, quantity: 3 }] }
  });
}

test('BSON-01: la medición válida coincide con el driver y refleja el _id que agrega Mongoose', () => {
  const receipt = {
    idempotencyKey: KEY,
    createdBy: USER,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    originRef: `purchaseOrders.receipt:${ORDER_ID}:x`,
    lines: [{ productId: P1, quantity: 3 }]
  };
  const order = { _id: ORDER_ID, items: [], receipts: [] };
  const withoutId = BSON.calculateObjectSize({ ...order, receipts: [receipt] });
  const measured = estimateReceiptDocumentBytes(order, receipt);
  const withId = BSON.calculateObjectSize({
    ...order,
    receipts: [{ _id: new mongoose.Types.ObjectId(), ...receipt }]
  });

  assert.equal(measured, withId);
  assert.ok(measured > withoutId, 'la proyección debe incluir el _id persistido');
});

test('BSON-02: un documento dentro del límite se mide y se admite', async () => {
  const ctx = setup();
  await receive(ctx.service);

  assert.equal(ctx.calls.variations.length, 1);
  assert.equal(ctx.calls.updates.length, 1);
  assert.equal(ctx.calls.updates[0].$inc.version, 1);
  assert.equal(ctx.calls.updates[0].$inc['items.0.received'], 3);
});

test('BSON-03: un documento que supera el límite se rechaza con 409 antes de escribir', async () => {
  const ctx = setup({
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

  const error = await receive(ctx.service).then(
    () => assert.fail('Se esperaba 409'),
    (thrown) => thrown
  );
  assert.equal(error.status, 409);
  assert.equal(error.code, 'CONFLICT');
  assert.equal(ctx.calls.variations.length, 0);
  assert.equal(ctx.calls.updates.length, 0);
});

test('BSON-04: fallo de la medición produjo 500 controlado sin detalles de serialización', async () => {
  const ctx = setup({ bson: { calculateObjectSize() { throw new Error('detalle interno BSON'); } } });
  assert.throws(
    () => estimateReceiptDocumentBytes(ctx.order, { lines: [] }, ctx.bson),
    /No se pudo medir el documento/
  );

  const error = await receive(ctx.service).then(
    () => assert.fail('Se esperaba 500'),
    (thrown) => thrown
  );
  assert.equal(error.status, 500);
  assert.equal(error.code, 'INTERNAL_ERROR');
  assert.equal(error.message.includes('detalle interno BSON'), false);
  assert.deepEqual(error.details, []);
});

test('BSON-05: un resultado BSON inválido se rechaza con 500 controlado', async () => {
  const ctx = setup({ bson: { calculateObjectSize: () => Number.NaN } });
  assert.throws(
    () => estimateReceiptDocumentBytes(ctx.order, { lines: [] }, ctx.bson),
    /La medición del documento no es válida/
  );

  const error = await receive(ctx.service).then(
    () => assert.fail('Se esperaba 500'),
    (thrown) => thrown
  );
  assert.equal(error.status, 500);
  assert.equal(error.code, 'INTERNAL_ERROR');
});

test('BSON-06: fallo de medición no aplica variaciones de stock', async () => {
  const ctx = setup({ bson: { calculateObjectSize() { throw new Error('BSON roto'); } } });
  await receive(ctx.service).catch(() => {});

  assert.equal(ctx.calls.variations.length, 0);
  assert.equal(ctx.calls.movements, 0);
});

test('BSON-07: fallo de medición no persiste recepción ni confirma idempotencia', async () => {
  const ctx = setup({ bson: { calculateObjectSize: () => -1 } });
  await receive(ctx.service).catch(() => {});

  assert.equal(ctx.calls.updates.length, 0);
  assert.equal(ctx.calls.idempotencyConfirmed, 0);
  assert.equal(ctx.order.receipts.length, 0);
  assert.equal(ctx.order.items[0].received, 0);
});
