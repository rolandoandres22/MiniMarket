import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createServices } from '../../src/services/index.js';
import { ensureCounter } from '../../src/services/counterService.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { BusinessSettingsModel, BUSINESS_SETTINGS_ID } from '../../src/models/businessSettings.model.js';
import { disconnectTestDb, testMongoUri } from '../helpers/buildAuthApp.js';
import {
  connectPurchaseOrderDb,
  purchaseOrderDbAvailable,
  resetPurchaseOrderData
} from '../helpers/purchaseOrderTestDb.js';

/**
 * A2 — integridad comercial (T115) y snapshots históricos (T116) entre 04 y 08.
 *
 * Base derivada exclusiva. Ninguna aserción depende de dobles: las carreras son
 * transacciones reales sobre MongoDB; el único fallo inyectado (S-03) está
 * marcado explícitamente como simulación de error, no como carrera.
 */
const DB_NAME = 'minimarket_test_04_po_snapshots';
const ENABLED = process.env.PURCHASE_ORDER_SNAPSHOT_TESTS === '1';
const JWT_SECRET = 'test-secret-for-04-po-snapshots-32-caracteres';
const ADMIN = '507f1f77bcf86cd799439001';
const SELLER = '507f1f77bcf86cd799439002';

const OTRAS_BASES = [
  'minimarket',
  'minimarket_test_04_products', 'minimarket_test_04_transactions', 'minimarket_test_04_races',
  'minimarket_test_05_inventory', 'minimarket_test_05_inventory_http',
  'minimarket_test_06_business_settings', 'minimarket_test_06_sales_preview',
  'minimarket_test_06_sales_confirm', 'minimarket_test_06_sales_cancel',
  'minimarket_test_06_sales_atlas', 'minimarket_test_06_sales_i1',
  'minimarket_test_08_purchase_orders', 'minimarket_test_08_po_confirm',
  'minimarket_test_08_po_races', 'minimarket_test_08_po_receipts',
  'minimarket_test_08_po_receipts_audit', 'minimarket_test_08_po_lifecycle',
  'minimarket_test_08_po_transition_races',
  'minimarket_test_09_reports_sales_atlas', 'minimarket_test_09_topproducts_atlas',
  'minimarket_test_09_lowstock_atlas'
];

const COMMERCIAL_FIELDS = [
  'name', 'description', 'stock', 'minStock', 'barcode', 'barcodeNormalized',
  'categoryId', 'suppliers', 'primarySupplier', 'pricingMode', 'costPriceCents',
  'profitPercentage', 'profitPercentageScaled', 'salePriceCents', 'isActive'
];
const VERSION_FIELDS = [
  'version', 'stockRevision', 'priceRevision', 'pendingOrderGuardRevision'
];

/** Normaliza ObjectId/Date para comparar documentos persistidos sin Transform de Mongoose. */
function normalize(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value?._bsontype === 'ObjectId') return String(value);
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = normalize(value[key]);
    return out;
  }
  return value;
}

function withoutGuard(projection) {
  const { pendingOrderGuardRevision, ...rest } = projection;
  return rest;
}

async function productProjection(id) {
  const doc = await ProductModel.findById(id).lean();
  assert.ok(doc, `producto ${id} debe existir`);
  const result = {};
  for (const field of COMMERCIAL_FIELDS) result[field] = doc[field];
  for (const field of VERSION_FIELDS) result[field] = doc[field];
  result.createdAt = doc.createdAt;
  result.updatedAt = doc.updatedAt;
  return normalize(result);
}

async function saleSnapshot(id) {
  const doc = await SaleModel.findById(id).lean();
  assert.ok(doc, 'la venta histórica debe existir');
  return normalize({
    saleNumber: doc.saleNumber,
    sellerId: doc.sellerId,
    items: doc.items,
    discount: doc.discount,
    totalCents: doc.totalCents,
    paymentMethod: doc.paymentMethod,
    status: doc.status,
    businessSnapshot: doc.businessSnapshot,
    confirmation: doc.confirmation,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  });
}

/**
 * Proyección histórica de pedido. `includeItems` se usa solo para el pedido
 * terminal: en un `pending` editado, `items[].ordered` y `supplierId` pueden
 * cambiar legítimamente y no deben exigirse idénticos.
 */
