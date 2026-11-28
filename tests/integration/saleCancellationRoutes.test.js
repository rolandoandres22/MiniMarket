import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';

import {
  buildAuthApp,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  TEST_JWT_SECRET,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import {
  salePreviewDbAvailable,
  connectSalePreviewDb,
  resetSalePreviewData
} from '../helpers/salePreviewTestDb.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { BusinessSettingsModel, BUSINESS_SETTINGS_ID } from '../../src/models/businessSettings.model.js';

const DB_NAME = 'minimarket_test_06_sales_cancel';
const AVAILABLE = salePreviewDbAvailable(DB_NAME);
const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
let seedIndex = 0;

async function login(role) {
  seedIndex += 1;
  const email = `${role}.cancel.${seedIndex}@test.local`;
  await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const cookies = cookiesFrom(response);
  return {
    cookies,
    userId: jwt.decode(cookies.minimarket_session).sub,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': cookies['XSRF-TOKEN']
    },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

async function seedProducts() {
  const category = await CategoryModel.create({ name: 'Categoría cancelación', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor cancelación', isActive: true });
  const common = {
    description: '',
    categoryId: category._id,
    suppliers: [supplier._id],
    primarySupplier: supplier._id,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null
  };
  await ProductModel.create([
    {
      ...common,
      _id: A,
      name: 'Leche entera',
      barcode: 'LECHE-001',
      salePriceCents: 1200,
      stock: 8,
      minStock: 0,
      isActive: true,
      priceRevision: 1,
      stockRevision: 2
    },
    {
      ...common,
      _id: B,
      name: 'Pan fresco',
      barcode: 'PAN-001',
      salePriceCents: 500,
      stock: 2,
      minStock: 0,
      isActive: true,
      priceRevision: 3,
      stockRevision: 4
    }
  ]);
  await BusinessSettingsModel.create({
    _id: BUSINESS_SETTINGS_ID,
    name: 'MiniMarket Central',
    address: 'Av. Siempre Viva 123',
    phone: '555-1234',
    footer: 'Gracias por su compra'
  });
  await CounterModel.updateOne({ key: 'saleNumber' }, { $setOnInsert: { sequence: 0 } }, { upsert: true });
}

function saleDto() {
  return {
    items: [
      { productId: A, quantity: 3 },
      { productId: B, quantity: 2 }
    ],
    discount: { type: 'fixed', value: 100 },
    paymentMethod: 'cash'
  };
}

async function confirmSale(app, seller, key = `cancel-seed-${seedIndex}`) {
  const dto = saleDto();
  const preview = await request(app).post('/api/sales/preview').set(seller.auth).send(dto);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const response = await request(app)
    .post('/api/sales')
    .set(seller.auth)
    .set('Idempotency-Key', key)
    .send({ ...dto, revisionToken: preview.body.revisionToken });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

function cancelRequest(app, session, saleId, body = { reason: 'Producto defectuoso' }) {
  return request(app).patch(`/api/sales/${saleId}/cancel`).set(session.auth).send(body);
}

async function stockOf(productId) {
  const product = await ProductModel.findById(productId).lean();
  return { stock: product.stock, stockRevision: product.stockRevision };
}

function assertError(response, code, field) {
  assert.ok(response.body.error, 'debe existir el sobre de ADR-008');
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
  if (field) {
    assert.equal(response.body.error.details.some((detail) => detail.field === field), true);
  }
}

if (!AVAILABLE) {
  test('integración HTTP de cancelación omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('06-ventas I5: cancelación HTTP sobre base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectSalePreviewDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetSalePreviewData();
      seedIndex = 0;
      await seedProducts();
    });

    test('I5.1/I5.2/R10-S01: cancelación repone deltas, crea movimientos y persiste auditoría', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);
      const beforeA = await stockOf(A);
      const beforeB = await stockOf(B);
      const confirmMovements = await StockMovementModel.find({ type: 'sale' })
        .sort({ productId: 1 })
        .lean();

      const response = await cancelRequest(app, seller, sale.id);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.status, 'cancelled');
      assert.equal(response.body.cancellation.reason, 'Producto defectuoso');
      assert.equal(response.body.cancellation.userId, seller.userId);
      assert.deepEqual(response.body.cancellation.deltas, [
        { productId: A, quantity: 3 },
        { productId: B, quantity: 2 }
      ]);

      assert.deepEqual(await stockOf(A), { stock: beforeA.stock + 3, stockRevision: beforeA.stockRevision + 1 });
      assert.deepEqual(await stockOf(B), { stock: beforeB.stock + 2, stockRevision: beforeB.stockRevision + 1 });

      const cancelMovements = await StockMovementModel.find({ type: 'saleCancellation' })
        .sort({ productId: 1 })
        .lean();
      assert.equal(cancelMovements.length, 2);
      assert.deepEqual(cancelMovements.map((m) => m.quantityChange), [3, 2]);
      assert.ok(cancelMovements.every((m) => m.originRef === `sales.cancel:${sale.id}`));
      assert.ok(cancelMovements.every((m) => m.newStock === m.previousStock + m.quantityChange));

      const afterConfirmMovements = await StockMovementModel.find({ type: 'sale' })
        .sort({ productId: 1 })
        .lean();
      assert.deepEqual(
        afterConfirmMovements.map((m) => String(m._id)),
        confirmMovements.map((m) => String(m._id)),
        'los movimientos originales no se modifican'
      );

      const detail = await request(app).get(`/api/sales/${sale.id}`).set(seller.readOnly);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.status, 'cancelled');
      assert.ok(!JSON.stringify(detail.body).includes('confirmation'));
    });

    test('I5.3/R10-S02: segunda cancelación 409 sin segunda reposición ni IdempotencyRecord', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);
      const first = await cancelRequest(app, seller, sale.id);
      assert.equal(first.status, 200);
      const afterFirst = await stockOf(A);

      const second = await cancelRequest(app, seller, sale.id);
      assert.equal(second.status, 409);
      assertError(second, 'CONFLICT');
      assert.deepEqual(await stockOf(A), afterFirst);
      assert.equal(await StockMovementModel.countDocuments({ type: 'saleCancellation' }), 2);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
    });

    test('I5.3/R10-S03: dos cancelaciones concurrentes reponen una sola vez', async () => {
      const seller = await login('seller');
      const admin = await login('admin');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);
      const before = await stockOf(A);

      const [first, second] = await Promise.all([
        cancelRequest(app, seller, sale.id),
        cancelRequest(app, admin, sale.id)
      ]);
      const statuses = [first.status, second.status].sort();
      assert.deepEqual(statuses, [200, 409], JSON.stringify([first.body, second.body]));
      // El 409 debe ser doble cancelación o WriteConflict agotado, no un error
      // de permisos, validación ni infraestructura disfrazado de conflicto.
      const loser = [first, second].find((response) => response.status === 409);
      assert.ok(
        ['La venta ya fue cancelada', 'Conflicto de concurrencia'].includes(
          loser.body.error?.message
        ),
        `409 por causa no prevista: ${loser.body.error?.message}`
      );
      assert.deepEqual(await stockOf(A), { stock: before.stock + 3, stockRevision: before.stockRevision + 1 });
      assert.equal(await StockMovementModel.countDocuments({ type: 'saleCancellation' }), 2);
    });

    test('I5.1/R12-S01/S02/S03: permisos, JWT, CSRF y reason obligatorio', async () => {
      const seller = await login('seller');
      const other = await login('seller');
      const admin = await login('admin');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);

      const foreign = await cancelRequest(app, other, sale.id);
      assert.equal(foreign.status, 403);
      assertError(foreign, 'FORBIDDEN');

      const noSession = await request(app)
        .patch(`/api/sales/${sale.id}/cancel`)
        .send({ reason: 'x' });
      assert.equal(noSession.status, 401);
      assertError(noSession, 'UNAUTHORIZED');

      const noCsrf = await request(app)
        .patch(`/api/sales/${sale.id}/cancel`)
        .set(seller.readOnly)
        .send({ reason: 'x' });
      assert.equal(noCsrf.status, 403);
      assertError(noCsrf, 'FORBIDDEN');

      const badReason = await request(app)
        .patch(`/api/sales/${sale.id}/cancel`)
        .set(seller.auth)
        .send({ reason: '   ' });
      assert.equal(badReason.status, 400);
      assertError(badReason, 'VALIDATION_ERROR', 'reason');

      const missing = await cancelRequest(app, admin, '507f1f77bcf86cd799439099');
      assert.equal(missing.status, 404);
      assertError(missing, 'NOT_FOUND');

      assert.equal((await SaleModel.findById(sale.id)).status, 'confirmed');
      assert.equal(await StockMovementModel.countDocuments({ type: 'saleCancellation' }), 0);

      const ok = await cancelRequest(app, admin, sale.id);
      assert.equal(ok.status, 200, 'admin cancela cualquier venta');
    });

    test('I5.4/R10-S04: fallo al escribir el movimiento aborta estado y stock', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);
      const before = await stockOf(A);
      const originalCreate = StockMovementModel.create;

      StockMovementModel.create = async function failing(docs, options) {
        if (options?.session && docs?.[0]?.type === 'saleCancellation') {
          throw new Error('fallo inyectado en movimiento de cancelación');
        }
        return originalCreate.apply(this, arguments);
      };

      let failed;
      try {
        failed = await cancelRequest(app, seller, sale.id);
      } finally {
        StockMovementModel.create = originalCreate;
      }

      assert.equal(failed.status, 500);
      assertError(failed, 'INTERNAL_ERROR');
      assert.equal((await SaleModel.findById(sale.id)).status, 'confirmed');
      assert.deepEqual(await stockOf(A), before);
      assert.equal(await StockMovementModel.countDocuments({ type: 'saleCancellation' }), 0);

      const retry = await cancelRequest(app, seller, sale.id);
      assert.equal(retry.status, 200, 'el reintento tras rollback puede cancelar');
      assert.deepEqual(await stockOf(A), { stock: before.stock + 3, stockRevision: before.stockRevision + 1 });
    });

    test('I5.10: replay, validación fallida y rollback no incrementan revisiones', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = saleDto();
      const preview = await request(app).post('/api/sales/preview').set(seller.auth).send(dto);
      const key = 'revision-count-0001';
      const send = () =>
        request(app)
          .post('/api/sales')
          .set(seller.auth)
          .set('Idempotency-Key', key)
          .send({ ...dto, revisionToken: preview.body.revisionToken });

      const first = await send();
      assert.equal(first.status, 201);
      const afterFirst = await stockOf(A);
      const replay = await send();
      assert.equal(replay.status, 201, 'el replay devuelve el status original de la confirmación');
      assert.equal(replay.body.saleNumber, first.body.saleNumber);
      assert.deepEqual(await stockOf(A), afterFirst);

      const invalid = await request(app)
        .post('/api/sales/preview')
        .set(seller.auth)
        .send({ ...dto, items: [{ productId: A, quantity: 0 }] });
      assert.equal(invalid.status, 400);
      const stale = await request(app)
        .post('/api/sales')
        .set(seller.auth)
        .set('Idempotency-Key', 'stale-0001')
        .send({ ...dto, revisionToken: preview.body.revisionToken });
      assert.equal(stale.status, 409);
      assert.deepEqual(await stockOf(A), afterFirst, 'rollback no modifica revisiones');

      const cancelled = await cancelRequest(app, seller, first.body.id);
      assert.equal(cancelled.status, 200);
      const afterCancel = await stockOf(A);
      const secondCancel = await cancelRequest(app, seller, first.body.id);
      assert.equal(secondCancel.status, 409);
      assert.deepEqual(await stockOf(A), afterCancel);
    });

    test('I5.11/R01-S03: ediciones posteriores y cancelación no reescriben snapshots (R13.2)', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const sale = await confirmSale(app, seller);
      const original = await request(app).get(`/api/sales/${sale.id}`).set(seller.readOnly);
      const originalMovements = await StockMovementModel.find({ type: 'sale' }).lean();

      await ProductModel.updateOne(
        { _id: A },
        { $set: { name: 'Leche modificada', barcode: 'OTRO-001', salePriceCents: 9999 } }
      );
      await BusinessSettingsModel.updateOne(
        { _id: BUSINESS_SETTINGS_ID },
        { $set: { name: 'Otro comercio', footer: 'Nuevo pie' } }
      );

      const cancelled = await cancelRequest(app, seller, sale.id);
      assert.equal(cancelled.status, 200);
      const after = await request(app).get(`/api/sales/${sale.id}`).set(seller.readOnly);
      assert.equal(after.status, 200);
      assert.deepEqual(after.body.items, original.body.items);
      assert.deepEqual(after.body.totalCents, original.body.totalCents);
      assert.deepEqual(after.body.discount, original.body.discount);
      assert.deepEqual(after.body.businessSnapshot, original.body.businessSnapshot);
      assert.equal(after.body.status, 'cancelled');

      const movements = await StockMovementModel.find({ type: 'sale' }).lean();
      assert.deepEqual(
        movements.map((m) => String(m._id)),
        originalMovements.map((m) => String(m._id))
      );
      assert.equal(await StockMovementModel.countDocuments({ type: 'saleCancellation' }), 2);
    });
  });
}
