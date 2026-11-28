import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';

import { createServices } from '../../src/services/index.js';
import { ensureCounter } from '../../src/services/counterService.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { BusinessSettingsModel, BUSINESS_SETTINGS_ID } from '../../src/models/businessSettings.model.js';
import {
  buildAuthApp,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  testMongoUri,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import {
  connectTransactionDb,
  resetTransactionData,
  transactionDbAvailable
} from '../helpers/productTransactionDb.js';

/**
 * B — T132: integración real entre el saldo inicial persistido por 04-productos
 * y los movimientos autorizados de 05-inventario. Base derivada exclusiva;
 * ninguna aserción depende de dobles. Las inyecciones están marcadas como
 * simulaciones controladas, no como WriteConflict natural.
 */
const DB_NAME = 'minimarket_test_04_05_integration';
const ENABLED = process.env.PRODUCT_INVENTORY_INTEGRATION_TESTS === '1';
const AVAILABLE = ENABLED && transactionDbAvailable(DB_NAME);
const JWT_SECRET = 'test-secret-for-04-05-integration-32-caracteres';
const ADMIN = '507f1f77bcf86cd799439011';
const SELLER = '507f1f77bcf86cd799439012';

const OTHER_DBS = [
  'minimarket',
  'minimarket_test_04_products', 'minimarket_test_04_transactions', 'minimarket_test_04_races',
  'minimarket_test_04_po_snapshots',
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
const TECHNICAL_FIELDS = [
  'version', 'stockRevision', 'priceRevision', 'pendingOrderGuardRevision'
];
// `stock` y `stockRevision` cambian legítimamente con un movimiento de 05.
const INVARIANT_COMMERCIAL_FIELDS = COMMERCIAL_FIELDS.filter((field) => field !== 'stock');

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

function services() {
  return createServices({ connection: mongoose.connection, jwtSecret: JWT_SECRET });
}

function assertIsolatedName() {
  const uri = testMongoUri(DB_NAME);
  assert.ok(uri, 'debe existir MONGODB_URI de prueba');
  const url = new URL(uri);
  assert.ok(DB_NAME.length <= 38, 'el nombre de base debe respetar el límite del proveedor');
  assert.equal(url.pathname, `/${DB_NAME}`, 'la suite solo usa su base derivada');
  assert.equal(mongoose.connection.name, DB_NAME, 'conexión inesperada');
  assert.notEqual(DB_NAME, 'minimarket', 'nunca base de desarrollo/producción');
  for (const otra of OTHER_DBS) {
    assert.notEqual(DB_NAME, otra, `colisión con base de otra suite: ${otra}`);
  }
}

async function assertReplicaPrimary() {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName, 'las transacciones requieren replica set');
  assert.equal(hello.isWritablePrimary, true, 'la suite debe escribir en el primario');
}

async function productState(id) {
  const doc = await ProductModel.findById(id).lean();
  assert.ok(doc, `producto ${id} debe existir`);
  const result = {};
  for (const field of COMMERCIAL_FIELDS) result[field] = doc[field];
  for (const field of TECHNICAL_FIELDS) result[field] = doc[field];
  result.createdAt = doc.createdAt;
  result.updatedAt = doc.updatedAt;
  return normalize(result);
}

function assertCommercialUnchanged(before, after) {
  for (const field of INVARIANT_COMMERCIAL_FIELDS) {
    assert.deepEqual(after[field], before[field], `el campo comercial ${field} no debe cambiar`);
  }
}

async function movements(productId) {
  const docs = await StockMovementModel.find({ productId }).sort({ timestamp: 1, _id: 1 }).lean();
  return docs.map(normalize);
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

async function orderSnapshot(id) {
  const doc = await PurchaseOrderModel.findById(id).lean();
  assert.ok(doc, 'el pedido histórico debe existir');
  return normalize({
    orderNumber: doc.orderNumber,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt,
    supplierId: doc.supplierId,
    items: (doc.items ?? []).map((item) => ({
      productId: item.productId, ordered: item.ordered, received: item.received
    })),
    receipts: doc.receipts ?? [],
    confirmedBy: doc.confirmedBy,
    confirmedAt: doc.confirmedAt,
    closedBy: doc.closedBy,
    closedAt: doc.closedAt,
    closureReason: doc.closureReason,
    closureOutcome: doc.closureOutcome
  });
}

async function counts() {
  return {
    movements: await StockMovementModel.countDocuments({}),
    idempotency: await IdempotencyRecordModel.countDocuments({}),
    sales: await SaleModel.countDocuments({}),
    orders: await PurchaseOrderModel.countDocuments({})
  };
}

/** Proyección persistida del proveedor: sin secretos y con timestamps normalizados. */
async function supplierState(id) {
  const doc = await SupplierModel.findById(id).lean();
  assert.ok(doc, `proveedor ${id} debe existir`);
  return normalize({
    businessName: doc.businessName,
    cuit: doc.cuit,
    phone: doc.phone,
    email: doc.email,
    address: doc.address,
    notes: doc.notes,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  });
}

function sortedIds(values) {
  return values.map(String).sort();
}

/** Cliente HTTP con los mismos servicios reales que la suite, sin dobles. */
async function httpAuth(services, role = 'seller') {
  const email = `d2-${role}@integration.test`;
  await createTestUser({ email, role });
  const app = buildAuthApp({ services, jwtSecret: JWT_SECRET });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(login.status, 200);

  const cookies = cookiesFrom(login);
  return {
    app,
    headers: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': cookies['XSRF-TOKEN']
    }
  };
}

async function assertHistoricalIntegrity(baseline, productId, movementCount) {
  assert.deepEqual(await saleSnapshot(baseline.saleId), baseline.sale);
  assert.deepEqual(await orderSnapshot(baseline.orderId), baseline.order);
  assert.equal((await movements(productId)).length, movementCount);
  assert.deepEqual(await counts(), baseline.counts);
}

async function seed() {
  const category = await CategoryModel.create({ name: 'Categoría integración 04↔05', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor integración 04↔05', isActive: true });
  await BusinessSettingsModel.create({
    _id: BUSINESS_SETTINGS_ID,
    name: 'MiniMarket Integración',
    address: 'Av. Integración 123',
    phone: '555-0100',
    footer: 'Histórico conservado'
  });
  await ensureCounter(CounterModel);
  return { category, supplier };
}

/** Alta real de 04 mediante productService, con guarda Category → Product. */
function createProduct(svc, seedData, overrides = {}) {
  return svc.productService.create({
    name: overrides.name ?? 'Producto integración',
    description: overrides.description ?? 'Descripción histórica de integración',
    barcode: overrides.barcode,
    stock: overrides.stock,
    minStock: overrides.minStock ?? 1,
    categoryId: String(seedData.category._id),
    suppliers: [String(seedData.supplier._id)],
    primarySupplier: String(seedData.supplier._id),
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: overrides.salePriceCents ?? 1000,
    isActive: true
  });
}

/** Venta real de 06: congela snapshots que ningún movimiento de 05 debe reescribir. */
async function seedHistoricalSale(svc, productId) {
  const dto = {
    items: [{ productId: String(productId), quantity: 2 }],
    discount: { type: 'fixed', value: 0 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false
  };
  const preview = await svc.salePreviewService.preview({ ...dto, userId: SELLER });
  const confirmed = await svc.saleConfirmationService.confirm({
    dto: { ...dto, revisionToken: preview.revisionToken },
    idempotencyKey: 'b-venta-historica-01',
    userId: SELLER
  });
  assert.equal(confirmed.status, 201);
  return SaleModel.findById(confirmed.body.id);
}

/** Pedido real de 08, cerrado, con recepción y snapshots históricos. */
async function seedHistoricalOrder(svc, seedData, productId) {
  const draft = await svc.purchaseOrderService.create({
    dto: {
      supplierId: String(seedData.supplier._id),
      items: [{ productId: String(productId), quantity: 4 }]
    },
    userId: ADMIN
  });
  const pending = await svc.purchaseOrderService.confirm({ id: draft.id, userId: ADMIN });
  assert.equal(pending.status, 'pending');
  const received = await svc.purchaseOrderService.receive({
    id: pending.id,
    dto: { items: [{ productId: String(productId), quantity: 3 }] },
    idempotencyKey: 'b-recepcion-historica-01',
    userId: ADMIN
  });
  assert.equal(received.items[0].received, 3);
  const closed = await svc.purchaseOrderService.close({
    id: pending.id,
    dto: { reason: 'Cierre histórico de integración' },
    userId: ADMIN
  });
  assert.equal(closed.status, 'received');
  return PurchaseOrderModel.findById(pending.id);
}

if (!AVAILABLE) {
  test('integración 04↔05 omitida: requiere PRODUCT_INVENTORY_INTEGRATION_TESTS=1 y MONGODB_URI', { skip: true }, () => {});
} else {
  describe('04↔05 B: saldo inicial, movimientos autorizados e historical preservation', () => {
    let connected = false;
    let seedData;
    let svc;
    let historicalSale;
    let historicalOrder;
    let baseline;

    before(async () => {
      connected = await connectTransactionDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
      await Promise.all([
        StockMovementModel.init(), IdempotencyRecordModel.init(), SaleModel.init(),
        PurchaseOrderModel.init(), CounterModel.init(), BusinessSettingsModel.init()
      ]);
      assertIsolatedName();
      await assertReplicaPrimary();
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetTransactionData();
      await Promise.all([
        StockMovementModel.deleteMany({}), IdempotencyRecordModel.deleteMany({}),
        SaleModel.deleteMany({}), PurchaseOrderModel.deleteMany({}),
        CounterModel.deleteMany({}), BusinessSettingsModel.deleteMany({})
      ]);
      seedData = await seed();
      svc = services();
      const historical = await createProduct(svc, seedData, {
        barcode: 'B-HIST-01', name: 'Producto histórico', stock: 8, salePriceCents: 1250
      });
      historicalSale = await seedHistoricalSale(svc, historical.id);
      historicalOrder = await seedHistoricalOrder(svc, seedData, historical.id);
      assertIsolatedName();
      baseline = {
        saleId: String(historicalSale._id),
        orderId: String(historicalOrder._id),
        sale: await saleSnapshot(historicalSale._id),
        order: await orderSnapshot(historicalOrder._id),
        counts: await counts()
      };
    });

    test('B-01: saldo inicial de 04 sin movimiento; entrada autorizada parte de ese saldo', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B01-INTEG', name: 'Leche de apertura', stock: 7, salePriceCents: 1250
      });
      const id = created.id;
      const before = await productState(id);

      assert.equal(before.createdAt, new Date(created.createdAt).toISOString());
      assert.equal(before.updatedAt, new Date(created.updatedAt).toISOString());
      assert.equal(before.stock, 7);
      assert.equal(before.stockRevision, 0);
      assert.equal(before.version, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: id }), 0);
      assert.equal((await svc.inventoryService.getStock({ productId: id })).stock, 7);

      const result = await svc.inventoryService.registerEntry({
        productId: id, quantity: 5, userId: ADMIN, idempotencyKey: 'b01-entrada-01'
      });
      assert.equal(result.status, 201);
      assert.equal(result.body.previousStock, 7);
      assert.equal(result.body.newStock, 12);
      assert.equal((await svc.inventoryService.getStock({ productId: id })).stock, 12);

      const after = await productState(id);
      assert.equal(after.stock, 12);
      assert.equal(after.stockRevision, 1);
      assert.equal(after.version, before.version);
      assert.equal(after.updatedAt, before.updatedAt);
      assertCommercialUnchanged(before, after);

      const list = await movements(id);
      assert.equal(list.length, 1);
      const [movement] = list;
      assert.equal(movement.type, 'entry');
      assert.equal(movement.quantityChange, 5);
      assert.equal(movement.previousStock, 7);
      assert.equal(movement.newStock, 12);
      assert.equal(movement.originRef, 'inventory.entries');
      assert.equal(movement.userId, ADMIN);
      assert.ok(movement.timestamp);

      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
    });

    test('C1-T6: cambio de barcode y baja lógica conservan snapshots, referencias y búsqueda histórica', async () => {
      const productId = baseline.sale.items[0].productId;
      const before = await productState(productId);
      const other = await createProduct(svc, seedData, {
        barcode: 'B-T6-COLISION', name: 'Producto ajeno al histórico', stock: 3, salePriceCents: 500
      });
      const productCount = await ProductModel.countDocuments({});
      assert.equal(before.barcode, 'B-HIST-01');
      assert.equal(before.barcodeNormalized, 'B-HIST-01');
      assert.equal(before.version, 1);
      assert.equal(baseline.sale.items[0].barcode, 'B-HIST-01');
      assert.equal(baseline.order.items[0].productId, productId);
      assert.equal(baseline.order.items[0].ordered, 4);
      assert.equal(baseline.order.items[0].received, 3);

      const changed = await svc.productService.update(productId, {
        expectedVersion: before.version,
        barcode: ' b-hist-02 '
      });
      assert.equal(changed.barcode, 'B-HIST-02');
      assert.equal(changed.version, before.version + 1);
      const after = await productState(productId);
      assert.equal(after.barcode, 'B-HIST-02');
      assert.equal(after.barcodeNormalized, 'B-HIST-02');
      assert.equal(await ProductModel.countDocuments({}), productCount);

      const found = await svc.productService.getByBarcode('b-hist-02');
      assert.equal(String(found.id), productId);
      const oldCode = await svc.productService.getByBarcode('B-HIST-01').catch((error) => error);
      assert.equal(oldCode.status, 404);
      assert.equal(oldCode.code, 'NOT_FOUND');

      const stale = await svc.productService.update(productId, {
        expectedVersion: before.version, barcode: 'B-HIST-03'
      }).catch((error) => error);
      assert.equal(stale.status, 409);
      const duplicate = await svc.productService.update(productId, {
        expectedVersion: changed.version, barcode: other.barcode
      }).catch((error) => error);
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.details.some((detail) => detail.field === 'barcode'), true);
      assert.deepEqual(await productState(productId), after);

      const deactivated = await svc.productService.setStatus(productId, {
        expectedVersion: changed.version, isActive: false
      });
      assert.equal(deactivated.isActive, false);
      assert.equal(deactivated.version, changed.version + 1);
      assert.equal(await ProductModel.countDocuments({}), productCount);
      const document = await ProductModel.findById(productId).lean();
      assert.ok(document, 'la baja lógica no debe borrar el documento');
      assert.equal(document.isActive, false);
      assert.equal(document.barcode, 'B-HIST-02');

      assert.equal((await saleSnapshot(historicalSale._id)).items[0].barcode, 'B-HIST-01');
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('B-02: ajuste negativo autorizado desde saldo persistido, sin duplicación ni escrituras parciales', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B02-INTEG', name: 'Producto saldo negativo', stock: 2, salePriceCents: 900
      });
      const id = created.id;
      const before = await productState(id);
      const payload = {
        productId: id,
        quantityChange: -5,
        reason: 'Merma autorizada con saldo negativo',
        userId: ADMIN,
        idempotencyKey: 'b02-ajuste-neg-01'
      };

      const result = await svc.inventoryService.registerAdjustment(payload);
      assert.equal(result.status, 201);
      assert.equal(result.body.previousStock, 2);
      assert.equal(result.body.newStock, -3);
      assert.equal((await svc.inventoryService.getStock({ productId: id })).stock, -3);

      const after = await productState(id);
      assert.equal(after.stock, -3);
      assert.equal(after.stockRevision, before.stockRevision + 1);
      assert.equal(after.version, before.version);
      assert.equal(after.updatedAt, before.updatedAt);
      assertCommercialUnchanged(before, after);

      const [movement] = await movements(id);
      assert.equal(movement.type, 'adjustment');
      assert.equal(movement.quantityChange, -5);
      assert.equal(movement.previousStock, 2);
      assert.equal(movement.newStock, -3);
      assert.equal(movement.reason, payload.reason);
      assert.equal(movement.originRef, 'inventory.adjustments');

      const replay = await svc.inventoryService.registerAdjustment(payload);
      assert.equal(replay.replayed, true);
      assert.equal(replay.body.newStock, -3);
      assert.equal((await productState(id)).stockRevision, before.stockRevision + 1);
      assert.equal((await movements(id)).length, 1);
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
    });

    test('B-02b: venta con acceptsNegativeStock firmado produce saldo negativo sin desactivar validaciones', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B02B-INTEG', name: 'Venta con aceptación negativa', stock: 2, salePriceCents: 1000
      });
      const id = created.id;
      const dto = {
        items: [{ productId: id, quantity: 5 }],
        discount: { type: 'fixed', value: 0 },
        paymentMethod: 'cash',
        acceptsNegativeStock: true
      };
      const preview = await svc.salePreviewService.preview({ ...dto, userId: SELLER });
      const confirmed = await svc.saleConfirmationService.confirm({
        dto: { ...dto, revisionToken: preview.revisionToken },
        idempotencyKey: 'b02b-venta-neg-01',
        userId: SELLER
      });
      assert.equal(confirmed.status, 201);

      const after = await productState(id);
      assert.equal(after.stock, -3);
      assert.equal(after.stockRevision, 1);
      assert.equal((await svc.inventoryService.getStock({ productId: id })).stock, -3);
      const [movement] = await movements(id);
      assert.equal(movement.type, 'sale');
      assert.equal(movement.quantityChange, -5);
      assert.equal(movement.previousStock, 2);
      assert.equal(movement.newStock, -3);
      assert.match(movement.originRef, /^sales\.confirm:/);

      const sale = await SaleModel.findById(confirmed.body.id).lean();
      assert.ok(sale);
      assert.equal(sale.items[0].quantity, 5);
      assert.equal(sale.totalCents, 5000);
    });

    test('B-03: movimiento preserva campos comerciales, timestamps y snapshots históricos', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B03-INTEG',
        name: 'Café integral histórico',
        description: 'Descripción que no debe cambiar',
        stock: 9,
        minStock: 4,
        salePriceCents: 775
      });
      const id = created.id;
      const before = await productState(id);

      const result = await svc.inventoryService.registerEntry({
        productId: id, quantity: 3, userId: ADMIN, idempotencyKey: 'b03-entrada-01'
      });
      assert.equal(result.status, 201);

      const after = await productState(id);
      assertCommercialUnchanged(before, after);
      assert.equal(after.stock, before.stock + 3);
      assert.equal(after.stockRevision, before.stockRevision + 1);
      assert.equal(after.version, before.version);
      assert.equal(after.priceRevision, before.priceRevision);
      assert.equal(after.pendingOrderGuardRevision, before.pendingOrderGuardRevision);
      assert.equal(after.createdAt, before.createdAt);
      assert.equal(after.updatedAt, before.updatedAt);

      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
      assert.deepEqual(await counts(), {
        ...baseline.counts,
        movements: baseline.counts.movements + 1,
        idempotency: baseline.counts.idempotency + 1
      });
    });

    test('B-04: fallo controlado al crear el movimiento revierte stock, revisión e idempotencia', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B04-INTEG', name: 'Producto rollback', stock: 4, salePriceCents: 640
      });
      const id = created.id;
      const before = await productState(id);
      const originalCreate = StockMovementModel.create;
      StockMovementModel.create = async () => {
        throw new Error('fallo inyectado al crear movimiento');
      };
      let outcome;
      try {
        outcome = await svc.inventoryService.registerEntry({
          productId: id, quantity: 2, userId: ADMIN, idempotencyKey: 'b04-fallo-01'
        }).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        );
      } finally {
        StockMovementModel.create = originalCreate;
      }

      assert.equal(outcome.status, 'rejected');
      assert.match(outcome.reason.message, /fallo inyectado al crear movimiento/);
      assert.deepEqual(await productState(id), before);
      assert.equal(await StockMovementModel.countDocuments({ productId: id }), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({ key: 'b04-fallo-01' }), 0);
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
      assert.deepEqual(await counts(), baseline.counts);
    });

    test('B-04b: WriteConflict inyectado (simulación controlada) reintenta sin duplicar', async () => {
      const created = await createProduct(svc, seedData, {
        barcode: 'B04B-INTEG', name: 'Producto reintento', stock: 10, salePriceCents: 500
      });
      const id = created.id;
      const originalUpdate = ProductModel.findOneAndUpdate;
      let injected = 0;
      ProductModel.findOneAndUpdate = function conflictUpdate(...args) {
        injected += 1;
        if (injected === 1) {
          const error = new Error('WriteConflict simulated');
          error.code = 112;
          error.codeName = 'WriteConflict';
          error.errorLabels = ['TransientTransactionError'];
          throw error;
        }
        return originalUpdate.apply(this, args);
      };
      let result;
      try {
        result = await svc.inventoryService.registerEntry({
          productId: id, quantity: 5, userId: ADMIN, idempotencyKey: 'b04b-conflicto-01'
        });
      } finally {
        ProductModel.findOneAndUpdate = originalUpdate;
      }

      assert.equal(result.status, 201);
      assert.equal(result.body.previousStock, 10);
      assert.equal(result.body.newStock, 15);
      assert.equal((await productState(id)).stock, 15);
      assert.equal((await productState(id)).stockRevision, 1);
      assert.equal((await movements(id)).length, 1);
      assert.ok(injected >= 2, 'el callback debe reejecutarse desde el saldo confirmado');
      assert.deepEqual(await saleSnapshot(historicalSale._id), baseline.sale);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), baseline.order);
    });

    test('D2-66: agregar proveedor activo conserva principal inactivo sin reemplazo automático', async () => {
      const productId = baseline.sale.items[0].productId;
      const originalSupplierId = String(seedData.supplier._id);
      const beforeSupplier = await supplierState(originalSupplierId);
      const beforeProduct = await productState(productId);
      assert.equal(beforeProduct.primarySupplier, originalSupplierId);
      assert.deepEqual(beforeProduct.suppliers, [originalSupplierId]);

      const deactivated = await svc.supplierService.setStatus(originalSupplierId, false);
      assert.equal(deactivated.isActive, false);
      const inactiveSupplier = await supplierState(originalSupplierId);
      assert.equal(inactiveSupplier.isActive, false);
      assert.equal(inactiveSupplier.createdAt, beforeSupplier.createdAt);
      assert.notEqual(inactiveSupplier.updatedAt, beforeSupplier.updatedAt);
      assert.deepEqual(
        await productState(productId),
        beforeProduct,
        'la baja lógica del proveedor no modifica el producto'
      );

      const added = await SupplierModel.create({
        businessName: 'Proveedor activo D2-66', isActive: true
      });
      const addedId = String(added._id);
      assert.equal((await supplierState(addedId)).isActive, true);

      const beforePatch = await productState(productId);
      const movementCount = (await movements(productId)).length;
      const { app, headers } = await httpAuth(svc);

      const stale = await request(app)
        .patch(`/api/products/${productId}`)
        .set(headers)
        .send({
          expectedVersion: beforePatch.version + 1,
          suppliers: [originalSupplierId, addedId]
        });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error.code, 'CONFLICT');
      assert.deepEqual(await productState(productId), beforePatch);

      const response = await request(app)
        .patch(`/api/products/${productId}`)
        .set(headers)
        .send({ expectedVersion: beforePatch.version, suppliers: [originalSupplierId, addedId] });
      assert.equal(response.status, 200);
      assert.deepEqual(sortedIds(response.body.suppliers), sortedIds([originalSupplierId, addedId]));
      assert.equal(String(response.body.primarySupplier), originalSupplierId);

      const afterPatch = await productState(productId);
      assert.deepEqual(sortedIds(afterPatch.suppliers), sortedIds([originalSupplierId, addedId]));
      assert.equal(afterPatch.primarySupplier, originalSupplierId);
      assert.equal(afterPatch.version, beforePatch.version + 1);
      assert.equal(afterPatch.priceRevision, beforePatch.priceRevision);
      assert.equal(afterPatch.name, beforePatch.name);
      assert.equal(afterPatch.barcode, beforePatch.barcode);
      assert.equal(afterPatch.categoryId, beforePatch.categoryId);
      assert.equal(afterPatch.salePriceCents, beforePatch.salePriceCents);
      assert.equal(afterPatch.stock, beforePatch.stock);
      assert.notEqual(afterPatch.updatedAt, beforePatch.updatedAt);
      assert.equal((await SupplierModel.findById(originalSupplierId).lean()).isActive, false);

      const noOp = await request(app)
        .patch(`/api/products/${productId}`)
        .set(headers)
        .send({ expectedVersion: afterPatch.version, suppliers: [originalSupplierId, addedId] });
      assert.equal(noOp.status, 200);
      assert.deepEqual(await productState(productId), afterPatch);

      await assertHistoricalIntegrity(baseline, productId, movementCount);
    });

    test('D2-68: desactivar proveedor sin cascada, borrado ni reasignación de principal', async () => {
      const supplierId = String(seedData.supplier._id);
      const otherSupplier = await SupplierModel.create({
        businessName: 'Proveedor activo secundario D2-68', isActive: true
      });
      const secondaryProduct = await svc.productService.create({
        name: 'Producto secundario D2-68',
        description: 'Proveedor desactivado como secundario',
        barcode: 'D2-68-SEC',
        stock: 3,
        minStock: 1,
        categoryId: String(seedData.category._id),
        suppliers: [String(otherSupplier._id), supplierId],
        primarySupplier: String(otherSupplier._id),
        pricingMode: 'MANUAL',
        costPriceCents: null,
        profitPercentage: null,
        salePriceCents: 700,
        isActive: true
      });

      const primaryId = baseline.sale.items[0].productId;
      const secondaryId = secondaryProduct.id;
      const beforeSupplier = await supplierState(supplierId);
      const beforePrimary = await productState(primaryId);
      const beforeSecondary = await productState(secondaryId);
      const primaryMovements = await movements(primaryId);
      const secondaryMovements = await movements(secondaryId);
      const { app, headers } = await httpAuth(svc);

      const response = await request(app)
        .patch(`/api/suppliers/${supplierId}/status`)
        .set(headers)
        .send({ isActive: false });
      assert.equal(response.status, 200);
      assert.equal(response.body.isActive, false);
      assert.equal(response.body.id, supplierId);

      const afterSupplier = await supplierState(supplierId);
      assert.equal(afterSupplier.isActive, false);
      assert.equal(afterSupplier.createdAt, beforeSupplier.createdAt);
      assert.notEqual(afterSupplier.updatedAt, beforeSupplier.updatedAt);
      for (const field of ['businessName', 'cuit', 'phone', 'email', 'address', 'notes']) {
        assert.equal(afterSupplier[field], beforeSupplier[field], `${field} del proveedor cambió`);
      }
      assert.ok(await SupplierModel.findById(supplierId), 'la baja no debe ser física');

      assert.deepEqual(await productState(primaryId), beforePrimary);
      assert.deepEqual(await productState(secondaryId), beforeSecondary);
      assert.equal((await productState(primaryId)).primarySupplier, supplierId);
      assert.deepEqual((await productState(primaryId)).suppliers, [supplierId]);
      assert.deepEqual(
        sortedIds((await productState(secondaryId)).suppliers),
        sortedIds([String(otherSupplier._id), supplierId])
      );
      assert.deepEqual(await movements(primaryId), primaryMovements);
      assert.deepEqual(await movements(secondaryId), secondaryMovements);

      const listed = await svc.productService.list({ supplierId, page: 1, limit: 20 });
      assert.ok(listed.items.some((item) => item.id === primaryId));
      assert.ok(listed.items.some((item) => item.id === secondaryId));

      await assertHistoricalIntegrity(baseline, primaryId, primaryMovements.length);
    });

    test('D2-42: recalcular precio no altera la venta confirmada', async () => {
      const productId = baseline.sale.items[0].productId;
      const before = await productState(productId);
      const saleBefore = await saleSnapshot(historicalSale._id);
      const movementCount = (await movements(productId)).length;
      assert.equal(saleBefore.items[0].unitPriceCents, 1250);
      assert.equal(saleBefore.items[0].quantity, 2);
      assert.equal(saleBefore.items[0].subtotalCents, 2500);
      assert.equal(saleBefore.totalCents, 2500);
      assert.equal(String(saleBefore.items[0].productId), productId);

      const stale = await svc.productService.update(productId, {
        expectedVersion: before.version + 1, salePriceCents: 1800
      }).catch((error) => error);
      assert.equal(stale.status, 409);
      assert.deepEqual(await productState(productId), before);

      const changed = await svc.productService.update(productId, {
        expectedVersion: before.version, salePriceCents: 1800
      });
      assert.equal(changed.salePriceCents, 1800);
      const after = await productState(productId);
      assert.equal(after.salePriceCents, 1800);
      assert.equal(after.version, before.version + 1);
      assert.equal(after.priceRevision, before.priceRevision + 1);
      assert.equal(after.stock, before.stock);
      assert.equal(after.stockRevision, before.stockRevision);
      assert.notEqual(after.updatedAt, before.updatedAt);

      assert.deepEqual(await saleSnapshot(historicalSale._id), saleBefore);
      await assertHistoricalIntegrity(baseline, productId, movementCount);
    });

    test('D2-44: cambiar relaciones no reescribe snapshots de venta ni de pedido', async () => {
      const productId = baseline.sale.items[0].productId;
      const before = await productState(productId);
      const saleBefore = await saleSnapshot(historicalSale._id);
      const orderBefore = await orderSnapshot(historicalOrder._id);
      const orderFullBefore = await orderSnapshot(historicalOrder._id, { includeItems: true });
      const originalSupplierId = String(seedData.supplier._id);
      const movementCount = (await movements(productId)).length;
      assert.equal(String(saleBefore.items[0].productId), productId);
      assert.equal(orderFullBefore.supplierId, originalSupplierId);
      assert.ok(orderFullBefore.items.some((item) => item.productId === productId));

      const newCategory = await CategoryModel.create({ name: 'Categoría D2-44', isActive: true });
      const newSupplier = await SupplierModel.create({
        businessName: 'Proveedor activo D2-44', isActive: true
      });
      const inactiveCategory = await CategoryModel.create({
        name: 'Categoría inactiva D2-44', isActive: false
      });
      const inactiveSupplier = await SupplierModel.create({
        businessName: 'Proveedor inactivo D2-44', isActive: false
      });
      const oldGuardBefore = (await CategoryModel.findById(seedData.category._id).lean()).guardRevision;

      const rejectedCategory = await svc.productService.update(productId, {
        expectedVersion: before.version, categoryId: String(inactiveCategory._id)
      }).catch((error) => error);
      assert.equal(rejectedCategory.status, 409);
      assert.ok(rejectedCategory.details.some((detail) => detail.field === 'categoryId'));

      const rejectedSupplier = await svc.productService.update(productId, {
        expectedVersion: before.version,
        suppliers: [originalSupplierId, String(inactiveSupplier._id)]
      }).catch((error) => error);
      assert.equal(rejectedSupplier.status, 409);
      assert.ok(rejectedSupplier.details.some((detail) => detail.field === 'suppliers'));
      assert.deepEqual(await productState(productId), before);

      const changed = await svc.productService.update(productId, {
        expectedVersion: before.version,
        categoryId: String(newCategory._id),
        suppliers: [String(newSupplier._id)],
        primarySupplier: String(newSupplier._id)
      });
      assert.equal(String(changed.categoryId), String(newCategory._id));
      assert.deepEqual(sortedIds(changed.suppliers), [String(newSupplier._id)]);

      const after = await productState(productId);
      assert.equal(after.categoryId, String(newCategory._id));
      assert.deepEqual(after.suppliers, [String(newSupplier._id)]);
      assert.equal(after.primarySupplier, String(newSupplier._id));
      assert.equal(after.version, before.version + 1);
      assert.equal(after.priceRevision, before.priceRevision);
      assert.equal(after.salePriceCents, before.salePriceCents);
      assert.equal(after.stock, before.stock);
      assert.notEqual(after.updatedAt, before.updatedAt);
      assert.equal((await CategoryModel.findById(newCategory._id).lean()).guardRevision, 1);
      assert.equal(
        (await CategoryModel.findById(seedData.category._id).lean()).guardRevision,
        oldGuardBefore
      );

      assert.deepEqual(await saleSnapshot(historicalSale._id), saleBefore);
      assert.deepEqual(await orderSnapshot(historicalOrder._id), orderBefore);
      assert.deepEqual(
        await orderSnapshot(historicalOrder._id, { includeItems: true }),
        orderFullBefore
      );
      await assertHistoricalIntegrity(baseline, productId, movementCount);
    });

    test('D2-45: nombre y campos de precio no reescriben snapshots históricos', async () => {
      const productId = baseline.sale.items[0].productId;
      const before = await productState(productId);
      const saleBefore = await saleSnapshot(historicalSale._id);
      const orderBefore = await orderSnapshot(historicalOrder._id);
      const movementCount = (await movements(productId)).length;

      const stale = await svc.productService.update(productId, {
        expectedVersion: before.version + 1,
        name: 'Producto no persistido',
        salePriceCents: 1800
      }).catch((error) => error);
      assert.equal(stale.status, 409);
      assert.deepEqual(await productState(productId), before);

      const renamed = await svc.productService.update(productId, {
        expectedVersion: before.version,
        name: ' Producto histórico renombrado ',
        salePriceCents: 1800
      });
      assert.equal(renamed.name, 'Producto histórico renombrado');
      assert.equal(renamed.salePriceCents, 1800);
      const afterManual = await productState(productId);
      assert.equal(afterManual.name, 'Producto histórico renombrado');
      assert.equal(afterManual.version, before.version + 1);
      assert.equal(afterManual.priceRevision, before.priceRevision + 1);
      assert.equal(afterManual.stock, before.stock);
      assert.deepEqual(await saleSnapshot(historicalSale._id), saleBefore);

      const calculated = await svc.productService.update(productId, {
        expectedVersion: afterManual.version,
        pricingMode: 'CALCULATED',
        costPriceCents: 1000,
        profitPercentage: 20
      });
      assert.equal(calculated.pricingMode, 'CALCULATED');
      assert.equal(calculated.costPriceCents, 1000);
      assert.equal(calculated.profitPercentage, 20);
      assert.equal(calculated.salePriceCents, 1200);

      const after = await productState(productId);
      assert.equal(after.version, before.version + 2);
      assert.equal(after.priceRevision, before.priceRevision + 2);
      assert.equal(after.name, 'Producto histórico renombrado');
      assert.equal(after.barcode, before.barcode);
      assert.equal(after.stock, before.stock);

      const saleAfter = await saleSnapshot(historicalSale._id);
      assert.deepEqual(saleAfter, saleBefore);
      assert.deepEqual(saleAfter, baseline.sale);
      assert.equal(saleAfter.items[0].name, 'Producto histórico');
      assert.equal(saleAfter.items[0].barcode, 'B-HIST-01');
      assert.equal(saleAfter.items[0].unitPriceCents, 1250);
      assert.equal(saleAfter.items[0].subtotalCents, 2500);
      assert.equal(String(saleAfter.items[0].productId), productId);
      for (const field of ['costPriceCents', 'profitPercentage', 'pricingMode']) {
        assert.equal(
          Object.prototype.hasOwnProperty.call(saleAfter.items[0], field),
          false,
          `el snapshot no debe incorporar ${field}`
        );
      }
      assert.deepEqual(await orderSnapshot(historicalOrder._id), orderBefore);
      await assertHistoricalIntegrity(baseline, productId, movementCount);
    });
  });
}
