import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';

import {
  buildAuthApp,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import {
  connectProductDb,
  productDbAvailable,
  resetProductData
} from '../helpers/productTestDb.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';

const DB_NAME = 'minimarket_test_05_inventory_http';
const AVAILABLE = productDbAvailable(DB_NAME);

async function login(app, role) {
  const email = `${role}-${Date.now()}-${Math.random()}@inv.test`;
  await createTestUser({ email, role });
  const res = await request(app).post('/api/auth/login').send({ email, password: TEST_PASSWORD });
  assert.equal(res.status, 200);
  const cookies = cookiesFrom(res);
  return {
    cookies,
    auth: { Cookie: cookieHeaders(cookies), 'X-CSRF-Token': cookies['XSRF-TOKEN'] },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function assertAdrError(res, status, code) {
  assert.equal(res.status, status);
  assert.equal(res.body?.error?.code, code);
  assert.ok(Array.isArray(res.body?.error?.details));
}

/** Orden observable: timestamp DESC y, ante empate, ObjectId DESC. */
function assertMovementOrder(items) {
  const expected = [...items]
    .sort((left, right) => {
      const byTimestamp = Date.parse(right.timestamp) - Date.parse(left.timestamp);
      if (byTimestamp !== 0) return byTimestamp;
      return String(right.id).localeCompare(String(left.id));
    })
    .map((item) => String(item.id));
  assert.deepEqual(
    items.map((item) => String(item.id)),
    expected,
    'El historial no respeta timestamp DESC, _id DESC'
  );
}

function movementFixture(productId, id, timestamp) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    productId,
    type: 'entry',
    quantityChange: 1,
    previousStock: 0,
    newStock: 1,
    userId: new mongoose.Types.ObjectId(),
    originRef: 'inventory.entries',
    timestamp
  };
}

async function seedProduct(overrides = {}) {
  const doc = {
    name: 'Prod inv',
    description: '',
    stock: 0,
    minStock: 0,
    barcode: `INV${Date.now()}${Math.floor(Math.random() * 1e6)}`.slice(0, 30),
    barcodeNormalized: 'INVX',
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
  test('integración HTTP inventario omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('05-inventario HTTP', () => {
    let app;
    let admin;
    let seller;

    before(async () => {
      const ok = await connectProductDb(DB_NAME);
      assert.ok(ok);
      await Promise.all([StockMovementModel.init(), IdempotencyRecordModel.init(), ProductModel.init()]);
      app = buildAuthApp();
    });

    after(async () => { await disconnectTestDb(); });

    beforeEach(async () => {
      await resetProductData();
      await Promise.all([StockMovementModel.deleteMany({}), IdempotencyRecordModel.deleteMany({})]);
      admin = await login(app, 'admin');
      seller = await login(app, 'seller');
    });

    test('POST /entries: admin 201, seller 201, body confirmado y sin campos internos', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const body = { productId: p._id.toString(), quantity: 5 };
      for (const [role, auth] of [['admin', admin], ['seller', seller]]) {
        const prod = role === 'admin' ? p : await seedProduct({ stock: 1, stockRevision: 0 });
        const res = await request(app)
          .post('/api/inventory/entries')
          .set(auth.auth)
          .set('Idempotency-Key', `k-entry-${role}`)
          .send({ productId: prod._id.toString(), quantity: 5 });
        assert.equal(res.status, 201);
        assert.equal(res.body.productId, prod._id.toString());
        assert.equal(typeof res.body.previousStock, 'number');
        assert.equal(typeof res.body.newStock, 'number');
        assert.equal(res.body.movement.type, 'entry');
        assert.equal(res.body.movement.quantityChange, 5);
        assert.equal(res.body.stockRevision, undefined);
        assert.equal(res.body.movement.stockRevision, undefined);
        assert.equal(JSON.stringify(res.body).includes('requestFingerprint'), false);
      }
    });

    test('POST /adjustments: 201 con reason normalizado', async () => {
      const p = await seedProduct({ stock: 10, stockRevision: 0 });
      const res = await request(app)
        .post('/api/inventory/adjustments')
        .set(admin.auth)
        .set('Idempotency-Key', 'k-adj-1')
        .send({ productId: p._id.toString(), quantityChange: -3, reason: '  Rotura  ' });
      assert.equal(res.status, 201);
      assert.equal(res.body.previousStock, 10);
      assert.equal(res.body.newStock, 7);
      assert.equal(res.body.movement.reason, 'Rotura');
      assert.equal(res.body.movement.type, 'adjustment');
    });

    test('GET /stock devuelve saldo, permite negativo; GET /movements paginado y ordenado', async () => {
      const p = await seedProduct({ stock: -5, stockRevision: 0 });
      await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-h1').send({ productId: p._id.toString(), quantity: 2 });
      await request(app).post('/api/inventory/adjustments').set(admin.auth).set('Idempotency-Key', 'k-h2').send({ productId: p._id.toString(), quantityChange: 1, reason: 'Ajuste' });

      const stock = await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: p._id.toString() });
      assert.equal(stock.status, 200);
      assert.deepEqual(stock.body, { productId: p._id.toString(), stock: -2 });

      const moves = await request(app).get('/api/inventory/movements').set(admin.readOnly).query({ productId: p._id.toString(), page: 1, limit: 20 });
      assert.equal(moves.status, 200);
      assert.equal(moves.body.total, 2);
      assert.equal(moves.body.page, 1);
      assert.equal(moves.body.limit, 20);
      assert.equal(moves.body.items.length, 2);
      assertMovementOrder(moves.body.items);
    });

    test('auth: sin sesión 401 en las 4 rutas, POST sin CSRF/CSRF inválido 403, GET sin CSRF permitido', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const pid = p._id.toString();
      for (const req of [
        request(app).get('/api/inventory/stock').query({ productId: pid }),
        request(app).get('/api/inventory/movements').query({ productId: pid }),
        request(app).post('/api/inventory/entries').set('Idempotency-Key', 'k').send({ productId: pid, quantity: 1 }),
        request(app).post('/api/inventory/adjustments').set('Idempotency-Key', 'k').send({ productId: pid, quantityChange: 1, reason: 'r' })
      ]) {
        const res = await req;
        assertAdrError(res, 401, 'UNAUTHORIZED');
      }

      const noCsrf = await request(app).post('/api/inventory/entries').set(admin.readOnly).set('Idempotency-Key', 'k-nocsrf').send({ productId: pid, quantity: 1 });
      assertAdrError(noCsrf, 403, 'FORBIDDEN');

      const badCsrf = await request(app).post('/api/inventory/entries').set(admin.readOnly).set('X-CSRF-Token', 'bad').set('Idempotency-Key', 'k-badcsrf').send({ productId: pid, quantity: 1 });
      assertAdrError(badCsrf, 403, 'FORBIDDEN');

      const getNoCsrf = await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: pid });
      assert.equal(getNoCsrf.status, 200);
    });

    test('validaciones: quantity inválida, quantityChange inválido, reason ausente/vacío, productId mal formado, campos desconocidos', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const badQty = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-bq').send({ productId: p._id.toString(), quantity: 0 });
      assertAdrError(badQty, 400, 'VALIDATION_ERROR');

      const badAdj = await request(app).post('/api/inventory/adjustments').set(admin.auth).set('Idempotency-Key', 'k-ba').send({ productId: p._id.toString(), quantityChange: 0, reason: 'x' });
      assertAdrError(badAdj, 400, 'VALIDATION_ERROR');

      const badReason = await request(app).post('/api/inventory/adjustments').set(admin.auth).set('Idempotency-Key', 'k-br').send({ productId: p._id.toString(), quantityChange: 1, reason: '   ' });
      assertAdrError(badReason, 400, 'VALIDATION_ERROR');

      const badId = await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: 'bad-id' });
      assertAdrError(badId, 400, 'VALIDATION_ERROR');

      const unknown = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-unk').send({ productId: p._id.toString(), quantity: 1, extra: true });
      assertAdrError(unknown, 400, 'VALIDATION_ERROR');

      const missingKey = await request(app).post('/api/inventory/entries').set(admin.auth).send({ productId: p._id.toString(), quantity: 1 });
      assertAdrError(missingKey, 400, 'VALIDATION_ERROR');
      assert.ok(missingKey.body.error.details.some((d) => d.field === 'Idempotency-Key'));
    });

    test('producto inexistente 404, sin escrituras ante errores de validación', async () => {
      const missing = new mongoose.Types.ObjectId().toString();
      const res = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-miss').send({ productId: missing, quantity: 1 });
      assertAdrError(res, 404, 'NOT_FOUND');
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });

    test('replay HTTP idéntico: mismo 201 y mismo cuerpo, sin cambios adicionales', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      const payload = { productId: p._id.toString(), quantity: 3 };
      const first = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-replay-http').send(payload);
      const second = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-replay-http').send(payload);
      assert.equal(first.status, 201);
      assert.equal(second.status, 201);
      assert.deepEqual(second.body, first.body);
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 3);
      assert.equal(after.stockRevision, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
    });

    test('misma key payload distinto: 409 sin escrituras', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-diff-http').send({ productId: p._id.toString(), quantity: 1 });
      const diff = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-diff-http').send({ productId: p._id.toString(), quantity: 2 });
      assertAdrError(diff, 409, 'CONFLICT');
      const after = await ProductModel.findById(p._id).lean();
      assert.equal(after.stock, 1);
      assert.equal(await StockMovementModel.countDocuments({ productId: p._id }), 1);
    });

    test('errores no exponen stockRevision, fingerprint ni claves', async () => {
      const p = await seedProduct({ stock: 0, stockRevision: 0 });
      await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-secret-http').send({ productId: p._id.toString(), quantity: 1 });
      const diff = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-secret-http').send({ productId: p._id.toString(), quantity: 2 });
      const text = JSON.stringify(diff.body);
      assert.equal(text.includes('k-secret-http'), false);
      assert.equal(text.includes('requestFingerprint'), false);
      assert.equal(text.includes('stockRevision'), false);
    });

    test('GET stock/movements 404 inexistente; producto inactivo permitido en mutación y consultas', async () => {
      const missing = new mongoose.Types.ObjectId().toString();
      assertAdrError(await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: missing }), 404, 'NOT_FOUND');
      assertAdrError(await request(app).get('/api/inventory/movements').set(admin.readOnly).query({ productId: missing }), 404, 'NOT_FOUND');
      const inactive = await seedProduct({ stock: 2, stockRevision: 0, isActive: false });
      const entry = await request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-inactive').send({ productId: inactive._id.toString(), quantity: 1 });
      assert.equal(entry.status, 201);
      const stock = await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: inactive._id.toString() });
      assert.equal(stock.status, 200);
      assert.equal(stock.body.stock, 3);
    });

    test('GET /movements: empate de timestamp se desempata por _id DESC y excluye otro producto', async () => {
      const product = await seedProduct({ stock: 0, stockRevision: 0 });
      const other = await seedProduct({ stock: 0, stockRevision: 0 });
      const sameTimestamp = new Date('2026-11-22T12:00:00.000Z');
      const ids = [
        '000000000000000000000001',
        '000000000000000000000002',
        '000000000000000000000003'
      ];
      const otherId = '000000000000000000000009';
      await StockMovementModel.create([
        ...ids.map((id) => movementFixture(product._id, id, sameTimestamp)),
        movementFixture(other._id, otherId, new Date('2026-11-23T12:00:00.000Z'))
      ]);

      const firstPage = await request(app)
        .get('/api/inventory/movements')
        .set(admin.readOnly)
        .query({ productId: product._id.toString(), page: 1, limit: 2 });
      assert.equal(firstPage.status, 200);
      assert.equal(firstPage.body.total, 3);
      assert.deepEqual(
        firstPage.body.items.map((item) => item.id),
        [ids[2], ids[1]]
      );
      assertMovementOrder(firstPage.body.items);
      assert.equal(firstPage.body.items.some((item) => item.id === otherId), false);

      const secondPage = await request(app)
        .get('/api/inventory/movements')
        .set(admin.readOnly)
        .query({ productId: product._id.toString(), page: 2, limit: 2 });
      assert.equal(secondPage.status, 200);
      assert.deepEqual(secondPage.body.items.map((item) => item.id), [ids[0]]);
      assertMovementOrder(secondPage.body.items);

      const before = await StockMovementModel.countDocuments({});
      await request(app).get('/api/inventory/movements').set(admin.readOnly).query({ productId: product._id.toString() });
      await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: product._id.toString() });
      assert.equal(await StockMovementModel.countDocuments({}), before);
    });

    test('Idempotency-Key: ausente, vacía, inválida o demasiado larga responde 400 sin escrituras', async () => {
      const product = await seedProduct({ stock: 0, stockRevision: 0 });
      const body = { productId: product._id.toString(), quantity: 1 };
      const cases = [
        { label: 'ausente', key: undefined },
        { label: 'vacía', key: '' },
        { label: 'caracteres no admitidos', key: 'clave con espacios' },
        { label: 'demasiado larga', key: 'a'.repeat(256) }
      ];
      for (const { label, key } of cases) {
        const req = request(app).post('/api/inventory/entries').set(admin.auth);
        if (key !== undefined) req.set('Idempotency-Key', key);
        const response = await req.send(body);
        assertAdrError(response, 400, 'VALIDATION_ERROR');
        assert.notEqual(response.status, 422, label);
        assert.equal(JSON.stringify(response.body).includes('422'), false);
      }
      const after = await ProductModel.findById(product._id).lean();
      assert.equal(after.stock, 0);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });

    test('GET /movements: paginación numéricamente insegura responde 400 con detalle', async () => {
      const product = await seedProduct({ stock: 0, stockRevision: 0 });
      for (const query of [
        { productId: product._id.toString(), page: 0 },
        { productId: product._id.toString(), page: 9007199254740991, limit: 100 },
        { productId: product._id.toString(), page: 1, limit: 101 }
      ]) {
        const response = await request(app).get('/api/inventory/movements').set(admin.readOnly).query(query);
        assertAdrError(response, 400, 'VALIDATION_ERROR');
        assert.notEqual(response.status, 422);
      }
    });

    test('R4.2: sin endpoints de edición/borrado; la corrección crea otro movimiento y conserva el original', async () => {
      const product = await seedProduct({ stock: 0, stockRevision: 0 });
      const pid = product._id.toString();
      const entry = await request(app)
        .post('/api/inventory/entries')
        .set(admin.auth)
        .set('Idempotency-Key', 'k-append-entry')
        .send({ productId: pid, quantity: 3 });
      assert.equal(entry.status, 201);
      const originalId = entry.body.movement.id;
      const originalBefore = await StockMovementModel.findById(originalId).lean();

      for (const method of ['patch', 'put', 'delete']) {
        for (const path of [`/api/inventory/movements/${originalId}`, '/api/inventory/movements']) {
          assertAdrError(await request(app)[method](path).set(admin.auth).send({ newStock: 999 }), 404, 'NOT_FOUND');
        }
      }

      const correction = await request(app)
        .post('/api/inventory/adjustments')
        .set(admin.auth)
        .set('Idempotency-Key', 'k-append-correction')
        .send({ productId: pid, quantityChange: -1, reason: 'corrección de inventario' });
      assert.equal(correction.status, 201);

      assert.deepEqual(await StockMovementModel.findById(originalId).lean(), originalBefore, 'el movimiento original no debe alterarse');
      const history = await request(app)
        .get('/api/inventory/movements')
        .set(admin.readOnly)
        .query({ productId: pid });
      assert.equal(history.status, 200);
      assert.equal(history.body.total, 2);
      assert.equal(history.body.items.some((item) => item.id === correction.body.movement.id), true);
      const after = await ProductModel.findById(product._id).lean();
      assert.equal(after.stock, 2);
      assert.equal(after.stockRevision, 2);
    });

    test('R8.3: la sesión revocada por logout bloquea las cuatro rutas y no produce escrituras', async () => {
      const product = await seedProduct({ stock: 0, stockRevision: 0 });
      const pid = product._id.toString();

      const before = await request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: pid });
      assert.equal(before.status, 200, 'la sesión debe estar activa antes de revocarla');

      const logout = await request(app).post('/api/auth/logout').set(admin.auth).send({});
      assert.equal(logout.status, 200);

      for (const pending of [
        request(app).get('/api/inventory/stock').set(admin.readOnly).query({ productId: pid }),
        request(app).get('/api/inventory/movements').set(admin.readOnly).query({ productId: pid }),
        request(app).post('/api/inventory/entries').set(admin.auth).set('Idempotency-Key', 'k-revoked-entry').send({ productId: pid, quantity: 1 }),
        request(app).post('/api/inventory/adjustments').set(admin.auth).set('Idempotency-Key', 'k-revoked-adjustment').send({ productId: pid, quantityChange: 1, reason: 'r' })
      ]) {
        assertAdrError(await pending, 401, 'UNAUTHORIZED');
      }

      const after = await ProductModel.findById(product._id).lean();
      assert.equal(after.stock, 0);
      assert.equal(after.stockRevision, 0);
      assert.equal(await StockMovementModel.countDocuments({ productId: product._id }), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });
  });
}