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
import { SessionModel } from '../../src/models/session.model.js';
import { issueRevisionToken, SALES_PREVIEW_TTL_MS } from '../../src/utils/revisionToken.js';

const DB_NAME = 'minimarket_test_06_sales_confirm';
const AVAILABLE = salePreviewDbAvailable(DB_NAME);
const SALES_PATH = '/api/sales';
const PREVIEW_PATH = '/api/sales/preview';
const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const INACTIVE = '507f1f77bcf86cd799439013';
const MISSING = '507f1f77bcf86cd799439099';
const HIDDEN = [
  'confirmation', 'priceRevision', 'stockRevision', 'requestFingerprint',
  'fingerprintVersion', 'resultStatus', 'resultBody', '_id', '__v'
];

async function login(role, suffix = '') {
  const email = `${role}${suffix}@confirm.test`;
  await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200);

  const cookies = cookiesFrom(response);
  return {
    cookies,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': cookies['XSRF-TOKEN']
    },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

async function seedProducts({ withSettings = true } = {}) {
  const category = await CategoryModel.create({ name: 'Categoría confirmación', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor confirmación', isActive: true });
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
      minStock: 10,
      isActive: true
    },
    {
      ...common,
      _id: B,
      name: 'Pan fresco',
      barcode: 'PAN-001',
      salePriceCents: 500,
      stock: 2,
      minStock: 0,
      isActive: true
    },
    {
      ...common,
      _id: INACTIVE,
      name: 'Producto dado de baja',
      barcode: 'BAJA-001',
      salePriceCents: 900,
      stock: 4,
      minStock: 0,
      isActive: false
    }
  ]);

  await ProductModel.updateOne({ _id: A }, { $set: { priceRevision: 1, stockRevision: 2 } });
  await ProductModel.updateOne({ _id: B }, { $set: { priceRevision: 3, stockRevision: 4 } });

  if (withSettings) {
    await BusinessSettingsModel.create({
      _id: BUSINESS_SETTINGS_ID,
      name: 'MiniMarket Central',
      address: 'Av. Siempre Viva 123',
      phone: '555-1234',
      footer: 'Gracias por su compra'
    });
  }

  // `ensureCounter` corre fuera de la transacción; se inicializa aquí para que
  // las pruebas de rechazo no confundan esa infraestructura con un `$inc`.
  await CounterModel.updateOne(
    { key: 'saleNumber' },
    { $setOnInsert: { sequence: 0 } },
    { upsert: true }
  );
}

const WRITE_METHODS = [
  'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate',
  'findByIdAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete',
  'deleteOne', 'deleteMany', 'bulkWrite'
];

function instrumentWrites() {
  const targets = [
    ProductModel, SaleModel, CounterModel, IdempotencyRecordModel,
    StockMovementModel, BusinessSettingsModel
  ];
  const calls = [];
  const originals = [];
  for (const model of targets) {
    for (const method of WRITE_METHODS) {
      if (typeof model[method] !== 'function') continue;
      const original = model[method];
      originals.push({ model, method, original });
      model[method] = function instrumented(...args) {
        calls.push(`${model.modelName}.${method}`);
        return original.apply(this, args);
      };
    }
  }
  return {
    calls,
    restore() {
      for (const { model, method, original } of originals) {
        model[method] = original;
      }
    }
  };
}

