import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createServices } from '../../src/services/index.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import {
  connectPurchaseOrderDb,
  purchaseOrderDbAvailable,
  resetPurchaseOrderData
} from '../helpers/purchaseOrderTestDb.js';

const DB_NAME = 'minimarket_test_08_po_races';
const JWT_SECRET = 'test-secret-for-08-purchase-races-32-chars';
const RACES_ENABLED = process.env.PURCHASE_ORDER_RACE_TESTS === '1';
const USER = '507f1f77bcf86cd799439001';

/** Barrera de sincronización: no inyecta fallos, solo solapa las escrituras. */
function barrier(size, timeoutMs = 5000) {
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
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

function assertConflict(result) {
  assert.equal(result.status, 'rejected', 'la operación perdedora debe fallar');
  assert.equal(result.reason.status, 409, `conflicto esperado: ${result.reason?.message}`);
  assert.equal(result.reason.code, 'CONFLICT');
}

/**
 * En la carrera B la edición `pending` puede perder de dos formas autorizadas:
 * `409 CONFLICT` por WriteConflict/catálogo revalidado (R12-S02/S03), o
 * `400 VALIDATION_ERROR` porque releyó el producto incorporado ya inactivo
 * (`assertCatalog` sin `conflictOnInactive`, `purchaseOrderService.js:665-669`).
 * No se relaja `assertConflict`, usado por las demás carreras.
 */
function assertRaceBLoser(result) {
  assert.equal(result.status, 'rejected', 'la edición perdedora debe fallar');
  const reason = result.reason;

  if (reason.status === 409) {
    assert.equal(reason.code, 'CONFLICT');
    assert.ok(
      ['Conflicto de concurrencia', 'El catálogo cambió durante la operación'].includes(reason.message),
      `409 inesperado en la carrera B: ${reason.message}`
    );
    return;
  }

  assert.equal(
    reason.status,
    400,
    `perdedor inesperado: ${reason.status} ${reason.code}: ${reason.message}`
  );
  assert.equal(reason.code, 'VALIDATION_ERROR');
  const details = Array.isArray(reason.details) ? reason.details : [];
  assert.ok(
    details.some(
      (detail) =>
        detail?.field === 'items[1].productId' &&
        detail?.message === 'El producto está inactivo'
    ),
    `400 inesperado en la carrera B: ${JSON.stringify(details)}`
  );
}

function productData(barcode, supplierId, categoryId) {
  return {
    name: `Producto carrera ${barcode}`,
    description: '',
    barcode,
    stock: 7,
    minStock: 10,
    categoryId,
    suppliers: [supplierId],
    primarySupplier: supplierId,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 900,
    isActive: true,
    version: 1
  };
}

async function seedProducts(count) {
  const category = await CategoryModel.create({ name: 'Carrera pedidos', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor carrera', isActive: true });
  const docs = await ProductModel.create(
    Array.from({ length: count }, (_, index) =>
      productData(`PO-RACE-${index + 1}`, supplier._id, category._id))
  );
  return { category, supplier, products: docs };
}

function services() {
  return createServices({ connection: mongoose.connection, jwtSecret: JWT_SECRET });
}

async function createDraft(productIds) {
  return services().purchaseOrderService.create({
    dto: {
      supplierId: String(productIds.supplierId),
      items: productIds.ids.map((productId) => ({ productId: String(productId), quantity: 2 }))
    },
    userId: USER
  });
}

async function createPending(productIds) {
  const draft = await createDraft(productIds);
  const pending = await services().purchaseOrderService.confirm({ id: draft.id, userId: USER });
  return pending;
}

/**
 * Ejecuta dos operaciones reales en la misma base transaccional. La barrera
 * solo sincroniza el momento de escritura; no simula errores ni reemplaza la
 * base por dobles. `F` se prueba por separado con inyección explícita.
 */
async function runRace({ productIds = [], orderIds = [], work }) {
  const arrive = barrier(2);
  const originalProductUpdate = ProductModel.updateOne;
  const originalStartSession = mongoose.connection.startSession;
  const watchedProducts = productIds.map(String);
  const watchedOrders = orderIds.map(String);
  let sessions = 0;

  const watch = async (invoke) => {
    await arrive();
    return invoke();
  };

  ProductModel.updateOne = function raceProductUpdate(filter, update, options) {
    const target = String(filter?._id ?? '');
    const guarded = update?.$inc?.pendingOrderGuardRevision !== undefined;
    const deactivating = update?.$set?.isActive === false;
    if (watchedProducts.includes(target) && (guarded || deactivating)) {
      return watch(() => originalProductUpdate.call(this, filter, update, options));
    }
    return originalProductUpdate.call(this, filter, update, options);
  };

  mongoose.connection.startSession = function countedStartSession(...args) {
    sessions += 1;
    return originalStartSession.apply(this, args);
  };

  // La actualización condicional del pedido también se usa como punto de
  // sincronización en las carreras entre confirmaciones/ediciones.
  const PurchaseOrderModel = mongoose.models.PurchaseOrder;
  const originalModelOrderUpdate = PurchaseOrderModel.updateOne;
  PurchaseOrderModel.updateOne = function raceOrderUpdate(filter, update, options) {
    const target = String(filter?._id ?? '');
    const confirms = update?.$set?.status === 'pending';
    const edits = update?.$set?.items !== undefined;
    if (watchedOrders.includes(target) && (confirms || edits)) {
      return watch(() => originalModelOrderUpdate.call(this, filter, update, options));
    }
    return originalModelOrderUpdate.call(this, filter, update, options);
  };

  try {
    const injected = services();
    const results = await Promise.allSettled(work(injected));
    results.sessions = sessions;
    return results;
  } finally {
    ProductModel.updateOne = originalProductUpdate;
    PurchaseOrderModel.updateOne = originalModelOrderUpdate;
    mongoose.connection.startSession = originalStartSession;
  }
}

async function orderSnapshot(id) {
  const order = await mongoose.models.PurchaseOrder.findById(id).lean();
  return order;
}

async function guardOf(productId) {
  const product = await ProductModel.findById(productId).lean();
  return product.pendingOrderGuardRevision;
}

if (!RACES_ENABLED) {
  test('carreras reales de pedidos omitidas: requiere PURCHASE_ORDER_RACE_TESTS=1', { skip: true }, () => {});
} else if (!purchaseOrderDbAvailable(DB_NAME)) {
  test('carreras reales de pedidos omitidas: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('08-pedidos P4: carreras reales en base Atlas aislada', () => {
    let connected = false;
    let seedData;

    before(async () => {
      connected = await connectPurchaseOrderDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetPurchaseOrderData();
      seedData = await seedProducts(4);
    });

    test('A: desactivación frente a confirmación; nunca pending con producto inactivo', async () => {
      const product = seedData.products[0];
      const draft = await createDraft({ supplierId: seedData.supplier._id, ids: [product._id] });
      const results = await runRace({
        productIds: [product._id],
        work: (svc) => [
          svc.productService.setStatus(String(product._id), { expectedVersion: 1, isActive: false }),
          svc.purchaseOrderService.confirm({ id: draft.id, userId: USER })
        ]
      });
      const [deactivation, confirmation] = results;
      const afterProduct = await ProductModel.findById(product._id).lean();
      const afterOrder = await orderSnapshot(draft.id);

      if (deactivation.status === 'fulfilled') {
        assertConflict(confirmation);
        assert.equal(afterProduct.isActive, false);
        assert.equal(afterOrder.status, 'draft');
        assert.equal(await guardOf(product._id), 0);
      } else {
        assertConflict(deactivation);
        assert.equal(afterProduct.isActive, true);
        assert.equal(afterOrder.status, 'pending');
        assert.equal(await guardOf(product._id), 1);
      }
      assert.ok(results.sessions >= 3, 'la carrera debe provocar reintento transaccional');
      assert.equal(afterProduct.stock, 7);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });

    test('B: desactivación frente a edición pending que incorpora el producto', async () => {
      const [original, incorporated] = seedData.products;
      const pending = await createPending({ supplierId: seedData.supplier._id, ids: [original._id] });
      const results = await runRace({
        productIds: [incorporated._id],
        work: (svc) => [
          svc.productService.setStatus(String(incorporated._id), { expectedVersion: 1, isActive: false }),
          svc.purchaseOrderService.update({
            id: pending.id,
            userId: USER,
            dto: {
              supplierId: String(seedData.supplier._id),
              items: [
                { productId: String(original._id), quantity: 1 },
                { productId: String(incorporated._id), quantity: 3 }
              ],
              version: 2
            }
          })
        ]
      });
      const [deactivation, edit] = results;
      const afterProduct = await ProductModel.findById(incorporated._id).lean();
      const afterOrder = await orderSnapshot(pending.id);

      if (deactivation.status === 'fulfilled') {
        assertRaceBLoser(edit);
        assert.equal(afterProduct.isActive, false);
        assert.equal(afterOrder.items.length, 1);
        assert.equal(await guardOf(incorporated._id), 0);
      } else {
        assertConflict(deactivation);
        assert.equal(afterProduct.isActive, true);
        assert.equal(afterOrder.items.length, 2);
        assert.equal(await guardOf(incorporated._id), 1);
      }
      assert.equal(await guardOf(original._id), edit.status === 'fulfilled' ? 2 : 1);
      assert.equal(afterOrder.orderNumber, pending.orderNumber);
      assert.equal(afterProduct.stock, 7);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('C: desactivación frente a confirmación multiproducto sin guarda parcial', async () => {
      const [target, other] = seedData.products;
      const draft = await createDraft({ supplierId: seedData.supplier._id, ids: [target._id, other._id] });
      const results = await runRace({
        productIds: [target._id],
        work: (svc) => [
          svc.productService.setStatus(String(target._id), { expectedVersion: 1, isActive: false }),
          svc.purchaseOrderService.confirm({ id: draft.id, userId: USER })
        ]
      });
      const [deactivation, confirmation] = results;
      const afterTarget = await ProductModel.findById(target._id).lean();
      const afterOrder = await orderSnapshot(draft.id);
      const targetGuard = await guardOf(target._id);
      const otherGuard = await guardOf(other._id);

      assert.equal(targetGuard, otherGuard, 'la guarda multiproducto no puede quedar a medias');
      if (deactivation.status === 'fulfilled') {
        assertConflict(confirmation);
        assert.equal(afterTarget.isActive, false);
        assert.equal(afterOrder.status, 'draft');
        assert.equal(targetGuard, 0);
      } else {
        assertConflict(deactivation);
        assert.equal(afterTarget.isActive, true);
        assert.equal(afterOrder.status, 'pending');
        assert.equal(targetGuard, 1);
      }
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('D: dos confirmaciones concurrentes sobre el mismo draft', async () => {
      const product = seedData.products[0];
      const draft = await createDraft({ supplierId: seedData.supplier._id, ids: [product._id] });
      const results = await runRace({
        productIds: [product._id],
        work: (svc) => [
          svc.purchaseOrderService.confirm({ id: draft.id, userId: USER }),
          svc.purchaseOrderService.confirm({ id: draft.id, userId: USER })
        ]
      });

      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
      assertConflict(results.find((result) => result.status === 'rejected'));

      const afterOrder = await orderSnapshot(draft.id);
      assert.equal(afterOrder.status, 'pending');
      assert.equal(afterOrder.version, 2);
      assert.equal(afterOrder.orderNumber, draft.orderNumber);
      assert.equal(await guardOf(product._id), 1, 'la guarda no puede duplicarse');
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('E: dos ediciones concurrentes del mismo pending', async () => {
      const [original, addedA, addedB] = seedData.products;
      const pending = await createPending({ supplierId: seedData.supplier._id, ids: [original._id] });
      const results = await runRace({
        productIds: [original._id],
        work: (svc) => [
          svc.purchaseOrderService.update({
            id: pending.id,
            userId: USER,
            dto: {
              supplierId: String(seedData.supplier._id),
              items: [
                { productId: String(original._id), quantity: 1 },
                { productId: String(addedA._id), quantity: 2 }
              ],
              version: 2
            }
          }),
          svc.purchaseOrderService.update({
            id: pending.id,
            userId: USER,
            dto: {
              supplierId: String(seedData.supplier._id),
              items: [
                { productId: String(original._id), quantity: 4 },
                { productId: String(addedB._id), quantity: 3 }
              ],
              version: 2
            }
          })
        ]
      });

      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      assertConflict(results.find((result) => result.status === 'rejected'));
      const afterOrder = await orderSnapshot(pending.id);
      assert.equal(afterOrder.version, 3);
      assert.equal(await guardOf(original._id), 2);
      assert.equal(await guardOf(addedA._id), afterOrder.items.some(
        (item) => String(item.productId) === String(addedA._id)) ? 1 : 0);
      assert.equal(await guardOf(addedB._id), afterOrder.items.some(
        (item) => String(item.productId) === String(addedB._id)) ? 1 : 0);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('F: unavailable y excepción inyectados bloquean la desactivación (simulación, no carrera natural)', async () => {
      const product = seedData.products[0];
      await createPending({ supplierId: seedData.supplier._id, ids: [product._id] });

      for (const adapter of [
        async () => 'unavailable',
        async () => {
          throw new Error('fallo inyectado en el adaptador');
        }
      ]) {
        const injected = createServices({
          connection: mongoose.connection,
          jwtSecret: JWT_SECRET,
          hasPendingOrders: adapter
        });
        const result = await injected.productService.setStatus(
          String(product._id),
          { expectedVersion: 1, isActive: false }
        ).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        );
        assertConflict(result);
        const after = await ProductModel.findById(product._id).lean();
        assert.equal(after.isActive, true);
      }
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });
  });
}

async function disconnectTestDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
