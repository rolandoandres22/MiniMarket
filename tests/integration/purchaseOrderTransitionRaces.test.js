import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { disconnectTestDb } from '../helpers/buildAuthApp.js';
import { createServices } from '../../src/services/index.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import {
  connectPurchaseOrderDb,
  purchaseOrderDbAvailable,
  resetPurchaseOrderData
} from '../helpers/purchaseOrderTestDb.js';

const DB_NAME = 'minimarket_test_08_po_transition_races';
const withMongo = purchaseOrderDbAvailable(DB_NAME) ? describe : describe.skip;
const USER = '507f1f77bcf86cd799439001';
const JWT_SECRET = 'test-secret-for-08-transition-races-32-chars';

/** Barrera real: solo sincroniza el instante de escritura, sin inyectar fallos. */
function barrier(size, timeoutMs = 10000) {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const timer = setTimeout(release, timeoutMs);
  timer.unref?.();
  let arrived = 0;
  return async function arrive() {
    arrived += 1;
    if (arrived >= size) {
      clearTimeout(timer);
      release();
    }
    await ready;
  };
}

function withOrderWriteBarrier(work, predicate, size = 2) {
  const original = PurchaseOrderModel.updateOne;
  const arrive = barrier(size);
  let armed = 0;
  PurchaseOrderModel.updateOne = function fenced(filter, update, options) {
    if (predicate(update) && armed < size) {
      armed += 1;
      const model = this;
      return (async () => {
        await arrive();
        return original.call(model, filter, update, options);
      })();
    }
    return original.call(this, filter, update, options);
  };
  return work().finally(() => { PurchaseOrderModel.updateOne = original; });
}

const isTerminalWrite = (update) =>
  update?.$set?.status === 'received' || update?.$set?.status === 'cancelled';
const isReceiptWrite = (update) => Boolean(update?.$push?.receipts);
const isEditWrite = (update) => Boolean(update?.$set?.items);

function outcomes(results) {
  return {
    ok: results.filter((result) => result.status === 'fulfilled').map((result) => result.value),
    rejected: results.filter((result) => result.status === 'rejected').map((result) => result.reason)
  };
}

function assertSingleWinner(result) {
  assert.equal(result.ok.length, 1, JSON.stringify(result.ok));
  assert.equal(result.rejected.length, 1, JSON.stringify(result.rejected.map((e) => e.message)));
  assert.equal(result.rejected[0].status, 409, result.rejected[0].message);
}

