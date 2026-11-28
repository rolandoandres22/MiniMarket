import test from 'node:test';
import assert from 'node:assert/strict';

import { createInventoryService } from '../../src/services/inventoryService.js';

function makeSession(id = 's1') {
  return {
    id,
    startTransaction() {},
    async commitTransaction() {},
    async abortTransaction() {},
    async endSession() {}
  };
}

function makeConnection(sessions = []) {
  return {
    startSession: async () => {
      const s = makeSession(`s${sessions.length + 1}`);
      sessions.push(s);
      return s;
    }
  };
}

function makeModels({ product, onUpdate, onCreateMovement, onCreateIdem, onUpdateIdem, onFindIdem } = {}) {
  const calls = { update: [], createMovement: [], createIdem: [], updateIdem: [], findIdem: [] };
  const ProductModel = {
    findById: (id) => ({
      session() { return this; },
      async then(resolve, reject) {
        try { resolve(typeof product === 'function' ? await product(id) : product); } catch (e) { reject(e); }
      }
    }),
    findOneAndUpdate: async (filter, update, opts) => {
      calls.update.push({ filter, update, opts });
      if (onUpdate) return onUpdate({ filter, update, opts });
      const current = typeof product === 'function' ? await product(filter._id) : { ...product };
      const stock = (current.stock ?? 0) + (update.$inc?.stock ?? 0);
      const stockRevision = (current.stockRevision ?? 0) + (update.$inc?.stockRevision ?? 0);
      return { ...current, _id: filter._id, stock, stockRevision };
    }
  };
  const StockMovementModel = {
    create: async (docs, opts) => {
      calls.createMovement.push({ docs, opts });
      if (onCreateMovement) return onCreateMovement({ docs, opts });
      return [{ ...docs[0], _id: 'mov1', toJSON() { const { _id, ...r } = this; return { id: String(_id), ...r }; } }];
    }
  };
  const IdempotencyRecordModel = {
    create: async (docs, opts) => {
      calls.createIdem.push({ docs, opts });
      if (onCreateIdem) return onCreateIdem({ docs, opts });
      return [{ ...docs[0], _id: 'idem1' }];
    },
    updateOne: async (filter, update, opts) => {
      calls.updateIdem.push({ filter, update, opts });
      if (onUpdateIdem) return onUpdateIdem({ filter, update, opts });
      return { matchedCount: 1, modifiedCount: 1 };
    },
    findOne: (filter) => ({
      session() { return this; },
      async then(resolve, reject) {
        try {
          calls.findIdem.push({ filter });
          resolve(onFindIdem ? await onFindIdem(filter) : null);
        } catch (e) { reject(e); }
      }
    })
  };
  return { ProductModel, StockMovementModel, IdempotencyRecordModel, calls };
}

test('registerEntry: ingreso normal actualiza stock, crea movimiento e idempotencia en misma sesión', async () => {
  const sessions = [];
  const connection = makeConnection(sessions);
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 10, stockRevision: 2, version: 3, updatedAt: new Date('2026-01-01') }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 5, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k1' });

  assert.equal(res.replayed, false);
  assert.equal(res.status, 201);
  assert.equal(res.body.previousStock, 10);
  assert.equal(res.body.newStock, 15);
  assert.equal(res.body.movement.quantityChange, 5);
  assert.equal(calls.update.length, 1);
  assert.deepEqual(calls.update[0].update.$inc, { stock: 5, stockRevision: 1 });
  assert.equal(calls.update[0].opts.timestamps, false);
  assert.equal(calls.createMovement.length, 1);
  assert.equal(calls.createIdem.length, 1);
  assert.equal(calls.updateIdem.length, 1);
  assert.equal(calls.update[0].opts.session, calls.createMovement[0].opts.session);
  assert.equal(calls.update[0].opts.session, calls.createIdem[0].opts.session);
});

test('registerEntry: ingreso sobre saldo negativo -5 + 10 = 5', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: -5, stockRevision: 0 }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 10, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-neg' });
  assert.equal(res.body.previousStock, -5);
  assert.equal(res.body.newStock, 5);
  assert.equal(res.body.movement.quantityChange, 10);
});

