import test from 'node:test';
import assert from 'node:assert/strict';

import { createInventoryService } from '../../src/services/inventoryService.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const USER = '507f1f77bcf86cd799439088';

function query(result) {
  return {
    session() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    }
  };
}

function makeModels({ failMovement = false, inconsistent = false } = {}) {
  const calls = {
    reads: [],
    updates: [],
    movements: [],
    idempotencyCreates: 0,
    sessions: 0
  };
  const products = new Map([
    [A, { _id: A, stock: 10, stockRevision: 2 }],
    [B, { _id: B, stock: 4, stockRevision: 0 }]
  ]);

  const ProductModel = {
    findById(id) {
      calls.reads.push(String(id));
      return query(products.get(String(id)) ?? null);
    },
    async findOneAndUpdate(filter, update, options) {
      calls.updates.push({ filter, update, options });
      const id = String(filter._id);
      const current = products.get(id);
      if (!current) return null;
      const delta = update.$inc.stock;
      const stock = current.stock + delta;
      const stockRevision = inconsistent ? current.stockRevision : current.stockRevision + 1;
      products.set(id, { ...current, stock, stockRevision });
      return { _id: id, stock: inconsistent ? stock - delta : stock, stockRevision };
    }
  };

  const StockMovementModel = {
    async create(docs, options) {
      calls.movements.push({ docs, options });
      if (failMovement) throw new Error('movement-failed');
      return docs.map((doc, index) => ({ ...doc, _id: `movement-${index}`, toJSON() { return { ...this, id: this._id }; } }));
    }
  };

  const IdempotencyRecordModel = {
    async create() {
      calls.idempotencyCreates += 1;
      return [];
    }
  };

  const connection = {
    startSession() {
      calls.sessions += 1;
      return { endSession: async () => {} };
    }
  };

  return {
    calls,
    products,
    service: createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection })
  };
}

test('applyStockVariations exige sesión externa y no inicia transacciones', async () => {
  const { calls, service } = makeModels();
  await assert.rejects(
    () => service.applyStockVariations({
      variations: [{ productId: A, quantityChange: -1 }],
      userId: USER,
      originRef: `sales.confirm:${A}`,
      movementType: 'sale'
    }),
    (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
  );
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.movements.length, 0);
  assert.equal(calls.sessions, 0);
});

test('applyStockVariations agrupa duplicados, incrementa una sola revisión y respeta la sesión', async () => {
  const { calls, products, service } = makeModels();
  const session = { id: 'external' };
  const movements = await service.applyStockVariations({
    variations: [
      { productId: A, quantityChange: -2 },
      { productId: B, quantityChange: -1 },
      { productId: A, quantityChange: -3 },
      { productId: A.toUpperCase(), quantityChange: -1 }
    ],
    userId: USER,
    originRef: `sales.confirm:${B}`,
    movementType: 'sale',
    session
  });

  assert.equal(calls.updates.length, 2);
  assert.deepEqual(calls.updates[0].update, { $inc: { stock: -6, stockRevision: 1 } });
  assert.equal(calls.updates[0].options.session, session);
  assert.equal(calls.updates[0].options.timestamps, false);
  assert.equal(calls.movements.length, 2);
  assert.equal(movements.length, 2);
  assert.equal(movements[0].quantityChange, -6);
  assert.equal(movements[0].previousStock, 10);
  assert.equal(movements[0].newStock, 4);
  assert.equal(movements[0].type, 'sale');
  assert.equal(movements[0].originRef, `sales.confirm:${B}`);
  assert.equal(movements[0].userId, USER);
  assert.equal(movements[0].stockRevision, undefined);
  assert.equal(products.get(A).stockRevision, 3);
  assert.equal(products.get(B).stockRevision, 1);
  assert.equal(calls.idempotencyCreates, 0);
  assert.equal(calls.sessions, 0);
});

test('applyStockVariations rechaza variaciones inválidas antes de escribir', async () => {
  const { calls, service } = makeModels();
  const session = {};
  await assert.rejects(
    () => service.applyStockVariations({
      variations: [{ productId: A, quantityChange: 0 }],
      userId: USER,
      originRef: 'sales.confirm:x',
      movementType: 'sale',
      session
    }),
    (error) => error.status === 400 && error.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    () => service.applyStockVariations({
      variations: [{ productId: 'bad', quantityChange: -1 }],
      userId: USER,
      originRef: 'sales.confirm:x',
      movementType: 'sale',
      session
    }),
    (error) => error.status === 400
  );
  assert.equal(calls.updates.length, 0);
  assert.equal(calls.movements.length, 0);
});

test('applyStockVariations rechaza tipo y originRef inválidos, y cancelaciones internas', async () => {
  const { calls, service } = makeModels();
  const base = { variations: [{ productId: A, quantityChange: -1 }], userId: USER, session: {} };
  await assert.rejects(
    () => service.applyStockVariations({ ...base, movementType: 'entry', originRef: 'inventory.entries' }),
    (error) => error.status === 400
  );
  await assert.rejects(
    () => service.applyStockVariations({ ...base, movementType: 'sale', originRef: '' }),
    (error) => error.status === 400
  );
  await assert.rejects(
    () => service.applyStockVariations({
      ...base,
      movementType: 'sale',
      originRef: 'sales.confirm:x',
      variations: [
        { productId: A, quantityChange: -2 },
        { productId: A, quantityChange: 2 }
      ]
    }),
    (error) => error.status === 400
  );
  assert.equal(calls.updates.length, 0);
});

test('applyStockVariations propaga el fallo del movimiento para que el llamador haga rollback', async () => {
  const { service } = makeModels({ failMovement: true });
  await assert.rejects(
    () => service.applyStockVariations({
      variations: [{ productId: A, quantityChange: -1 }],
      userId: USER,
      originRef: `sales.confirm:${B}`,
      movementType: 'sale',
      session: {}
    }),
    /movement-failed/
  );
});

test('applyStockVariations rechaza stockRevision inconsistente tras la actualización', async () => {
  const { service } = makeModels({ inconsistent: true });
  await assert.rejects(
    () => service.applyStockVariations({
      variations: [{ productId: A, quantityChange: -1 }],
      userId: USER,
      originRef: `sales.confirm:${B}`,
      movementType: 'sale',
      session: {}
    }),
    (error) => error.status === 409 && error.code === 'CONFLICT'
  );
});

test('StockMovement admite los tipos comerciales sin exponer revisiones', async () => {
  const { StockMovementModel } = await import('../../src/models/stockMovement.model.js');
  const path = StockMovementModel.schema.path('type');
  assert.deepEqual(path.enumValues, [
    'entry',
    'adjustment',
    'sale',
    'saleCancellation',
    'purchaseOrderReceipt'
  ]);
  assert.equal(StockMovementModel.schema.path('stockRevision'), undefined);
});