async function orderSnapshot(id, { includeItems = false } = {}) {
  const doc = await PurchaseOrderModel.findById(id).lean();
  assert.ok(doc, `pedido ${id} debe existir`);
  const result = {
    orderNumber: doc.orderNumber,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt,
    receipts: doc.receipts ?? []
  };
  if (includeItems) {
    // Auditoría de confirmación/cierre: inmutable solo en el pedido terminal
    // histórico; en el pedido que se confirma durante la carrera cambia válidamente.
    result.confirmedBy = doc.confirmedBy;
    result.confirmedAt = doc.confirmedAt;
    result.supplierId = doc.supplierId;
    result.items = (doc.items ?? []).map((item) => ({
      productId: item.productId, ordered: item.ordered, received: item.received
    }));
    result.closedBy = doc.closedBy;
    result.closedAt = doc.closedAt;
    result.closureReason = doc.closureReason;
    result.closureOutcome = doc.closureOutcome;
  }
  return normalize(result);
}

async function counts() {
  return {
    movements: await StockMovementModel.countDocuments({}),
    idempotency: await IdempotencyRecordModel.countDocuments({}),
    sales: await SaleModel.countDocuments({})
  };
}

function assertIsolatedName() {
  const uri = testMongoUri(DB_NAME);
  assert.ok(uri, 'debe existir MONGODB_URI de prueba');
  assert.equal(new URL(uri).pathname, `/${DB_NAME}`, 'la suite solo usa su base derivada');
  assert.equal(mongoose.connection.name, DB_NAME, 'conexión inesperada');
  assert.notEqual(DB_NAME, 'minimarket', 'nunca base de desarrollo/producción');
  for (const otra of OTRAS_BASES) {
    assert.notEqual(DB_NAME, otra, `colisión con base de otra suite: ${otra}`);
  }
}

/** Barrera: sincroniza el momento de escritura, no inyecta errores. */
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

function services() {
  return createServices({ connection: mongoose.connection, jwtSecret: JWT_SECRET });
}

function assertConflict(result) {
  assert.equal(result.status, 'rejected', 'la operación perdedora debe fallar');
  assert.equal(
    result.reason.status,
    409,
    `conflicto esperado (${result.reason.code}): ${JSON.stringify(result.reason.details ?? result.reason.message)}`
  );
  assert.equal(result.reason.code, 'CONFLICT');
}

/**
 * En la edición `pending`, `assertCatalog` usa `conflictOnInactive: false`
 * (`purchaseOrderService.js:665-669`): si la desactivación ganó, el perdedor
 * recibe 400 VALIDATION_ERROR con detalle de producto inactivo, no 409. Se
 * aceptan ambos códigos documentados sin relajar ninguna aserción de estado.
 */
function assertLoser(result) {
  assert.equal(result.status, 'rejected', 'la operación perdedora debe fallar');
  if (result.reason.status === 409 && result.reason.code === 'CONFLICT') return;
  if (result.reason.status === 400 && result.reason.code === 'VALIDATION_ERROR') {
    const details = result.reason.details ?? [];
    assert.ok(
      details.some((detail) => /producto está inactivo/i.test(detail.message)),
      `400 inesperado: ${JSON.stringify(details)}`
    );
    return;
  }
  assert.fail(`perdedor inesperado: ${result.reason.status} ${result.reason.code}`);
}

/**
 * Dos operaciones reales solapadas en la guarda técnica o en la desactivación.
 * Cuenta sesiones para acreditar el reintento transaccional de `withTransaction`.
 */
async function runRace({ productIds = [], work }) {
  const arrive = barrier(2);
  const originalProductUpdate = ProductModel.updateOne;
  const originalStartSession = mongoose.connection.startSession;
  const watched = productIds.map(String);
  let sessions = 0;

  ProductModel.updateOne = function raceProductUpdate(filter, update, options) {
    const target = String(filter?._id ?? '');
    const guarded = update?.$inc?.pendingOrderGuardRevision !== undefined;
    const deactivating = update?.$set?.isActive === false;
    if (watched.includes(target) && (guarded || deactivating)) {
      return arrive().then(() => originalProductUpdate.call(this, filter, update, options));
    }
    return originalProductUpdate.call(this, filter, update, options);
  };
  mongoose.connection.startSession = function countedStartSession(...args) {
    sessions += 1;
    return originalStartSession.apply(this, args);
  };

  try {
    const injected = services();
    const results = await Promise.allSettled(work(injected));
    results.sessions = sessions;
    return results;
  } finally {
    ProductModel.updateOne = originalProductUpdate;
    mongoose.connection.startSession = originalStartSession;
  }
}