test('registerAdjustment: ajuste positivo y negativo, reason normalizado en fingerprint por caller', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 5, stockRevision: 1 }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const pos = await service.registerAdjustment({ productId: '507f1f77bcf86cd799439011', quantityChange: 3, reason: 'Conteo', userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-pos' });
  assert.equal(pos.body.previousStock, 5);
  assert.equal(pos.body.newStock, 8);
  assert.equal(calls.createMovement[0].docs[0].type, 'adjustment');
  assert.equal(calls.createMovement[0].docs[0].originRef, 'inventory.adjustments');
});

test('registerAdjustment: ajuste negativo produce delta con signo', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 5, stockRevision: 0 }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerAdjustment({ productId: '507f1f77bcf86cd799439011', quantityChange: -2, reason: 'Rotura', userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-neg-adj' });
  assert.equal(res.body.previousStock, 5);
  assert.equal(res.body.newStock, 3);
  assert.equal(res.body.movement.quantityChange, -2);
});

test('producto inexistente devuelve 404 y no escribe', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({ product: null });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439099', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k404' }),
    (e) => e.status === 404 && e.code === 'NOT_FOUND'
  );
  assert.equal(calls.update.length, 0);
  assert.equal(calls.createMovement.length, 0);
});

test('producto inactivo permitido: operación no rechaza por isActive', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0, isActive: false }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-inactive' });
  assert.equal(res.status, 201);
  assert.equal(res.body.newStock, 2);
});

test('saldo resultante inseguro rechaza sin escrituras de stock/movimiento', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: Number.MAX_SAFE_INTEGER, stockRevision: 0 }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-unsafe' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR'
  );
  assert.equal(calls.update.length, 0);
  assert.equal(calls.createMovement.length, 0);
});

test('stockRevision insegura rechaza sin escrituras', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: Number.MAX_SAFE_INTEGER }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-rev' }),
    (e) => e.status === 400
  );
  assert.equal(calls.update.length, 0);
});

test('fallo al persistir movimiento propaga error (rollback lo maneja withTransaction)', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0 },
    onCreateMovement: async () => { throw new Error('boom-movement'); }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(() => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-mov-fail' }), /boom-movement/);
});

test('fallo al persistir idempotencia final propaga error', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0 },
    onUpdateIdem: async () => { throw new Error('boom-idem'); }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(() => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-idem-fail' }), /boom-idem/);
});

test('replay idéntico: misma clave y payload no genera nuevas escrituras de stock/movimiento', async () => {
  const connection = makeConnection();
  const existing = {
    requestFingerprint: null,
    resultStatus: 201,
    resultBody: { productId: '507f1f77bcf86cd799439011', previousStock: 1, newStock: 2, movement: { id: 'm1' } }
  };
  // calculamos fingerprint real para que coincida
  const { buildInventoryFingerprint } = await import('../../src/utils/inventoryIdempotency.js');
  existing.requestFingerprint = buildInventoryFingerprint({ operation: 'inventory.entry', body: { productId: '507f1f77bcf86cd799439011', quantity: 1 } }).requestFingerprint;

  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 99, stockRevision: 0 },
    onCreateIdem: async () => { const e = new Error('dup'); e.code = 11000; e.keyPattern = { scope: 1, key: 1 }; throw e; },
    onFindIdem: async () => existing
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-replay' });
  assert.equal(res.replayed, true);
  assert.equal(res.status, 201);
  assert.equal(res.body.newStock, 2);
  assert.equal(calls.update.length, 0);
  assert.equal(calls.createMovement.length, 0);
});

test('misma clave con payload distinto devuelve 409 y no escribe stock/movimiento', async () => {
  const connection = makeConnection();
  const { buildInventoryFingerprint } = await import('../../src/utils/inventoryIdempotency.js');
  const existing = {
    requestFingerprint: buildInventoryFingerprint({ operation: 'inventory.entry', body: { productId: '507f1f77bcf86cd799439011', quantity: 2 } }).requestFingerprint,
    resultStatus: 201,
    resultBody: { ok: true }
  };
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0 },
    onCreateIdem: async () => { const e = new Error('dup'); e.code = 11000; e.keyPattern = { scope: 1, key: 1 }; throw e; },
    onFindIdem: async () => existing
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-diff' }),
    (e) => e.status === 409
  );
  assert.equal(calls.update.length, 0);
  assert.equal(calls.createMovement.length, 0);
});

