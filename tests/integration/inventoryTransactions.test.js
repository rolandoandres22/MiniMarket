import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createInventoryService } from '../../src/services/inventoryService.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { UserModel } from '../../src/models/user.model.js';
import {
  connectTransactionDb,
  disconnectTestDb,
  resetTransactionData,
  transactionDbAvailable
} from '../helpers/productTransactionDb.js';

const DB_NAME = 'minimarket_test_05_inventory';
const OPT_IN = process.env.INVENTORY_ATLAS_TESTS === '1';
const AVAILABLE = OPT_IN && transactionDbAvailable(DB_NAME);

function service() {
  return createInventoryService({
    ProductModel,
    StockMovementModel,
    IdempotencyRecordModel,
    connection: mongoose.connection
  });
}

async function seedUser() {
  const user = await UserModel.create({
    firstName: 'Inv',
    lastName: 'Tester',
    email: `inv-${Date.now()}-${Math.random()}@test.local`,
    passwordHash: '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012',
    role: 'admin',
    isActive: true
  });
  return user._id.toString();
}

async function seedProduct(overrides = {}) {
  const doc = {
    name: 'Prod',
    description: '',
    stock: 0,
    minStock: 0,
    barcode: `BC${Date.now()}${Math.floor(Math.random()*1e6)}`.slice(0, 30),
    barcodeNormalized: 'BC-X',
    categoryId: new mongoose.Types.ObjectId(),
    suppliers: [],
    primarySupplier: null,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 100,
    isActive: true,
    version: 1,
    stockRevision: 0,
    ...overrides
  };
  doc.barcodeNormalized = String(doc.barcode).toUpperCase();
  return ProductModel.create(doc);
}