function productData(barcode, name, salePriceCents, stock, categoryId, supplierId) {
  return {
    name,
    description: `Descripción histórica de ${barcode}`,
    barcode,
    stock,
    minStock: 3,
    categoryId,
    suppliers: [supplierId],
    primarySupplier: supplierId,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents,
    isActive: true,
    version: 1
  };
}

async function seed() {
  const category = await CategoryModel.create({ name: 'Categoría snapshots 04↔08', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor snapshots', isActive: true });
  const products = await ProductModel.create([
    productData('SNAP-1', 'Leche histórica', 1250, 12, category._id, supplier._id),
    productData('SNAP-2', 'Pan histórico', 900, 10, category._id, supplier._id),
    productData('SNAP-3', 'Café histórico', 775, 9, category._id, supplier._id),
    productData('SNAP-4', 'Producto incorporable', 640, 8, category._id, supplier._id)
  ]);
  await BusinessSettingsModel.create({
    _id: BUSINESS_SETTINGS_ID,
    name: 'MiniMarket Histórico',
    address: 'Av. Snapshots 123',
    phone: '555-0100',
    footer: 'Datos históricos conservados'
  });
  await ensureCounter(CounterModel);
  return { category, supplier, products };
}

/** Venta confirmada por el servicio real de 06 (preview → confirmación). */
async function seedHistoricalSale(svc, products) {
  const preview = await svc.salePreviewService.preview({
    items: [
      { productId: String(products[0]._id), quantity: 2 },
      { productId: String(products[1]._id), quantity: 1 }
    ],
    discount: { type: 'fixed', value: 0 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false,
    userId: SELLER
  });
  const confirmed = await svc.saleConfirmationService.confirm({
    dto: {
      items: [
        { productId: String(products[0]._id), quantity: 2 },
        { productId: String(products[1]._id), quantity: 1 }
      ],
      discount: { type: 'fixed', value: 0 },
      paymentMethod: 'cash',
      acceptsNegativeStock: false,
      revisionToken: preview.revisionToken
    },
    idempotencyKey: 'snap-venta-historica-01',
    userId: SELLER
  });
  assert.equal(confirmed.status, 201);
  const sale = await SaleModel.findById(confirmed.body.id).lean();
  assert.ok(sale);
  return sale;
}

/** Pedido histórico completo: draft → pending → recepción → cierre. */
async function seedHistoricalOrder(svc, supplierId, products) {
  const draft = await svc.purchaseOrderService.create({
    dto: {
      supplierId: String(supplierId),
      items: [
        { productId: String(products[0]._id), quantity: 4 },
        { productId: String(products[1]._id), quantity: 3 }
      ]
    },
    userId: ADMIN
  });
  const pending = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN });
  assert.equal(pending.status, 'pending');
  const received = await svc.purchaseOrderService.receive({
    id: pending.id,
    dto: { items: [{ productId: String(products[0]._id), quantity: 3 }] },
    idempotencyKey: 'snap-recepcion-historica-01',
    userId: ADMIN
  });
  assert.equal(received.items.find(
    (item) => String(item.productId) === String(products[0]._id)
  ).received, 3);
  const closed = await svc.purchaseOrderService.close({
    id: pending.id,
    dto: { reason: 'Cierre histórico de prueba' },
    userId: ADMIN
  });
  assert.equal(closed.status, 'received');
  return closed;
}

async function createDraft(svc, supplierId, ids, { quantities } = {}) {
  return svc.purchaseOrderService.create({
    dto: {
      supplierId: String(supplierId),
      items: ids.map((id, index) => ({
        productId: String(id),
        quantity: quantities?.[index] ?? 2
      }))
    },
    userId: ADMIN
  });
}

if (!ENABLED) {
  test('snapshots 04↔08 omitidos: requiere PURCHASE_ORDER_SNAPSHOT_TESTS=1', { skip: true }, () => {});
} else if (!purchaseOrderDbAvailable(DB_NAME)) {
  test('snapshots 04↔08 omitidos: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('04↔08 A2: integridad comercial, snapshots y carreras en base Atlas aislada', () => {
    let seedData;
    let svc;
    let historicalSale;
    let historicalOrder;
    let baseline;
    let connected = false;

    before(async () => {
      connected = await connectPurchaseOrderDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
      assertIsolatedName();
      const hello = await mongoose.connection.db.admin().command({ hello: 1 });
      assert.ok(hello.setName, 'las transacciones requieren replica set');
      assert.equal(hello.isWritablePrimary, true, 'la suite debe conectarse al primario');
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetPurchaseOrderData();
      await BusinessSettingsModel.deleteMany({});
      seedData = await seed();
      svc = services();
      historicalSale = await seedHistoricalSale(svc, seedData.products);
      historicalOrder = await seedHistoricalOrder(
        svc, seedData.supplier._id, seedData.products
      );
      assertIsolatedName();
      baseline = {
        sale: await saleSnapshot(historicalSale._id),
        order: await orderSnapshot(historicalOrder.id, { includeItems: true }),
        counts: await counts()
      };
    });

    test('S-01 T115: escritura técnica conserva updatedAt y todos los campos comerciales', async () => {
      const [first, second] = seedData.products;
      const beforeFirst = await productProjection(first._id);
      const beforeSecond = await productProjection(second._id);
      const draft = await createDraft(svc, seedData.supplier._id, [first._id, second._id]);

      const confirmed = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN });
      assert.equal(confirmed.status, 'pending');

      for (const [id, before] of [[first._id, beforeFirst], [second._id, beforeSecond]]) {
        const after = await productProjection(id);
        assert.equal(after.pendingOrderGuardRevision, before.pendingOrderGuardRevision + 1);
        // ADR-033: solo cambia la guarda; el resto de la proyección es idéntica.
        assert.deepEqual(withoutGuard(after), withoutGuard(before));
        // Aserciones literales exigidas por T115.
        assert.equal(after.version, before.version);
        assert.equal(after.updatedAt, before.updatedAt);
        assert.equal(after.stock, before.stock);
        assert.equal(after.stockRevision, before.stockRevision);
        assert.equal(after.priceRevision, before.priceRevision);
        assert.equal(after.name, before.name);
        assert.equal(after.barcode, before.barcode);
        assert.equal(after.barcodeNormalized, before.barcodeNormalized);
        assert.equal(after.description, before.description);
        assert.equal(after.minStock, before.minStock);
        assert.equal(after.pricingMode, before.pricingMode);
        assert.equal(after.costPriceCents, before.costPriceCents);
        assert.equal(after.salePriceCents, before.salePriceCents);
        assert.equal(after.isActive, before.isActive);
        assert.equal(after.categoryId, before.categoryId);
        assert.deepEqual(after.suppliers, before.suppliers);
        assert.equal(after.primarySupplier, before.primarySupplier);
      }

      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), baseline.order);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-02 T115: orden determinista de guardas multiproducto', async () => {
      const ids = seedData.products.slice(0, 3).map((product) => String(product._id));
      const entradaInvertida = [...ids].reverse();
      const draft = await createDraft(svc, seedData.supplier._id, entradaInvertida);
      const antesPorProducto = await Promise.all(ids.map((id) => productProjection(id)));

      const escritas = [];
      const original = ProductModel.updateOne;
      ProductModel.updateOne = function recordingUpdate(filter, update, options) {
        if (update?.$inc?.pendingOrderGuardRevision !== undefined) {
          escritas.push(String(filter._id));
        }
        return original.call(this, filter, update, options);
      };
      try {
        const confirmed = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN });
        assert.equal(confirmed.status, 'pending');
      } finally {
        ProductModel.updateOne = original;
      }

      const esperado = [...new Set(ids)].sort((left, right) => left.localeCompare(right));
      assert.deepEqual(escritas, esperado);
      // El pedido histórico ya escribió una guarda en los dos primeros productos.
      for (const [index, id] of ids.entries()) {
        const despues = await productProjection(id);
        assert.equal(despues.pendingOrderGuardRevision, antesPorProducto[index].pendingOrderGuardRevision + 1);
        assert.deepEqual(withoutGuard(despues), withoutGuard(antesPorProducto[index]));
      }
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-03 T115/C: fallo en guarda intermedia revierte todo sin snapshots alterados', async () => {
      const ids = seedData.products.slice(0, 3).map((product) => product._id);
      const draft = await createDraft(svc, seedData.supplier._id, ids);
      const antes = await Promise.all(ids.map((id) => productProjection(id)));
      const orden = [...ids].map(String).sort((left, right) => left.localeCompare(right));
      const victima = orden[1];

      const original = ProductModel.updateOne;
      ProductModel.updateOne = function failingGuard(filter, update, options) {
        if (String(filter._id) === victima &&
            update?.$inc?.pendingOrderGuardRevision !== undefined) {
          return Promise.reject(new Error('fallo inyectado en guarda intermedia'));
        }
        return original.call(this, filter, update, options);
      };
      let response;
      try {
        response = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN })
          .then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason }));
      } finally {
        ProductModel.updateOne = original;
      }

      // Simulación de error a nivel servicio: se propaga el Error inyectado;
      // el sobre HTTP 500/INTERNAL_ERROR ya se comprueba en P4-34.
      assert.equal(response.status, 'rejected');
      assert.ok(response.reason instanceof Error);
      assert.match(response.reason.message, /fallo inyectado en guarda intermedia/);

      const order = await PurchaseOrderModel.findById(draft.id).lean();
      assert.equal(order.status, 'draft');
      assert.equal(order.version, 1);
      for (const [index, id] of ids.entries()) {
        const despues = await productProjection(id);
        assert.equal(despues.pendingOrderGuardRevision, antes[index].pendingOrderGuardRevision);
        assert.deepEqual(withoutGuard(despues), withoutGuard(antes[index]));
      }
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), baseline.order);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-04 T115: dos confirmaciones concurrentes no duplican la guarda', async () => {
      const target = seedData.products[0];
      const before = await productProjection(target._id);
      const draft = await createDraft(svc, seedData.supplier._id, [target._id]);

      const results = await runRace({
        productIds: [target._id],
        work: (injected) => [
          injected.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN }),
          injected.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN })
        ]
      });

      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
      assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
      assertConflict(results.find((result) => result.status === 'rejected'));
      assert.equal((await productProjection(target._id)).pendingOrderGuardRevision, before.pendingOrderGuardRevision + 1);
      assert.equal((await PurchaseOrderModel.findById(draft.id).lean()).version, 2);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-05: desactivación efectiva incrementa versión sin incrementar la guarda', async () => {
      const target = seedData.products[3];
      const before = await productProjection(target._id);
      const changed = await svc.productService.setStatus(String(target._id), {
        expectedVersion: 1, isActive: false
      });
      assert.equal(changed.isActive, false);
      const after = await productProjection(target._id);
      assert.equal(after.version, before.version + 1);
      assert.equal(after.pendingOrderGuardRevision, before.pendingOrderGuardRevision);
      assert.notEqual(after.updatedAt, before.updatedAt);
      assert.equal(after.stock, before.stock);
      assert.equal(after.priceRevision, before.priceRevision);
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-06 T116: snapshots de venta real permanecen intactos tras escritura técnica', async () => {
      const target = seedData.products[0];
      const antesVenta = await saleSnapshot(historicalSale._id);
      const antesPedido = await orderSnapshot(historicalOrder.id, { includeItems: true });
      const draft = await createDraft(svc, seedData.supplier._id, [target._id]);
      const confirmed = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN });
      assert.equal(confirmed.status, 'pending');

      const despuesVenta = await saleSnapshot(historicalSale._id);
      assert.deepEqual(despuesVenta, antesVenta);
      assert.deepEqual(despuesVenta.items, antesVenta.items);
      assert.deepEqual(despuesVenta.businessSnapshot, antesVenta.businessSnapshot);
      assert.deepEqual(despuesVenta.confirmation, antesVenta.confirmation);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), antesPedido);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-07 T116: snapshots de pedido histórico intactos tras incorporación a pending', async () => {
      const [original, incorporado] = [seedData.products[1], seedData.products[3]];
      const pending = await createDraft(svc, seedData.supplier._id, [original._id]);
      await svc.purchaseOrderService.confirm({ id: pending.id, userId: ADMIN });
      const historicoAntes = await orderSnapshot(historicalOrder.id, { includeItems: true });
      const ventaAntes = await saleSnapshot(historicalSale._id);
      const guardaOriginalAntes = await productProjection(original._id);
      const guardaIncorporadoAntes = await productProjection(incorporado._id);

      const editado = await svc.purchaseOrderService.update({
        id: pending.id,
        userId: ADMIN,
        dto: {
          supplierId: String(seedData.supplier._id),
          items: [
            { productId: String(original._id), quantity: 5 },
            { productId: String(incorporado._id), quantity: 2 }
          ],
          version: 2
        }
      });
      assert.equal(editado.version, 3);
      assert.equal(editado.orderNumber, pending.orderNumber);

      assert.equal((await productProjection(original._id)).pendingOrderGuardRevision, guardaOriginalAntes.pendingOrderGuardRevision + 1);
      assert.equal((await productProjection(incorporado._id)).pendingOrderGuardRevision, guardaIncorporadoAntes.pendingOrderGuardRevision + 1);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), historicoAntes);
      assert.deepEqual(await saleSnapshot(historicalSale._id), ventaAntes);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-08 T116 carrera A: desactivación ↔ confirmación, con snapshots y reintento', async () => {
      const target = seedData.products[0];
      const antesProducto = await productProjection(target._id);
      const antesVenta = await saleSnapshot(historicalSale._id);
      const antesHistorico = await orderSnapshot(historicalOrder.id, { includeItems: true });
      const draft = await createDraft(svc, seedData.supplier._id, [target._id]);
      const antesRace = await orderSnapshot(draft.id);

      const results = await runRace({
        productIds: [target._id],
        work: (injected) => [
          injected.productService.setStatus(String(target._id), { expectedVersion: 1, isActive: false }),
          injected.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN })
        ]
      });
      const [deactivation, confirmation] = results;
      const producto = await productProjection(target._id);
      const pedido = await PurchaseOrderModel.findById(draft.id).lean();

      if (deactivation.status === 'fulfilled') {
        assertConflict(confirmation);
        assert.equal(producto.isActive, false);
        assert.equal(pedido.status, 'draft');
        assert.equal(producto.pendingOrderGuardRevision, antesProducto.pendingOrderGuardRevision);
      } else {
        assertConflict(deactivation);
        assert.equal(producto.isActive, true);
        assert.equal(pedido.status, 'pending');
        assert.equal(producto.pendingOrderGuardRevision, antesProducto.pendingOrderGuardRevision + 1);
        assert.deepEqual(withoutGuard(producto), withoutGuard(antesProducto));
      }
      assert.ok(results.sessions >= 3, 'la carrera debe provocar reintento transaccional');
      assert.deepEqual(await saleSnapshot(historicalSale._id), antesVenta);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), antesHistorico);
      assert.deepEqual(await orderSnapshot(draft.id), antesRace);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('S-09 T116 carrera B: desactivación ↔ incorporación a pending, sin guardas parciales', async () => {
      const [original, incorporado] = [seedData.products[1], seedData.products[3]];
      const pending = await createDraft(svc, seedData.supplier._id, [original._id]);
      await svc.purchaseOrderService.confirm({ id: pending.id, userId: ADMIN });
      const antesIncorporado = await productProjection(incorporado._id);
      const antesOriginal = await productProjection(original._id);
      const antesVenta = await saleSnapshot(historicalSale._id);
      const antesHistorico = await orderSnapshot(historicalOrder.id, { includeItems: true });
      const antesPedido = await orderSnapshot(pending.id);

      const results = await runRace({
        productIds: [incorporado._id],
        work: (injected) => [
          injected.productService.setStatus(String(incorporado._id), { expectedVersion: 1, isActive: false }),
          injected.purchaseOrderService.update({
            id: pending.id,
            userId: ADMIN,
            dto: {
              supplierId: String(seedData.supplier._id),
              items: [
                { productId: String(original._id), quantity: 1 },
                { productId: String(incorporado._id), quantity: 3 }
              ],
              version: 2
            }
          })
        ]
      });
      const [deactivation, edit] = results;
      const productoIncorporado = await productProjection(incorporado._id);
      const pedido = await PurchaseOrderModel.findById(pending.id).lean();

      if (deactivation.status === 'fulfilled') {
        assertLoser(edit);
        assert.equal(productoIncorporado.isActive, false);
        assert.equal(pedido.items.length, 1);
        assert.equal(productoIncorporado.pendingOrderGuardRevision, antesIncorporado.pendingOrderGuardRevision);
      } else {
        assertConflict(deactivation);
        assert.equal(productoIncorporado.isActive, true);
        assert.equal(pedido.items.length, 2);
        assert.equal(productoIncorporado.pendingOrderGuardRevision, antesIncorporado.pendingOrderGuardRevision + 1);
        assert.deepEqual(withoutGuard(productoIncorporado), withoutGuard(antesIncorporado));
      }
      // El producto original siempre queda protegido por la edición sin guarda parcial.
      assert.equal(
        (await productProjection(original._id)).pendingOrderGuardRevision,
        antesOriginal.pendingOrderGuardRevision + (edit.status === 'fulfilled' ? 1 : 0)
      );
      assert.equal(pedido.orderNumber, (await PurchaseOrderModel.findById(pending.id).lean()).orderNumber);
      assert.deepEqual(await saleSnapshot(historicalSale._id), antesVenta);
      assert.deepEqual(await orderSnapshot(historicalOrder.id, { includeItems: true }), antesHistorico);
      assert.deepEqual(await orderSnapshot(pending.id), antesPedido);
      assert.deepEqual(await counts(), baseline.counts);
    });
  });
}