test('sesión externa: no inicia/commit/abort transacción del llamador', async () => {
  const external = { id: 'ext', startTransaction: () => { throw new Error('no'); }, commitTransaction: async () => { throw new Error('no'); }, abortTransaction: async () => { throw new Error('no'); }, endSession: async () => {} };
  const connection = { startSession: async () => { throw new Error('should not start'); } };
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-ext', session: external });
  assert.equal(res.status, 201);
  assert.equal(calls.update[0].opts.session, external);
  assert.equal(calls.createMovement[0].opts.session, external);
  assert.equal(calls.createIdem[0].opts.session, external);
});

test('no altera version ni updatedAt del producto (solo $inc stock/stockRevision, timestamps:false)', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0, version: 7, updatedAt: new Date('2026-01-01') }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-ver' });
  assert.deepEqual(calls.update[0].update, { $inc: { stock: 1, stockRevision: 1 } });
  assert.equal(calls.update[0].opts.timestamps, false);
});

test('reintento transaccional: TransientTransactionError reintenta y no duplica', async () => {
  const sessions = [];
  const connection = makeConnection(sessions);
  let attempts = 0;
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 },
    onCreateMovement: async ({ docs, opts }) => {
      attempts++;
      if (attempts === 1) {
        const e = new Error('transient');
        e.errorLabels = ['TransientTransactionError'];
        throw e;
      }
      return [{ ...docs[0], _id: 'mov1', toJSON() { const { _id, ...r } = this; return { id: String(_id), ...r }; } }];
    }
  });
  // reset claim on retry: first attempt aborts tx so claim rolled back; our mock create always succeeds
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const res = await service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-retry' });
  assert.equal(res.status, 201);
  assert.equal(attempts, 2);
  assert.equal(calls.update.length, 2); // reejecutó operación completa
});

test('no filtra Idempotency-Key ni fingerprint en respuestas ni errores', async () => {
  const connection = makeConnection();
  const { buildInventoryFingerprint } = await import('../../src/utils/inventoryIdempotency.js');
  const existing = {
    requestFingerprint: buildInventoryFingerprint({ operation: 'inventory.entry', body: { productId: '507f1f77bcf86cd799439011', quantity: 2 } }).requestFingerprint,
    resultStatus: 201,
    resultBody: { ok: true }
  };
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 1, stockRevision: 0 },
    onCreateIdem: async () => { const e = new Error('dup'); e.code = 11000; e.keyPattern = { scope: 1, key: 1 }; throw e; },
    onFindIdem: async () => existing
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  const key = 'SUPER-SECRET-KEY';
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: key }),
    (e) => {
      const text = JSON.stringify(e);
      assert.equal(text.includes(key), false);
      assert.equal(text.includes(existing.requestFingerprint), false);
      return e.status === 409;
    }
  );
});

test('validación de entrada al servicio: rechaza quantity fuera de contrato antes de tocar DB', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({ product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 } });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 0, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-bad-q' }),
    (e) => e.status === 400 && e.code === 'VALIDATION_ERROR'
  );
  assert.equal(calls.createIdem.length, 0);
  assert.equal(calls.update.length, 0);
});

test('validación de entrada al servicio: rechaza adjustment sin reason normalizable', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({ product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 } });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerAdjustment({ productId: '507f1f77bcf86cd799439011', quantityChange: 1, reason: '   ', userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-bad-r' }),
    (e) => e.status === 400
  );
  assert.equal(calls.createIdem.length, 0);
});

test('sesión participante con conflicto idempotencia: propaga error para que el llamador aborte la tx', async () => {
  const external = { id: 'ext', inTransaction: () => true };
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 },
    onCreateIdem: async () => { const e = new Error('dup'); e.code = 11000; e.keyPattern = { scope: 1, key: 1 }; throw e; }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-part-conf', session: external }),
    (e) => e.status === 409 && /debe abortarse/i.test(e.message)
  );
});

test('E11000 de otro índice no se trata como conflicto de idempotencia', async () => {
  const connection = makeConnection();
  const { ProductModel, StockMovementModel, IdempotencyRecordModel, calls } = makeModels({
    product: { _id: '507f1f77bcf86cd799439011', stock: 0, stockRevision: 0 },
    onCreateMovement: async () => { const e = new Error('dup other'); e.code = 11000; e.keyPattern = { productId: 1, timestamp: -1 }; throw e; }
  });
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await assert.rejects(
    () => service.registerEntry({ productId: '507f1f77bcf86cd799439011', quantity: 1, userId: '507f1f77bcf86cd799439012', idempotencyKey: 'k-other-e11000' }),
    (e) => e.code === 11000
  );
});