async function snapshot() {
  const products = await ProductModel.find({}).lean();
  return {
    sales: await SaleModel.countDocuments({}),
    counters: await CounterModel.countDocuments({}),
    idempotency: await IdempotencyRecordModel.countDocuments({}),
    movements: await StockMovementModel.countDocuments({}),
    settings: await BusinessSettingsModel.countDocuments({}),
    products: products
      .map((product) => ({
        id: String(product._id),
        stock: product.stock,
        isActive: product.isActive,
        salePriceCents: product.salePriceCents,
        priceRevision: product.priceRevision ?? 0,
        stockRevision: product.stockRevision ?? 0,
        version: product.version,
        updatedAt: product.updatedAt?.toISOString()
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  };
}

async function withoutWrites(action) {
  const before = await snapshot();
  const spy = instrumentWrites();
  try {
    const value = await action();
    assert.deepEqual(await snapshot(), before, 'la operación no debe alterar el estado persistido');
    // `ensureCounter` es infraestructura previa autorizada: puede invocar
    // `updateOne` con `$setOnInsert`, pero nunca `$inc` ni una venta.
    assert.deepEqual(
      spy.calls.filter(
        (call) => call !== 'Counter.updateOne' && call !== 'IdempotencyRecord.create'
      ),
      [],
      'la operación no debe invocar métodos de escritura comerciales'
    );
    return value;
  } finally {
    spy.restore();
  }
}

function assertError(response, code, field) {
  assert.ok(response.body.error, 'debe existir el sobre de ADR-008');
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
  if (field) {
    assert.equal(
      response.body.error.details.some((detail) => detail.field === field),
      true,
      `detalle esperado para ${field}`
    );
  }
}

function body(overrides = {}) {
  return {
    items: [
      { productId: A, quantity: 3 },
      { productId: B, quantity: 2 }
    ],
    discount: { type: 'percentage', value: 10 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false,
    ...overrides
  };
}

function payloadOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
}

function tokenPayloadFor(token) {
  const payload = payloadOf(token);
  return {
    sub: payload.sub,
    items: payload.items,
    discount: payload.discount,
    paymentMethod: payload.paymentMethod,
    acceptsNegativeStock: payload.acceptsNegativeStock,
    previewFingerprint: payload.previewFingerprint
  };
}

function expiredTokenFrom(token) {
  return issueRevisionToken({
    jwtSecret: TEST_JWT_SECRET,
    now: Date.now() - SALES_PREVIEW_TTL_MS - 1000,
    payload: tokenPayloadFor(token)
  });
}

/** Token de TTL corto solo para simulator el vencimiento sin esperar 10 minutos. */
function shortLivedTokenFrom(token, ttlMs) {
  return issueRevisionToken({
    jwtSecret: TEST_JWT_SECRET,
    now: Date.now(),
    ttlMs,
    payload: tokenPayloadFor(token)
  });
}

async function preview(app, session, dto = body()) {
  const response = await request(app).post(PREVIEW_PATH).set(session.auth).send(dto);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

function confirm(app, session, dto, key, token) {
  return request(app)
    .post(SALES_PATH)
    .set(session.auth)
    .set('Idempotency-Key', key)
    .send({ ...dto, revisionToken: token });
}

if (!AVAILABLE) {
  test('integración HTTP de confirmación omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('06-ventas I4: confirmación HTTP sobre base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectSalePreviewDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetSalePreviewData();
      await seedProducts();
    });

    test('confirmación válida: snapshot, número, stock, movimientos e idempotencia en un commit', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);

      const response = await confirm(app, seller, dto, 'sale-happy-0001', previewResult.revisionToken);

      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.saleNumber, 'S-000000000001');
      assert.equal(response.body.sellerId, jwt.decode(seller.cookies['minimarket_session']).sub);
      assert.equal(response.body.status, 'confirmed');
      assert.equal(response.body.totalCents, 4140);
      assert.deepEqual(response.body.discount, { type: 'percentage', value: 10, amountCents: 460 });
      assert.deepEqual(response.body.items.map((item) => item.productId), [A, B]);
      assert.deepEqual(
        response.body.items.map((item) => [item.name, item.barcode, item.quantity, item.unitPriceCents, item.subtotalCents]),
        [
          ['Leche entera', 'LECHE-001', 3, 1200, 3600],
          ['Pan fresco', 'PAN-001', 2, 500, 1000]
        ]
      );
      assert.deepEqual(response.body.businessSnapshot, {
        name: 'MiniMarket Central',
        address: 'Av. Siempre Viva 123',
        phone: '555-1234',
        footer: 'Gracias por su compra'
      });
      const publicJson = JSON.stringify(response.body);
      for (const hidden of HIDDEN) {
        assert.equal(publicJson.includes(hidden), false, `la respuesta publica ${hidden}`);
      }

      assert.equal(await SaleModel.countDocuments({}), 1);
      assert.equal(await CounterModel.countDocuments({}), 1);
      assert.equal((await CounterModel.findOne({ key: 'saleNumber' })).sequence, 1);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
      const record = await IdempotencyRecordModel.findOne({ key: 'sale-happy-0001' }).lean();
      assert.equal(record.scope, `sales.confirm:${response.body.sellerId}`);
      assert.equal(record.fingerprintVersion, 'sales.confirm.v1');
      assert.equal(record.resultStatus, 201);
      assert.deepEqual(record.resultBody, response.body);

      const products = await ProductModel.find({ _id: { $in: [A, B] } }).sort({ _id: 1 }).lean();
      assert.equal(products.find((p) => String(p._id) === A).stock, 5);
      assert.equal(products.find((p) => String(p._id) === A).stockRevision, 3);
      assert.equal(products.find((p) => String(p._id) === B).stock, 0);
      assert.equal(products.find((p) => String(p._id) === B).stockRevision, 5);

      const movements = await StockMovementModel.find({}).sort({ productId: 1 }).lean();
      assert.equal(movements.length, 2);
      assert.deepEqual(movements.map((m) => m.type), ['sale', 'sale']);
      assert.deepEqual(movements.map((m) => m.quantityChange), [-3, -2]);
      assert.deepEqual(movements.map((m) => m.previousStock), [8, 2]);
      assert.deepEqual(movements.map((m) => m.newStock), [5, 0]);
      assert.equal(
        movements.every((m) => m.originRef === `sales.confirm:${response.body.id}`),
        true
      );
      assert.equal(
        movements.every((m) => String(m.userId) === response.body.sellerId),
        true
      );
      for (const movement of movements) {
        assert.equal(movement.stockRevision, undefined);
        assert.equal(movement.priceRevision, undefined);
      }
    });

    test('token vencido en operación nueva: 409 sin efectos; replay con la misma clave devuelve el original', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);
      const expired = expiredTokenFrom(previewResult.revisionToken);

      const first = await withoutWrites(() => confirm(app, seller, dto, 'sale-expired-0001', expired));
      assert.equal(first.status, 409);
      assertError(first, 'CONFLICT');
      assert.equal(first.body.error.message, 'preview obsoleto');

      const ttlMs = 1500;
      const shortLived = shortLivedTokenFrom(previewResult.revisionToken, ttlMs);
      const confirmed = await confirm(app, seller, dto, 'sale-expired-0002', shortLived);
      assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body));
      await ProductModel.updateOne({ _id: A }, { $set: { isActive: false } });
      await new Promise((resolve) => setTimeout(resolve, ttlMs + 200));

      // El replay no interpreta el token: aunque ya venció y el catálogo cambió,
      // devuelve exactamente el status y el body confirmados.
      const replay = await withoutWrites(() =>
        confirm(app, seller, dto, 'sale-expired-0002', shortLived)
      );
      assert.equal(replay.status, 201, JSON.stringify(replay.body));
      assert.deepEqual(replay.body, confirmed.body);
    });

    test('misma clave con carga distinta: 409 antes de abrir transacción', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);
      const first = await confirm(app, seller, dto, 'sale-key-conflict', previewResult.revisionToken);
      assert.equal(first.status, 201);

      const changed = body({ items: [{ productId: A, quantity: 2 }] });
      const changedPreview = await preview(app, seller, changed);
      const response = await withoutWrites(() =>
        confirm(app, seller, changed, 'sale-key-conflict', changedPreview.revisionToken)
      );
      assert.equal(response.status, 409);
      assert.equal(response.body.error.message, 'La Idempotency-Key ya fue usada con una carga distinta');
    });

    test('clave distinta es operación nueva: no replay y la venta posterior queda obsoleta', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);

      const first = await confirm(app, seller, dto, 'sale-token-reuse-1', previewResult.revisionToken);
      const second = await confirm(app, seller, dto, 'sale-token-reuse-2', previewResult.revisionToken);

      assert.equal(first.status, 201);
      assert.equal(second.status, 409, JSON.stringify(second.body));
      assert.equal(second.body.error.message, 'preview obsoleto');
      assert.equal(await SaleModel.countDocuments({}), 1);
      assert.equal((await CounterModel.findOne({ key: 'saleNumber' })).sequence, 1);
      assert.equal(await StockMovementModel.countDocuments({}), 2);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
    });

    test('A→B→A y stockRevision obsoleto se rechazan con 409 sin escrituras', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);

      await ProductModel.updateOne(
        { _id: A },
        { $set: { salePriceCents: 1500 }, $inc: { priceRevision: 1 } }
      );
      await ProductModel.updateOne(
        { _id: A },
        { $set: { salePriceCents: 1200 }, $inc: { priceRevision: 1 } }
      );

      const stalePrice = await withoutWrites(() =>
        confirm(app, seller, dto, 'sale-stale-price', previewResult.revisionToken)
      );
      assert.equal(stalePrice.status, 409);
      assert.equal(stalePrice.body.error.message, 'preview obsoleto');

      await resetSalePreviewData();
      await seedProducts();
      const seller2 = await login('seller', '-stock');
      const secondPreview = await preview(app, seller2, dto);
      await ProductModel.updateOne({ _id: B }, { $inc: { stock: -1, stockRevision: 1 } });
      const staleStock = await withoutWrites(() =>
        confirm(app, seller2, dto, 'sale-stale-stock', secondPreview.revisionToken)
      );
      assert.equal(staleStock.status, 409);
      assert.equal(staleStock.body.error.message, 'preview obsoleto');
    });

    test('configuración ausente: 409 fail-closed sin venta, stock, contador ni idempotencia', async () => {
      await resetSalePreviewData();
      await seedProducts({ withSettings: false });

      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);

      const response = await withoutWrites(() =>
        confirm(app, seller, dto, 'sale-no-settings', previewResult.revisionToken)
      );

      assert.equal(response.status, 409);
      assert.equal(response.body.error.message, 'configuración del comercio no disponible');
      assert.equal(await SaleModel.countDocuments({}), 0);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
      assert.equal((await CounterModel.findOne({ key: 'saleNumber' })).sequence, 0);
    });

    test('negativo aceptado: saldo final negativo y movimiento auditado (D14)', async () => {
      const admin = await login('admin');
      const app = buildAuthApp();
      const dto = body({
        items: [{ productId: B, quantity: 5 }],
        discount: { type: 'fixed', value: 0 },
        paymentMethod: 'debit',
        acceptsNegativeStock: true
      });
      const previewResult = await preview(app, admin, dto);
      assert.equal(previewResult.items[0].deficitFinal, 3);

      const response = await confirm(app, admin, dto, 'sale-negative-0001', previewResult.revisionToken);

      assert.equal(response.status, 201);
      assert.equal(response.body.totalCents, 2500);
      const product = await ProductModel.findById(B).lean();
      assert.equal(product.stock, -3);
      assert.equal(product.stockRevision, 5);
      const movement = await StockMovementModel.findOne({ productId: B }).lean();
      assert.equal(movement.quantityChange, -5);
      assert.equal(movement.previousStock, 2);
      assert.equal(movement.newStock, -3);
      assert.equal(movement.type, 'sale');
      const stored = await SaleModel.findOne({ saleNumber: response.body.saleNumber }).lean();
      assert.equal(stored.confirmation.acceptedNegativeStock, true);
      assert.equal(stored.confirmation.deficitFinalAtPreview, 3);
      assert.equal(stored.confirmation.incrementoDeficitAtPreview, 3);
      assert.equal(JSON.stringify(response.body).includes('confirmation'), false);
    });

    test('validación estricta: token obligatorio, clave inválida, producto ausente/inactivo', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);

      const responses = await withoutWrites(async () => ({
        missingToken: await request(app)
          .post(SALES_PATH)
          .set(seller.auth)
          .set('Idempotency-Key', 'sale-validation-1')
          .send(dto),
        missingKey: await request(app).post(SALES_PATH).set(seller.auth).send({
          ...dto,
          revisionToken: previewResult.revisionToken
        }),
        badKey: await request(app)
          .post(SALES_PATH)
          .set(seller.auth)
          .set('Idempotency-Key', 'clave con espacios')
          .send({ ...dto, revisionToken: previewResult.revisionToken }),
        missingProduct: await confirm(
          app,
          seller,
          body({ items: [{ productId: MISSING, quantity: 1 }] }),
          'sale-validation-2',
          previewResult.revisionToken
        ),
        inactive: await confirm(
          app,
          seller,
          body({ items: [{ productId: INACTIVE, quantity: 1 }], acceptsNegativeStock: false }),
          'sale-validation-3',
          previewResult.revisionToken
        ),
        duplicate: await confirm(
          app,
          seller,
          body({ items: [{ productId: A, quantity: 1 }, { productId: A.toUpperCase(), quantity: 2 }] }),
          'sale-validation-4',
          previewResult.revisionToken
        )
      }));

      assert.equal(responses.missingToken.status, 400);
      assertError(responses.missingToken, 'VALIDATION_ERROR', 'revisionToken');
      assert.equal(responses.missingKey.status, 400);
      assertError(responses.missingKey, 'VALIDATION_ERROR', 'Idempotency-Key');
      assert.equal(responses.badKey.status, 400);
      assertError(responses.badKey, 'VALIDATION_ERROR', 'Idempotency-Key');
      assert.equal(responses.missingProduct.status, 409);
      assert.equal(responses.missingProduct.body.error.message, 'preview obsoleto');
      assert.equal(responses.inactive.status, 409);
      assert.equal(responses.inactive.body.error.message, 'preview obsoleto');
      assert.equal(responses.duplicate.status, 400);
      assertError(responses.duplicate, 'VALIDATION_ERROR', 'items[1].productId');
    });

    test('autenticación, CSRF y sesión revocada en POST /api/sales', async () => {
      const seller = await login('seller');
      const revoked = await login('seller', '-revoked');
      const app = buildAuthApp();
      const dto = body();
      const previewResult = await preview(app, seller, dto);
      const jti = jwt.decode(revoked.cookies['minimarket_session']).jti;
      await SessionModel.updateOne({ jti }, { $set: { revokedAt: new Date() } });

      const responses = await withoutWrites(async () => ({
        anonymous: await request(app)
          .post(SALES_PATH)
          .set('Idempotency-Key', 'sale-auth-1')
          .send({ ...dto, revisionToken: previewResult.revisionToken }),
        noCsrf: await request(app)
          .post(SALES_PATH)
          .set(seller.readOnly)
          .set('Idempotency-Key', 'sale-auth-2')
          .send({ ...dto, revisionToken: previewResult.revisionToken }),
        revoked: await request(app)
          .post(SALES_PATH)
          .set(revoked.auth)
          .set('Idempotency-Key', 'sale-auth-3')
          .send({ ...dto, revisionToken: previewResult.revisionToken })
      }));

      assert.equal(responses.anonymous.status, 401);
      assertError(responses.anonymous, 'UNAUTHORIZED');
      assert.equal(responses.noCsrf.status, 403);
      assertError(responses.noCsrf, 'FORBIDDEN');
      assert.equal(responses.revoked.status, 401);
      assertError(responses.revoked, 'UNAUTHORIZED');
    });

    test('listado general vigente; detalle y ticket responden 404 para un id inexistente', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();

      const responses = await withoutWrites(async () => ({
        list: await request(app).get(SALES_PATH).set(seller.readOnly),
        detail: await request(app).get(`${SALES_PATH}/${A}`).set(seller.readOnly),
        cancel: await request(app).patch(`${SALES_PATH}/${A}/cancel`).set(seller.auth).send({}),
        ticket: await request(app).get(`${SALES_PATH}/${A}/ticket`).set(seller.readOnly)
      }));

      // D32: el seller consulta el listado general, sin ampliar su acceso al detalle ajeno.
      assert.equal(responses.list.status, 200);
      assert.deepEqual(Object.keys(responses.list.body).sort(), [
        'items', 'limit', 'page', 'total', 'totalPages'
      ]);
      assert.deepEqual(responses.list.body.items, []);
      assert.equal(responses.list.body.total, 0);

      for (const key of ['detail', 'ticket']) {
        assert.equal(responses[key].status, 404, key);
        assertError(responses[key], 'NOT_FOUND');
      }
      // I5 montó la cancelación, pero sigue exigiendo motivo válido.
      assert.equal(responses.cancel.status, 400);
      assertError(responses.cancel, 'VALIDATION_ERROR', 'reason');
    });
  });
}