if (!AVAILABLE) {
  test('integración transaccional de inventario omitida: requiere INVENTORY_ATLAS_TESTS=1 y MONGODB_URI', { skip: true }, () => {});
} else {
  describe('05-inventario: transacciones reales en base aislada', () => {
    let connected = false;
    let userId;

    before(async () => {
      connected = await connectTransactionDb(DB_NAME);
      assert.ok(connected);
      await Promise.all([StockMovementModel.init(), IdempotencyRecordModel.init(), ProductModel.init()]);
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetTransactionData();
      await Promise.all([StockMovementModel.deleteMany({}), IdempotencyRecordModel.deleteMany({})]);
      userId = await seedUser();
    });

    test('1.3 real: índice único scope+key, duplicado falla, scope distinto permitido, sin TTL', async () => {
      const indexes = await IdempotencyRecordModel.collection.indexes();
      const unique = indexes.find((i) => i.key?.scope === 1 && i.key?.key === 1);
      assert.ok(unique, 'debe existir índice scope+key');
      assert.equal(unique.unique, true);
      for (const idx of indexes) assert.equal(idx.expireAfterSeconds, undefined);

      await IdempotencyRecordModel.create({ scope: 's', key: 'k', requestFingerprint: 'f'.repeat(64), fingerprintVersion: '1' });
      await assert.rejects(
        () => IdempotencyRecordModel.create({ scope: 's', key: 'k', requestFingerprint: 'g'.repeat(64), fingerprintVersion: '1' }),
        (e) => e?.code === 11000
      );
      await IdempotencyRecordModel.create({ scope: 's2', key: 'k', requestFingerprint: 'h'.repeat(64), fingerprintVersion: '1' });
    });

    test('stockRevision legacy: producto sin stockRevision se inicializa con $inc en operación confirmada', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      // Simular legacy: quitar campo
      await ProductModel.collection.updateOne({ _id: p._id }, { $unset: { stockRevision: '' } });
      const legacy = await ProductModel.collection.findOne({ _id: p._id });
      assert.equal(legacy.stockRevision, undefined);

      const res = await service().registerEntry({ productId: p._id.toString(), quantity: 2, userId, idempotencyKey: 'k-leg' });
      assert.equal(res.status, 201);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 2);
      assert.equal(after.stockRevision, 1); // $inc sobre campo ausente
      assert.equal(after.version, 1);
    });

    test('-5 + 10 = 5 con único movimiento +10 y saldos exactos', async () => {
      const p = await seedProduct({ stock: -5, stockRevision: 0 });
      const res = await service().registerEntry({ productId: p._id.toString(), quantity: 10, userId, idempotencyKey: 'k-510' });
      assert.equal(res.body.previousStock, -5);
      assert.equal(res.body.newStock, 5);
      const moves = await StockMovementModel.find({ productId: p._id }).lean();
      assert.equal(moves.length, 1);
      assert.equal(moves[0].quantityChange, 10);
      assert.equal(moves[0].previousStock, -5);
      assert.equal(moves[0].newStock, 5);
    });

    test('rollback si falla creación de movimiento: saldo y registro idempotente no persisten', async () => {
      const p = await seedProduct({ stock: 1, stockRevision: 0 });
      const orig = StockMovementModel.create;
      StockMovementModel.create = async () => { throw new Error('forced-movement-fail'); };
      try {
        await assert.rejects(() => service().registerEntry({ productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-rb-mov' }), /forced-movement-fail/);
      } finally {
        StockMovementModel.create = orig;
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 1);
      assert.equal(after.stockRevision, 0);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({ key: 'k-rb-mov' }), 0);
    });

    test('rollback si falla registro idempotente final: saldo y movimiento no persisten', async () => {
      const p = await seedProduct({ stock: 1, stockRevision: 0 });
      const orig = IdempotencyRecordModel.updateOne;
      IdempotencyRecordModel.updateOne = async () => { throw new Error('forced-idem-fail'); };
      try {
        await assert.rejects(() => service().registerEntry({ productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-rb-idem' }), /forced-idem-fail/);
      } finally {
        IdempotencyRecordModel.updateOne = orig;
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 1);
      assert.equal(after.stockRevision, 0);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 0);
    });

    test('dos ingresos concurrentes +10 y +5 sobre 0: saldo 15 y dos movimientos', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const s = service();
      const [a, b] = await Promise.allSettled([
        s.registerEntry({ productId: p._id.toString(), quantity: 10, userId, idempotencyKey: 'k-c10' }),
        s.registerEntry({ productId: p._id.toString(), quantity: 5, userId, idempotencyKey: 'k-c5' })
      ]);
      assert.equal(a.status, 'fulfilled');
      assert.equal(b.status, 'fulfilled');
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 15);
      const moves = await StockMovementModel.find({ productId: p._id }).sort({ timestamp: 1, _id: 1 }).lean();
      assert.equal(moves.length, 2);
      const deltas = moves.map((m) => m.quantityChange).sort((x,y)=>x-y);
      assert.deepEqual(deltas, [5, 10]);
      assert.equal(after.stockRevision, 2);
    });

    test('misma Idempotency-Key concurrente misma carga: una sola confirmación, sin 409 semántico post-confirmación', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const s = service();
      const payload = { productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-race' };
      const [a, b] = await Promise.allSettled([s.registerEntry(payload), s.registerEntry(payload)]);
      const results = [a, b];
      const fulfilled = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      const rejected = results.filter((r) => r.status === 'rejected').map((r) => r.reason);

      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
      assert.equal(await IdempotencyRecordModel.countDocuments({ key: 'k-race' }), 1);

      // Ningún 409 semántico para misma carga equivalente.
      for (const err of rejected) {
        assert.notEqual(err?.status, 409, 'misma key+payload no debe dar 409 semántico');
        assert.ok(err?.status >= 500, 'rechazo transitorio debe ser recuperable');
      }

      // Toda respuesta cumplida debe ser confirmación o replay del mismo resultado.
      for (const res of fulfilled) {
        assert.equal(res.status, 201);
        assert.equal(res.body.newStock, 1);
        assert.equal(res.body.previousStock, 0);
      }

      // Recuperación posterior con misma clave devuelve resultado confirmado original.
      const retry = await s.registerEntry(payload);
      assert.equal(retry.replayed, true);
      assert.equal(retry.status, 201);
      assert.equal(retry.body.newStock, 1);
      assert.equal(retry.body.previousStock, 0);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
      const afterRetry = await ProductModel.findById(p._id).lean();
      assert.equal(afterRetry.stock, 1);
      assert.equal(afterRetry.stockRevision, 1);
    });


    test('dos ajustes simultáneos con deltas positivos y negativos: saldo coherente y dos movimientos', async () => {
      const p = await seedProduct({ stock: 10, stockRevision: 0 });
      const s = service();
      const [a, b] = await Promise.allSettled([
        s.registerAdjustment({ productId: p._id.toString(), quantityChange: 5, reason: 'Ajuste +', userId, idempotencyKey: 'k-adj-pos' }),
        s.registerAdjustment({ productId: p._id.toString(), quantityChange: -3, reason: 'Ajuste -', userId, idempotencyKey: 'k-adj-neg' })
      ]);
      assert.equal(a.status, 'fulfilled');
      assert.equal(b.status, 'fulfilled');
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 12);
      assert.equal(after.stockRevision, 2);
      const moves = await StockMovementModel.find({ productId: p._id }).sort({ timestamp: 1, _id: 1 }).lean();
      assert.equal(moves.length, 2);
      const deltas = moves.map((m) => m.quantityChange).sort((x, y) => x - y);
      assert.deepEqual(deltas, [-3, 5]);
      for (const m of moves) assert.equal(m.newStock, m.previousStock + m.quantityChange);
    });

    test('ingreso y ajuste simultáneos: sin pérdida de actualizaciones', async () => {
      const p = await seedProduct({ stock: 5, stockRevision: 0 });
      const s = service();
      const [a, b] = await Promise.allSettled([
        s.registerEntry({ productId: p._id.toString(), quantity: 10, userId, idempotencyKey: 'k-mix-entry' }),
        s.registerAdjustment({ productId: p._id.toString(), quantityChange: -2, reason: 'Merma', userId, idempotencyKey: 'k-mix-adj' })
      ]);
      assert.equal(a.status, 'fulfilled');
      assert.equal(b.status, 'fulfilled');
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 13);
      assert.equal(after.stockRevision, 2);
      const moves = await StockMovementModel.find({ productId: p._id }).lean();
      assert.equal(moves.length, 2);
      for (const m of moves) assert.equal(m.newStock, m.previousStock + m.quantityChange);
    });

    test('dos ingresos simultáneos con distintas claves: ambos confirmados', async () => {
      const p = await seedProduct({ stock: 1, stockRevision: 0 });
      const s = service();
      const [a, b] = await Promise.allSettled([
        s.registerEntry({ productId: p._id.toString(), quantity: 2, userId, idempotencyKey: 'k-dk-1' }),
        s.registerEntry({ productId: p._id.toString(), quantity: 3, userId, idempotencyKey: 'k-dk-2' })
      ]);
      assert.equal(a.status, 'fulfilled');
      assert.equal(b.status, 'fulfilled');
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 6);
      assert.equal(after.stockRevision, 2);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 2);
    });

    test('reintento ante WriteConflict inyectado (simulación controlada): recalcula desde saldo confirmado sin duplicar', async () => {
      const p = await seedProduct({ stock: 10, stockRevision: 0 });
      const orig = ProductModel.findOneAndUpdate;
      let injected = 0;
      ProductModel.findOneAndUpdate = async function (...args) {
        injected += 1;
        if (injected === 1) {
          const err = new Error('WriteConflict simulated');
          err.code = 112;
          err.codeName = 'WriteConflict';
          err.errorLabels = ['TransientTransactionError'];
          throw err;
        }
        return orig.apply(this, args);
      };
      try {
        const res = await service().registerEntry({ productId: p._id.toString(), quantity: 5, userId, idempotencyKey: 'k-wc' });
        assert.equal(res.status, 201);
        assert.equal(res.body.previousStock, 10);
        assert.equal(res.body.newStock, 15);
      } finally {
        ProductModel.findOneAndUpdate = orig;
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 15);
      assert.equal(after.stockRevision, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
      assert.ok(injected >= 2, 'debe haber reintentado');
    });

    test('encadenamiento previousStock/newStock coherente en secuencia confirmada', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const s = service();
      await s.registerEntry({ productId: p._id.toString(), quantity: 5, userId, idempotencyKey: 'k-chain-1' });
      await s.registerAdjustment({ productId: p._id.toString(), quantityChange: -2, reason: 'A', userId, idempotencyKey: 'k-chain-2' });
      await s.registerEntry({ productId: p._id.toString(), quantity: 3, userId, idempotencyKey: 'k-chain-3' });
      const moves = await StockMovementModel.find({ productId: p._id }).sort({ timestamp: 1, _id: 1 }).lean();
      assert.equal(moves.length, 3);
      assert.deepEqual(moves.map((m) => [m.previousStock, m.quantityChange, m.newStock]), [[0,5,5],[5,-2,3],[3,3,6]]);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 6);
      assert.equal(after.stockRevision, 3);
    });

    test('stockRevision incrementa exactamente una vez por movimiento confirmado y no en replay', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const s = service();
      const payload = { productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-rev-once' };
      const r1 = await s.registerEntry(payload);
      const r2 = await s.registerEntry(payload);
      assert.equal(r1.replayed, false);
      assert.equal(r2.replayed, true);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stockRevision, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
    });

    test('rollback controlado entre escrituras: falla después de actualizar stock impide movimiento/idempotencia confirmada', async () => {
      const p = await seedProduct({ stock: 2, stockRevision: 0 });
      const origCreate = StockMovementModel.create;
      StockMovementModel.create = async (...args) => { throw new Error('forced-between-writes'); };
      try {
        await assert.rejects(
          () => service().registerAdjustment({ productId: p._id.toString(), quantityChange: -1, reason: 'Test', userId, idempotencyKey: 'k-rb-between' }),
          /forced-between-writes/
        );
      } finally {
        StockMovementModel.create = origCreate;
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 2);
      assert.equal(after.stockRevision, 0);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({ key: 'k-rb-between' }), 0);
    });

    test('replay secuencial real misma clave y mismo payload devuelve mismo status/body sin escrituras', async () => {
      const p = await seedProduct({ stock: 3, stockRevision: 0 });
      const s = service();
      const payload = { productId: p._id.toString(), quantity: 4, userId, idempotencyKey: 'k-seq-replay' };
      const first = await s.registerEntry(payload);
      const second = await s.registerEntry(payload);
      assert.equal(first.replayed, false);
      assert.equal(second.replayed, true);
      assert.equal(second.status, first.status);
      assert.deepEqual(second.body, first.body);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 7);
      assert.equal(after.stockRevision, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
    });

    test('ajuste compensatorio (2.4): ajuste erróneo permanece intacto y nuevo movimiento restaura saldo previo al error', async () => {
      const p = await seedProduct({ stock: 10, stockRevision: 0 });
      const s = service();
      await s.registerAdjustment({ productId: p._id.toString(), quantityChange: -3, reason: 'Error de conteo', userId, idempotencyKey: 'k-comp-err' });
      await s.registerAdjustment({ productId: p._id.toString(), quantityChange: 3, reason: 'Compensación por error de conteo', userId, idempotencyKey: 'k-comp-fix' });
      const moves = await StockMovementModel.find({ productId: p._id }).sort({ timestamp: 1, _id: 1 }).lean();
      assert.equal(moves.length, 2);
      assert.equal(moves[0].quantityChange, -3);
      assert.equal(moves[0].newStock, 7);
      assert.equal(moves[1].quantityChange, 3);
      assert.equal(moves[1].previousStock, 7);
      assert.equal(moves[1].newStock, 10);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 10);
      assert.equal(after.stockRevision, 2);
    });

    test('commit ambiguo simulado (inyección controlada): no reejecuta ciegamente y recupera resultado confirmado con misma clave', async () => {
      const p = await seedProduct({ stock: 5, stockRevision: 0 });
      // Simulación controlada: commitTransaction lanza UnknownTransactionCommitResult DESPUÉS de commit real.
      // Esto NO prueba todo el comportamiento del driver ante commit ambiguo real, solo la ruta de recuperación.
      const realStartSession = mongoose.connection.startSession.bind(mongoose.connection);
      let injected = false;
      mongoose.connection.startSession = async (...args) => {
        const session = await realStartSession(...args);
        if (!injected) {
          injected = true;
          const realCommit = session.commitTransaction.bind(session);
          session.commitTransaction = async (...cArgs) => {
            await realCommit(...cArgs);
            const err = new Error('UnknownTransactionCommitResult simulated');
            err.code = 50;
            err.errorLabels = ['UnknownTransactionCommitResult'];
            throw err;
          };
        }
        return session;
      };
      try {
        const res = await service().registerEntry({ productId: p._id.toString(), quantity: 2, userId, idempotencyKey: 'k-ambig' });
        assert.equal(res.status, 201);
        assert.equal(res.body.newStock, 7);
        assert.equal(res.replayed, true); // recuperado por relectura
      } finally {
        mongoose.connection.startSession = realStartSession;
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 7);
      assert.equal(after.stockRevision, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
      assert.equal(await IdempotencyRecordModel.countDocuments({ key: 'k-ambig' }), 1);
    });

    test('sesión participante: usa la sesión recibida y no confirma/aborta tx del llamador', async () => {
      const p = await seedProduct({ stock: 1, stockRevision: 0 });
      const session = await mongoose.connection.startSession();
      let committed = false;
      let aborted = false;
      const origCommit = session.commitTransaction.bind(session);
      const origAbort = session.abortTransaction.bind(session);
      session.commitTransaction = async (...a) => { committed = true; return origCommit(...a); };
      session.abortTransaction = async (...a) => { aborted = true; return origAbort(...a); };
      try {
        session.startTransaction();
        const res = await service().registerEntry({ productId: p._id.toString(), quantity: 2, userId, idempotencyKey: 'k-part', session });
        assert.equal(res.status, 201);
        assert.equal(committed, false);
        assert.equal(aborted, false);
        await session.commitTransaction();
      } finally {
        await session.endSession();
      }
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 3);
      assert.equal(after.stockRevision, 1);
    });
    test('misma clave, payload distinto: 409 sin escrituras adicionales', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const s = service();
      await s.registerEntry({ productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-diff-real' });
      await assert.rejects(
        () => s.registerEntry({ productId: p._id.toString(), quantity: 2, userId, idempotencyKey: 'k-diff-real' }),
        (e) => e.status === 409
      );
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
    });

    test('version y updatedAt de Product no cambian en movimiento confirmado', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0, version: 3 });
      const before = await ProductModel.findById(p._id).lean();
      await service().registerEntry({ productId: p._id.toString(), quantity: 1, userId, idempotencyKey: 'k-ver-real' });
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.version, 3);
      assert.equal(after.updatedAt.toISOString(), before.updatedAt.toISOString());
      assert.equal(after.stock, 1);
      assert.equal(after.stockRevision, 1);
    });
  });
}