test('getStock: devuelve saldo actual y permite negativo', async () => {
  const connection = makeConnection();
  const ProductModel = {
    findById: (id) => ({ session() { return this; }, then(r){ r({ _id: id, stock: -5 }); } })
  };
  const service = createInventoryService({ ProductModel, StockMovementModel: { create: async()=>[] }, IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne:()=>({session(){return this;},then(r){r(null)}}) }, connection });
  const res = await service.getStock({ productId: '507f1f77bcf86cd799439011' });
  assert.deepEqual(res, { productId: '507f1f77bcf86cd799439011', stock: -5 });
});

test('getStock: 404 si producto no existe, 400 si id inválido', async () => {
  const connection = makeConnection();
  const ProductModel = { findById: () => ({ session() { return this; }, then(r){ r(null); } }) };
  const service = createInventoryService({ ProductModel, StockMovementModel: { create: async()=>[] }, IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne:()=>({session(){return this;},then(r){r(null)}}) }, connection });
  await assert.rejects(() => service.getStock({ productId: '507f1f77bcf86cd799439099' }), (e) => e.status === 404);
  await assert.rejects(() => service.getStock({ productId: 'bad' }), (e) => e.status === 400);
});

test('listMovements: orden timestamp DESC,_id DESC, paginación default y envelope', async () => {
  const connection = makeConnection();
  const rows = [
    { _id: 'b', productId: '507f1f77bcf86cd799439011', type: 'adjustment', quantityChange: -1, previousStock: 9, newStock: 8, userId: 'u', reason: 'r', originRef: 'inventory.adjustments', timestamp: new Date('2026-01-02'), toJSON(){ return { id: 'b', productId: this.productId, type: this.type, quantityChange: this.quantityChange, previousStock: this.previousStock, newStock: this.newStock, userId: this.userId, reason: this.reason, originRef: this.originRef, timestamp: this.timestamp }; } },
    { _id: 'a', productId: '507f1f77bcf86cd799439011', type: 'entry', quantityChange: 10, previousStock: -1, newStock: 9, userId: 'u', reason: null, originRef: 'inventory.entries', timestamp: new Date('2026-01-01'), toJSON(){ return { id: 'a', productId: this.productId, type: this.type, quantityChange: this.quantityChange, previousStock: this.previousStock, newStock: this.newStock, userId: this.userId, reason: this.reason, originRef: this.originRef, timestamp: this.timestamp }; } }
  ];
  const calls = {};
  const ProductModel = { findById: (id) => ({ session() { return this; }, then(r){ r({ _id: id, stock: 8 }); } }) };
  const StockMovementModel = {
    create: async()=>[],
    find: (filter) => {
      calls.filter = filter;
      const q = {
        sort(s){ calls.sort = s; return q; },
        skip(n){ calls.skip = n; return q; },
        limit(n){ calls.limit = n; return q; },
        then(r){ r(rows); }
      };
      return q;
    },
    countDocuments: async (filter) => { calls.countFilter = filter; return 2; }
  };
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne:()=>({session(){return this;},then(r){r(null)}}) }, connection });
  const res = await service.listMovements({ productId: '507f1f77bcf86cd799439011' });
  assert.deepEqual(calls.sort, { timestamp: -1, _id: -1 });
  assert.equal(calls.skip, 0);
  assert.equal(calls.limit, 20);
  assert.equal(res.page, 1);
  assert.equal(res.limit, 20);
  assert.equal(res.total, 2);
  assert.equal(res.totalPages, 1);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].id, 'b');
});

test('listMovements: paginación max 100, rechaza extremos inseguros/inválidos, 404 producto inexistente', async () => {
  const connection = makeConnection();
  const ProductModel = { findById: (id) => ({ session() { return this; }, then(r){ r(id === '507f1f77bcf86cd799439011' ? { _id: id, stock: 0 } : null); } }) };
  const StockMovementModel = { create: async()=>[], find: () => ({ sort(){return this;}, skip(){return this;}, limit(){return this;}, then(r){r([])} }), countDocuments: async()=>0 };
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne:()=>({session(){return this;},then(r){r(null)}}) }, connection });
  await assert.rejects(() => service.listMovements({ productId: '507f1f77bcf86cd799439011', page: 0, limit: 20 }), (e)=>e.status===400);
  await assert.rejects(() => service.listMovements({ productId: '507f1f77bcf86cd799439011', page: 1, limit: 101 }), (e)=>e.status===400);
  await assert.rejects(() => service.listMovements({ productId: '507f1f77bcf86cd799439011', page: Number.MAX_SAFE_INTEGER, limit: 100 }), (e)=>e.status===400);
  await assert.rejects(() => service.listMovements({ productId: '507f1f77bcf86cd799439099' }), (e)=>e.status===404);
  const ok = await service.listMovements({ productId: '507f1f77bcf86cd799439011', page: 1, limit: 100 });
  assert.deepEqual(ok, { items: [], page: 1, limit: 100, total: 0, totalPages: 0 });
});