withMongo('Carreras reales de cierre/cancelación en MongoDB aislado', () => {
  let seeded;

  before(async () => {
    assert.equal(await connectPurchaseOrderDb(DB_NAME), true);
  });

  beforeEach(async () => {
    await resetPurchaseOrderData();
    const stamp = `${Date.now()}${Math.round(Math.random() * 1e6)}`;
    const category = await CategoryModel.create({ name: `Carrera P6 ${stamp}`, isActive: true });
    const supplier = await SupplierModel.create({ businessName: `Proveedor P6 ${stamp}`, isActive: true });
    const product = await ProductModel.create({
      name: `Producto P6 ${stamp}`,
      description: '',
      barcode: `P6-RACE-${stamp}`,
      stock: 5,
      minStock: 0,
      categoryId: category._id,
      suppliers: [supplier._id],
      primarySupplier: supplier._id,
      pricingMode: 'MANUAL',
      costPriceCents: null,
      profitPercentage: null,
      salePriceCents: 1000,
      isActive: true
    });
    seeded = { category, supplier, product };
  });

  after(async () => {
    await disconnectTestDb();
  });

  function services() {
    return createServices({ connection: mongoose.connection, jwtSecret: JWT_SECRET });
  }

  async function createPending() {
    const svc = services();
    const draft = await svc.purchaseOrderService.create({
      dto: {
        supplierId: String(seeded.supplier._id),
        items: [{ productId: String(seeded.product._id), quantity: 10 }]
      },
      userId: USER
    });
    return svc.purchaseOrderService.confirm({ id: draft.id, userId: USER });
  }

  function close(svc, id, key = 'cierre-carrera') {
    return svc.purchaseOrderService.close({ id, dto: { reason: key }, userId: USER });
  }

  function cancel(svc, id) {
    return svc.purchaseOrderService.cancel({ id, dto: {}, userId: USER });
  }

  function receive(svc, id, key) {
    return svc.purchaseOrderService.receive({
      id,
      idempotencyKey: key,
      userId: USER,
      dto: { items: [{ productId: String(seeded.product._id), quantity: 2 }] }
    });
  }

  function edit(svc, id, version) {
    return svc.purchaseOrderService.update({
      id,
      userId: USER,
      dto: {
        supplierId: String(seeded.supplier._id),
        items: [{ productId: String(seeded.product._id), quantity: 12 }],
        version
      }
    });
  }

  async function persisted(id) {
    const order = await PurchaseOrderModel.findById(id).lean();
    return {
      status: order.status,
      version: order.version,
      received: order.items[0].received,
      ordered: order.items[0].ordered,
      receipts: order.receipts.length,
      closureReason: order.closureReason,
      closureOutcome: order.closureOutcome,
      cancelledBy: order.cancelledBy,
      cancelledAt: order.cancelledAt
    };
  }

  test('RACE-DB-01: recepción concurrente con cierre nunca deja recepción tras el cierre', async () => {
    const order = await createPending();
    const svc = services();
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      close(svc, order.id),
      receive(svc, order.id, 'race-db-close')
    ]), (update) => isTerminalWrite(update) || isReceiptWrite(update)));

    // Un solo ganador no es obligatorio: si la recepción confirma primero,
    // withTransaction reintenta el cierre, relee la versión 3 y lo cierra con
    // closureOutcome 'short' (R13-S02). Prohibir `received` con recepciones
    // contradice 04:22 y el propio delta de 08.
    assert.ok(result.rejected.every((error) => error.status === 409),
      JSON.stringify(result.rejected.map((error) => error.message)));
    assert.ok(result.ok.length === 1 || result.ok.length === 2, JSON.stringify(result.ok));
    if (result.ok.length === 2) {
      assert.equal(new Set(result.ok.map((value) => value.version)).size, 2,
        'dos confirmaciones deben corresponder a versiones distintas');
      assert.equal(Math.max(...result.ok.map((value) => value.version)), 4);
    }

    const final = await persisted(order.id);
    const movements = await StockMovementModel.find({}).lean();
    const receipts = await IdempotencyRecordModel.countDocuments({});
    const stock = (await ProductModel.findById(seeded.product._id).lean()).stock;

    if (final.status === 'received' && final.receipts === 0) {
      // Ganó el cierre: la recepción se rechazó sin escribir stock ni historial.
      assert.equal(final.version, 3);
      assert.equal(final.received, 0);
      assert.equal(final.closureOutcome, 'none');
      assert.equal(stock, 5);
      assert.equal(movements.length, 0);
      assert.equal(receipts, 0);
    } else if (final.status === 'received') {
      // Recepción confirmada antes: el cierre releyó esa versión y conservó
      // acumulados, recepción, stock y movimiento.
      assert.equal(final.version, 4);
      assert.equal(final.received, 2);
      assert.equal(final.receipts, 1);
      assert.equal(final.closureOutcome, 'short');
      assert.equal(stock, 7);
      assert.equal(movements.length, 1);
      assert.equal(movements[0].quantityChange, 2);
      assert.equal(movements[0].previousStock, 5);
      assert.equal(movements[0].newStock, 7);
      assert.match(movements[0].originRef, /^purchaseOrders\.receipt:/);
      assert.equal(receipts, 1);
    } else {
      // Ganó la recepción; el cierre terminó en 409 sin efectos parciales.
      assert.equal(final.status, 'pending');
      assert.equal(final.version, 3);
      assert.equal(final.received, 2);
      assert.equal(final.receipts, 1);
      assert.equal(stock, 7);
      assert.equal(movements.length, 1);
      assert.equal(receipts, 1);
    }
  });

  test('RACE-DB-02: recepción concurrente con cancelación nunca deja recepción tras cancelar', async () => {
    const order = await createPending();
    const svc = services();
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      cancel(svc, order.id),
      receive(svc, order.id, 'race-db-cancel')
    ]), (update) => isTerminalWrite(update) || isReceiptWrite(update)));

    assertSingleWinner(result);
    const final = await persisted(order.id);
    assert.equal(final.status === 'cancelled' && final.receipts > 0, false);
    const stock = (await ProductModel.findById(seeded.product._id).lean()).stock;
    assert.equal(stock === 5, final.status === 'cancelled');
  });

  test('RACE-DB-03: dos cierres concurrentes producen un solo ganador', async () => {
    const order = await createPending();
    const svc = services();
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      close(svc, order.id, 'cierre-uno'),
      close(svc, order.id, 'cierre-dos')
    ]), isTerminalWrite));

    assertSingleWinner(result);
    const final = await persisted(order.id);
    assert.equal(final.status, 'received');
    assert.ok(['cierre-uno', 'cierre-dos'].includes(final.closureReason));
    assert.equal(final.version, 3);
  });

  test('RACE-DB-04: dos cancelaciones concurrentes producen un solo ganador', async () => {
    const order = await createPending();
    const svc = services();
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      cancel(svc, order.id),
      cancel(svc, order.id)
    ]), isTerminalWrite));

    assertSingleWinner(result);
    const final = await persisted(order.id);
    assert.equal(final.status, 'cancelled');
    assert.equal(String(final.cancelledBy), USER);
    assert.equal(final.version, 3);
  });

  test('RACE-DB-05: edición pending concurrente con cierre se resuelve por versión', async () => {
    const order = await createPending();
    const svc = services();
    const productId = String(seeded.product._id);
    const guardAfterConfirm = (await ProductModel.findById(productId).lean()).pendingOrderGuardRevision;
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      close(svc, order.id),
      edit(svc, order.id, order.version)
    ]), (update) => isTerminalWrite(update) || isEditWrite(update)));

    // La edición de `pending` es legal antes del cierre (04:22, R12-S03) y la
    // guarda ADR-033 solo la protege; no la vuelve incompatible con cerrar.
    // Si la edición confirma v3, withTransaction reintenta el cierre sobre v4.
    assert.ok(result.rejected.every((error) => error.status === 409),
      JSON.stringify(result.rejected.map((error) => error.message)));
    assert.ok(result.ok.length === 1 || result.ok.length === 2, JSON.stringify(result.ok));
    if (result.ok.length === 2) {
      assert.equal(new Set(result.ok.map((value) => value.version)).size, 2,
        'dos confirmaciones deben corresponder a versiones distintas');
      assert.equal(Math.max(...result.ok.map((value) => value.version)), 4);
    }

    const final = await persisted(order.id);
    const productAfter = await ProductModel.findById(productId).lean();
    const movements = await StockMovementModel.countDocuments({});
    const receipts = await IdempotencyRecordModel.countDocuments({});

    if (final.status === 'received' && final.ordered === 10) {
      // Ganó el cierre: la edición v2 fue rechazada sin efectos.
      assert.equal(final.version, 3);
      assert.equal(final.received, 0);
      assert.equal(final.receipts, 0);
      assert.equal(final.closureOutcome, 'none');
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm);
    } else if (final.status === 'received') {
      // Edición v3 confirmada y cierre v4 tras reintento: orden actualizada.
      assert.equal(final.version, 4);
      assert.equal(final.ordered, 12);
      assert.equal(final.received, 0);
      assert.equal(final.receipts, 0);
      assert.equal(final.closureOutcome, 'none');
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm + 1);
    } else {
      // Ganó la edición; el cierre terminó en 409 sin efectos parciales.
      assert.equal(final.status, 'pending');
      assert.equal(final.version, 3);
      assert.equal(final.ordered, 12);
      assert.equal(final.received, 0);
      assert.equal(final.receipts, 0);
      assert.equal(final.closureOutcome, undefined);
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm + 1);
    }

    // Ninguna rama de esta carrera escribe inventario ni idempotencia.
    assert.equal(productAfter.stock, 5);
    assert.equal(movements, 0);
    assert.equal(receipts, 0);
  });

  test('RACE-DB-06: edición pending concurrente con cancelación se resuelve por versión', async () => {
    const order = await createPending();
    const svc = services();
    const productId = String(seeded.product._id);
    const guardAfterConfirm = (await ProductModel.findById(productId).lean()).pendingOrderGuardRevision;
    const result = outcomes(await withOrderWriteBarrier(() => Promise.allSettled([
      cancel(svc, order.id),
      edit(svc, order.id, order.version)
    ]), (update) => isTerminalWrite(update) || isEditWrite(update)));

    // R06-S02 y R14-S01 permiten ambas operaciones sobre `pending` sin
    // recepciones. R12-S03 permite que el reintento de cancelación relea v3
    // y confirme v4. R06-S03 prohíbe editar después de cancelar: ese rechazo
    // debe ser 409 CONFLICT, nunca un error interno ocultado.
    assert.ok(result.rejected.every((error) => error.status === 409 && error.code === 'CONFLICT'),
      JSON.stringify(result.rejected.map((error) => ({
        status: error.status, code: error.code, message: error.message
      }))));
    assert.ok(result.ok.length === 1 || result.ok.length === 2, JSON.stringify(result.ok));
    if (result.ok.length === 2) {
      assert.equal(new Set(result.ok.map((value) => value.version)).size, 2,
        'dos confirmaciones deben corresponder a versiones distintas');
      assert.deepEqual(result.ok.map((value) => value.version).sort((a, b) => a - b), [3, 4]);
    } else {
      assert.equal(result.ok[0].version, 3);
    }

    const final = await persisted(order.id);
    const productAfter = await ProductModel.findById(productId).lean();
    const movements = await StockMovementModel.countDocuments({});
    const receipts = await IdempotencyRecordModel.countDocuments({});

    // Ninguna rama admite recepciones, acumulados ni efectos de inventario.
    assert.equal(final.received, 0);
    assert.equal(final.receipts, 0);
    assert.equal(productAfter.stock, 5);
    assert.equal(movements, 0);
    assert.equal(receipts, 0);

    if (final.status === 'cancelled' && final.ordered === 10) {
      // Caso A: ganó la cancelación desde v2; la edición abortó sin escribir
      // y su `$inc` de guarda se revirtió con la transacción.
      assert.equal(final.version, 3);
      assert.ok(result.ok.some((value) => value.status === 'cancelled' && value.items[0].ordered === 10));
      assert.equal(String(final.cancelledBy), USER);
      assert.ok(final.cancelledAt instanceof Date);
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm);
    } else if (final.status === 'cancelled') {
      // Caso B: edición v3 y cancelación v4 tras WriteConflict y reintento.
      assert.equal(final.version, 4);
      assert.equal(final.ordered, 12);
      assert.ok(result.ok.some((value) => value.status === 'pending' && value.version === 3 && value.items[0].ordered === 12));
      assert.ok(result.ok.some((value) => value.status === 'cancelled' && value.version === 4 && value.items[0].ordered === 12));
      assert.equal(String(final.cancelledBy), USER);
      assert.ok(final.cancelledAt instanceof Date);
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm + 1);
    } else {
      // Caso C: ganó la edición; la cancelación terminó en 409 sin efectos.
      assert.equal(final.status, 'pending');
      assert.equal(final.version, 3);
      assert.equal(final.ordered, 12);
      assert.ok(result.ok.some((value) => value.status === 'pending' && value.version === 3 && value.items[0].ordered === 12));
      assert.equal(final.cancelledBy, undefined);
      assert.equal(final.cancelledAt, undefined);
      assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm + 1);
    }
  });

  test('RACE-DB-07: fallo de escritura inyectado revierte cierre y cancelación', async () => {
    const closingOrder = await createPending();
    const cancellingOrder = await createPending();
    const svc = services();
    const original = PurchaseOrderModel.updateOne;
    let failuresRemaining = 2;
    PurchaseOrderModel.updateOne = function failing(filter, update, options) {
      if (isTerminalWrite(update) && failuresRemaining > 0) {
        failuresRemaining -= 1;
        return Promise.reject(new Error('Fallo de escritura inyectado'));
      }
      return original.call(this, filter, update, options);
    };

    try {
      const closeResult = await close(svc, closingOrder.id).then(
        () => null,
        (error) => error
      );
      const cancelResult = await cancel(svc, cancellingOrder.id).then(
        () => null,
        (error) => error
      );
      assert.ok(closeResult);
      assert.ok(cancelResult);
    } finally {
      PurchaseOrderModel.updateOne = original;
    }

    assert.equal((await persisted(closingOrder.id)).status, 'pending');
    assert.equal((await persisted(cancellingOrder.id)).status, 'pending');
    assert.equal(await StockMovementModel.countDocuments({}), 0);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
  });

  test('ADR-033: solo pending bloquea; cierre y cancelación no decrementan la guarda', async () => {
    const svc = services();
    const productId = String(seeded.product._id);
    const beforeGuard = (await ProductModel.findById(productId).lean()).pendingOrderGuardRevision;

    const pending = await createPending();
    const blocked = await svc.productService.setStatus(productId, {
      expectedVersion: 1,
      isActive: false
    }).then(() => null, (error) => error);
    assert.ok(blocked);
    assert.equal(blocked.status, 409);

    assert.equal((await close(svc, pending.id)).status, 'received');
    const afterClose = await svc.productService.setStatus(productId, {
      expectedVersion: 1,
      isActive: false
    });
    assert.equal(afterClose.isActive, false);

    await ProductModel.updateOne(
      { _id: productId },
      { $set: { isActive: true, version: afterClose.version } }
    );
    const second = await createPending();
    assert.equal((await cancel(svc, second.id)).status, 'cancelled');
    const afterCancel = await svc.productService.setStatus(productId, {
      expectedVersion: afterClose.version,
      isActive: false
    });
    assert.equal(afterCancel.isActive, false);

    const finalGuard = (await ProductModel.findById(productId).lean()).pendingOrderGuardRevision;
    assert.equal(finalGuard, beforeGuard + 2, 'confirmaciones sí incrementan; cierre/cancelación no decrementan');
  });

  test('RACE-DB-08: recibir antes de cerrar conserva recepción, stock y movimiento', async () => {
    const order = await createPending();
    const svc = services();
    const received = await receive(svc, order.id, 'race-db-08');
    const closed = await close(svc, order.id, 'cierre-tras-recepcion');

    assert.equal(received.status, 'pending');
    assert.equal(received.version, 3);
    assert.equal(received.items[0].received, 2);
    assert.equal(received.receipts.length, 1);

    assert.equal(closed.status, 'received');
    assert.equal(closed.version, 4);
    assert.equal(closed.items[0].received, 2);
    assert.equal(closed.receipts.length, 1);
    assert.equal(closed.closureOutcome, 'short');

    const final = await persisted(order.id);
    assert.equal(final.status, 'received');
    assert.equal(final.version, 4);
    assert.equal(final.received, 2);
    assert.equal(final.receipts, 1);
    assert.equal(final.closureOutcome, 'short');

    const movements = await StockMovementModel.find({}).lean();
    assert.equal(movements.length, 1);
    assert.equal(movements[0].quantityChange, 2);
    assert.equal(movements[0].previousStock, 5);
    assert.equal(movements[0].newStock, 7);
    assert.match(movements[0].originRef, /^purchaseOrders\.receipt:/);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
    assert.equal((await ProductModel.findById(seeded.product._id).lean()).stock, 7);
  });

  test('RACE-DB-09: editar pending antes de cerrar conserva la orden sin tocar inventario', async () => {
    const order = await createPending();
    const svc = services();
    const productId = String(seeded.product._id);
    const guardAfterConfirm = (await ProductModel.findById(productId).lean()).pendingOrderGuardRevision;

    const edited = await edit(svc, order.id, order.version);
    const closed = await close(svc, order.id, 'cierre-tras-edicion');

    assert.equal(edited.status, 'pending');
    assert.equal(edited.version, 3);
    assert.equal(edited.items[0].ordered, 12);

    assert.equal(closed.status, 'received');
    assert.equal(closed.version, 4);
    assert.equal(closed.items[0].ordered, 12);
    assert.equal(closed.closureOutcome, 'none');

    const final = await persisted(order.id);
    assert.equal(final.status, 'received');
    assert.equal(final.version, 4);
    assert.equal(final.ordered, 12);
    assert.equal(final.received, 0);
    assert.equal(final.receipts, 0);
    assert.equal(final.closureOutcome, 'none');

    const productAfter = await ProductModel.findById(productId).lean();
    assert.equal(productAfter.stock, 5);
    assert.equal(productAfter.pendingOrderGuardRevision, guardAfterConfirm + 1);
    assert.equal(await StockMovementModel.countDocuments({}), 0);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
  });
});