test('getStock/listMovements: no realizan escrituras', async () => {
  const connection = makeConnection();
  const calls = { update: 0, createMov: 0, createIdem: 0, updateIdem: 0 };
  const ProductModel = {
    findById: (id) => ({ session() { return this; }, then(r){ r({ _id: id, stock: 3 }); } }),
    findOneAndUpdate: async () => { calls.update++; }
  };
  const StockMovementModel = {
    create: async () => { calls.createMov++; return []; },
    find: () => ({ sort(){return this;}, skip(){return this;}, limit(){return this;}, then(r){r([])} }),
    countDocuments: async()=>0
  };
  const IdempotencyRecordModel = { create: async()=>{ calls.createIdem++; }, updateOne: async()=>{ calls.updateIdem++; return {matchedCount:1}; }, findOne:()=>({session(){return this;},then(r){r(null)}}) };
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  await service.getStock({ productId: '507f1f77bcf86cd799439011' });
  await service.listMovements({ productId: '507f1f77bcf86cd799439011' });
  assert.deepEqual(calls, { update: 0, createMov: 0, createIdem: 0, updateIdem: 0 });
});

const QUERY_PRODUCT = '507f1f77bcf86cd799439011';
const OTHER_PRODUCT = '507f1f77bcf86cd799439099';

function queryMovement(id, timestamp, productId = QUERY_PRODUCT) {
  return {
    _id: id,
    productId,
    type: 'entry',
    quantityChange: 1,
    previousStock: 0,
    newStock: 1,
    timestamp,
    toJSON() {
      return {
        id: this._id,
        productId: this.productId,
        type: this.type,
        quantityChange: this.quantityChange,
        previousStock: this.previousStock,
        newStock: this.newStock,
        timestamp: this.timestamp
      };
    }
  };
}

/**
 * Doble de consulta que aplica exactamente el `sort` solicitado por el servicio.
 * Si el servicio omitiera `_id` como desempate, el orden de inserción quedaría
 * intacto y la prueba detectaría el error aunque los identificadores difirieran.
 */
function makeMovementQueryDouble(rows) {
  const calls = {};
  const applyFilter = (filter) =>
    rows.filter((row) =>
      Object.entries(filter).every(([field, value]) => String(row[field]) === String(value))
    );
  const sortRows = (input, sort) => {
    if (!sort) return input;
    const fields = Object.entries(sort);
    return [...input].sort((left, right) => {
      for (const [field, direction] of fields) {
        const a = left[field] instanceof Date ? left[field].getTime() : left[field];
        const b = right[field] instanceof Date ? right[field].getTime() : right[field];
        const comparison = a < b ? -1 : a > b ? 1 : 0;
        if (comparison !== 0) return comparison * direction;
      }
      return 0;
    });
  };

  return {
    calls,
    StockMovementModel: {
      create: async () => [],
      find(filter) {
        calls.filter = filter;
        const query = {
          sort(value) { calls.sort = value; return query; },
          skip(value) { calls.skip = value; return query; },
          limit(value) { calls.limit = value; return query; },
          then(resolve) {
            let result = sortRows(applyFilter(filter), calls.sort);
            if (calls.skip) result = result.slice(calls.skip);
            if (calls.limit) result = result.slice(0, calls.limit);
            resolve(result);
          }
        };
        return query;
      },
      countDocuments: async (filter) => {
        calls.countFilter = filter;
        return applyFilter(filter).length;
      }
    }
  };
}

function makeQueryService(rows, product = { _id: QUERY_PRODUCT, stock: 3, isActive: false }) {
  const connection = makeConnection();
  const { calls, StockMovementModel } = makeMovementQueryDouble(rows);
  const productCalls = [];
  const ProductModel = {
    findById(id) {
      productCalls.push(id);
      return { session() { return this; }, then(resolve) { resolve(product ? { ...product, _id: id } : null); } };
    }
  };
  const IdempotencyRecordModel = { create: async () => [], updateOne: async () => ({ matchedCount: 1 }), findOne: () => ({ session() { return this; }, then(resolve) { resolve(null); } }) };
  const service = createInventoryService({ ProductModel, StockMovementModel, IdempotencyRecordModel, connection });
  return { service, calls, productCalls };
}

test('listMovements: empate de timestamp se resuelve por _id DESC, no por orden de inserción', async () => {
  const sharedTimestamp = new Date('2026-11-22T12:00:00.000Z');
  // Inserción ascendente a propósito: sin el desempate por _id el resultado
  // sería 001,002,003 y la prueba fallaría.
  const rows = [
    queryMovement('000000000000000000000001', sharedTimestamp),
    queryMovement('000000000000000000000002', sharedTimestamp),
    queryMovement('000000000000000000000003', sharedTimestamp)
  ];
  const { service, calls } = makeQueryService(rows);
  const result = await service.listMovements({ productId: QUERY_PRODUCT });

  assert.deepEqual(calls.sort, { timestamp: -1, _id: -1 });
  assert.deepEqual(result.items.map((item) => item.id), [
    '000000000000000000000003',
    '000000000000000000000002',
    '000000000000000000000001'
  ]);
  assert.equal(result.total, 3);
  assert.equal(result.totalPages, 1);
});

test('listMovements: orden por timestamp DESC prevalece y solo devuelve movimientos del producto', async () => {
  const older = new Date('2026-11-21T12:00:00.000Z');
  const newer = new Date('2026-11-22T12:00:00.000Z');
  const rows = [
    queryMovement('000000000000000000000001', older),
    queryMovement('000000000000000000000009', newer, OTHER_PRODUCT),
    queryMovement('000000000000000000000002', newer)
  ];
  const { service, calls } = makeQueryService(rows);
  const result = await service.listMovements({ productId: QUERY_PRODUCT });

  assert.deepEqual(calls.filter, { productId: QUERY_PRODUCT });
  assert.deepEqual(calls.countFilter, { productId: QUERY_PRODUCT });
  assert.deepEqual(result.items.map((item) => item.id), [
    '000000000000000000000002',
    '000000000000000000000001'
  ]);
  assert.equal(result.total, 2);
});

test('getStock y listMovements permiten producto inactivo y no filtran por isActive', async () => {
  const { service, productCalls } = makeQueryService([], { _id: QUERY_PRODUCT, stock: -5, isActive: false });
  assert.deepEqual(await service.getStock({ productId: QUERY_PRODUCT }), { productId: QUERY_PRODUCT, stock: -5 });
  const history = await service.listMovements({ productId: QUERY_PRODUCT });
  assert.deepEqual(history, { items: [], page: 1, limit: 20, total: 0, totalPages: 0 });
  assert.equal(productCalls.length, 2);
  for (const id of productCalls) assert.equal(String(id), QUERY_PRODUCT);
});

test('listMovements: página extrema segura devuelve 200 con items vacío, sin skip inseguro', async () => {
  const rows = [queryMovement('000000000000000000000001', new Date('2026-11-22T12:00:00.000Z'))];
  const { service, calls } = makeQueryService(rows);
  const result = await service.listMovements({
    productId: QUERY_PRODUCT,
    page: Number.MAX_SAFE_INTEGER,
    limit: 1
  });

  assert.equal(Number.isSafeInteger(calls.skip), true);
  assert.deepEqual(result, { items: [], page: Number.MAX_SAFE_INTEGER, limit: 1, total: 1, totalPages: 1 });
});

test('inventario: la superficie pública del servicio no expone borrado ni sobrescritura', () => {
  const service = createInventoryService({
    ...makeModels({ product: { stock: 0, stockRevision: 0 } }),
    connection: makeConnection()
  });
  // I4 agrega la interfaz interna de variaciones; los cuatro endpoints manuales
  // conservan su nombre y su comportamiento.
  assert.deepEqual(Object.keys(service).sort(), [
    'applyStockVariations',
    'getStock',
    'listMovements',
    'registerAdjustment',
    'registerEntry'
  ]);
  for (const name of Object.keys(service)) {
    assert.equal(/delete|remove|edit|update|overwrite/i.test(name), false, name);
  }
});
