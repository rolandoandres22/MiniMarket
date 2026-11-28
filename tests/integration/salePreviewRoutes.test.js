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
import { SessionModel } from '../../src/models/session.model.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { BusinessSettingsModel } from '../../src/models/businessSettings.model.js';
import {
  salePreviewDbAvailable,
  connectSalePreviewDb,
  resetSalePreviewData
} from '../helpers/salePreviewTestDb.js';
import { verifyRevisionToken, SALES_PREVIEW_TTL_MS } from '../../src/utils/revisionToken.js';

const DB_NAME = 'minimarket_test_06_sales_preview';
const AVAILABLE = salePreviewDbAvailable(DB_NAME);
const PATH = '/api/sales/preview';
const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const INACTIVE = '507f1f77bcf86cd799439013';
const MISSING = '507f1f77bcf86cd799439099';
const WRITE_METHODS = [
  'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate',
  'findByIdAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete',
  'deleteOne', 'deleteMany', 'bulkWrite'
];

async function login(role, suffix = '') {
  const email = `${role}${suffix}@preview.test`;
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

async function seedProducts() {
  const category = await CategoryModel.create({ name: 'Categoría preview', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor preview', isActive: true });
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
}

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
        priceRevision: product.priceRevision ?? 0,
        stockRevision: product.stockRevision ?? 0,
        version: product.version,
        updatedAt: product.updatedAt?.toISOString()
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  };
}

/** Ejecuta una acción HTTP comprobando antes/después y la ausencia de escrituras. */
async function withoutWrites(action) {
  const before = await snapshot();
  const spy = instrumentWrites();
  try {
    const value = await action();
    assert.deepEqual(await snapshot(), before, 'el preview no debe alterar el estado persistido');
    assert.deepEqual(spy.calls, [], 'el preview no debe invocar métodos de escritura');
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

function payloadOf(token) {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
}

function body(overrides = {}) {
  return {
    items: [{ productId: B, quantity: 5 }, { productId: A, quantity: 3 }],
    discount: { type: 'percentage', value: 10 },
    paymentMethod: 'cash',
    acceptsNegativeStock: true,
    ...overrides
  };
}

if (!AVAILABLE) {
  test('integración HTTP de preview omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('06-ventas I3: preview HTTP sobre base aislada', () => {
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

    test('preview válido para seller y admin: orden, desglose, déficit y token (R02/R07)', async () => {
      const seller = await login('seller');
      const admin = await login('admin');
      const app = buildAuthApp();

      const response = await withoutWrites(() =>
        request(app).post(PATH).set(seller.auth).send(body())
      );
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.items.map((item) => item.productId), [A, B]);
      assert.equal(response.body.subtotalCents, 6100);
      assert.deepEqual(response.body.discount, {
        type: 'percentage', value: 10, amountCents: 610
      });
      assert.equal(response.body.totalCents, 5490);
      assert.deepEqual(response.body.items[0], {
        productId: A,
        name: 'Leche entera',
        barcode: 'LECHE-001',
        quantity: 3,
        unitPriceCents: 1200,
        subtotalCents: 3600,
        stockActual: 8,
        stockResultante: 5,
        deficitFinal: 0,
        deficitInicial: 0,
        incrementoDeficit: 0,
        requiereAceptacionNegativo: false
      });
      assert.equal(response.body.items[1].stockResultante, -3);
      assert.equal(response.body.items[1].deficitFinal, 3);
      assert.equal(response.body.items[1].incrementoDeficit, 3);
      assert.equal(response.body.items[1].requiereAceptacionNegativo, true);

      const publicJson = JSON.stringify(response.body);
      for (const hidden of ['priceRevision', 'stockRevision', 'acceptsNegativeStock', 'faltanteVenta']) {
        assert.equal(publicJson.includes(hidden), false, `no debe publicar ${hidden}`);
      }

      const subject = jwt.decode(seller.cookies['minimarket_session']).sub;
      const verified = verifyRevisionToken(response.body.revisionToken, {
        jwtSecret: TEST_JWT_SECRET,
        subject
      });
      assert.ok(verified, 'el token debe verificar con el usuario autenticado');
      assert.equal(verified.exp - verified.iat, SALES_PREVIEW_TTL_MS);
      assert.equal(verified.acceptsNegativeStock, true);
      assert.deepEqual(verified.items.map((item) => item.priceRevision), [1, 3]);
      assert.deepEqual(verified.items.map((item) => item.stockRevision), [2, 4]);
      assert.deepEqual(verified.items.map((item) => item.deficitFinal), [0, 3]);

      const adminResponse = await withoutWrites(() =>
        request(app).post(PATH).set(admin.auth).send(body())
      );
      assert.equal(adminResponse.status, 200);
    });

    test('autenticación, roles, CSRF y sesión revocada (R12)', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const revoked = await login('seller', '-revoked');
      const jti = jwt.decode(revoked.cookies['minimarket_session']).jti;
      await SessionModel.updateOne({ jti }, { $set: { revokedAt: new Date() } });

      const responses = await withoutWrites(async () => ({
        anonymous: await request(app).post(PATH).send(body()),
        noCsrf: await request(app).post(PATH).set(seller.readOnly).send(body()),
        badCsrf: await request(app)
          .post(PATH)
          .set(seller.readOnly)
          .set('X-CSRF-Token', `${seller.cookies['XSRF-TOKEN']}x`)
          .send(body()),
        revoked: await request(app).post(PATH).set(revoked.auth).send(body())
      }));

      assert.equal(responses.anonymous.status, 401);
      assertError(responses.anonymous, 'UNAUTHORIZED');
      assert.equal(responses.noCsrf.status, 403);
      assertError(responses.noCsrf, 'FORBIDDEN');
      assert.equal(responses.badCsrf.status, 403);
      assertError(responses.badCsrf, 'FORBIDDEN');
      assert.equal(responses.revoked.status, 401);
      assertError(responses.revoked, 'UNAUTHORIZED');
    });

    test('validación estricta, inexistente e inactivo sin escrituras (R08/R13)', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();

      const responses = await withoutWrites(async () => ({
        duplicate: await request(app).post(PATH).set(seller.auth).send(body({
          items: [{ productId: A, quantity: 1 }, { productId: A.toUpperCase(), quantity: 2 }]
        })),
        unknown: await request(app).post(PATH).set(seller.auth).send(body({ revisionToken: 'x.y.z' })),
        missing: await request(app).post(PATH).set(seller.auth).send(body({
          items: [{ productId: MISSING, quantity: 1 }]
        })),
        inactive: await request(app).post(PATH).set(seller.auth).send(body({
          items: [{ productId: INACTIVE, quantity: 1 }],
          acceptsNegativeStock: false
        })),
        badPayment: await request(app).post(PATH).set(seller.auth).send(body({ paymentMethod: 'cheque' })),
        excessive: await request(app).post(PATH).set(seller.auth).send(body({
          discount: { type: 'fixed', value: 1000000000 }
        }))
      }));

      assert.equal(responses.duplicate.status, 400);
      assertError(responses.duplicate, 'VALIDATION_ERROR', 'items[1].productId');
      assert.equal(responses.unknown.status, 400);
      assertError(responses.unknown, 'VALIDATION_ERROR', 'revisionToken');
      assert.equal(responses.missing.status, 404);
      assertError(responses.missing, 'NOT_FOUND', 'items[0].productId');
      assert.equal(responses.inactive.status, 409);
      assert.equal(responses.inactive.body.error.message, 'producto no habilitado para venta');
      assertError(responses.inactive, 'CONFLICT', 'items[0].productId');
      assert.equal(responses.badPayment.status, 400);
      assertError(responses.badPayment, 'VALIDATION_ERROR', 'paymentMethod');
      assert.equal(responses.excessive.status, 400);
      assertError(responses.excessive, 'VALIDATION_ERROR', 'discount.value');
    });

    test('aceptación explícita de negativo y bandera incoherente (D14)', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();
      const negativeBody = body({
        items: [{ productId: B, quantity: 5 }],
        discount: { type: 'fixed', value: 0 },
        paymentMethod: 'debit'
      });

      const withoutFlag = await withoutWrites(() =>
        request(app).post(PATH).set(seller.auth).send({ ...negativeBody, acceptsNegativeStock: false })
      );
      assert.equal(withoutFlag.status, 400);
      assertError(withoutFlag, 'VALIDATION_ERROR', 'acceptsNegativeStock');

      const accepted = await withoutWrites(() =>
        request(app).post(PATH).set(seller.auth).send({ ...negativeBody, acceptsNegativeStock: true })
      );
      assert.equal(accepted.status, 200);
      assert.equal(accepted.body.items[0].deficitFinal, 3);
      assert.equal(payloadOf(accepted.body.revisionToken).acceptsNegativeStock, true);

      const unnecessary = await withoutWrites(() =>
        request(app).post(PATH).set(seller.auth).send(body({
          items: [{ productId: A, quantity: 3 }],
          acceptsNegativeStock: true
        }))
      );
      assert.equal(unnecessary.status, 400);
      assertError(unnecessary, 'VALIDATION_ERROR', 'acceptsNegativeStock');
    });

    test('precio vigente, descuento fijo, medios de pago y límites (R06)', async () => {
      await ProductModel.updateOne({ _id: A }, { $set: { salePriceCents: 777 } });
      const seller = await login('seller');
      const app = buildAuthApp();

      const responses = await withoutWrites(async () => {
        const results = {};
        for (const paymentMethod of ['cash', 'debit', 'credit', 'transfer']) {
          results[paymentMethod] = await request(app).post(PATH).set(seller.auth).send(body({
            items: [{ productId: A, quantity: 2 }],
            discount: { type: 'fixed', value: 100 },
            paymentMethod,
            acceptsNegativeStock: false
          }));
        }
        results.tooLarge = await request(app).post(PATH).set(seller.auth).send(body({
          items: [{ productId: A, quantity: 2 }],
          discount: { type: 'fixed', value: 2000 },
          acceptsNegativeStock: false
        }));
        return results;
      });

      for (const paymentMethod of ['cash', 'debit', 'credit', 'transfer']) {
        const response = responses[paymentMethod];
        assert.equal(response.status, 200);
        assert.equal(response.body.items[0].unitPriceCents, 777);
        assert.equal(response.body.subtotalCents, 1554);
        assert.equal(response.body.discount.amountCents, 100);
        assert.equal(response.body.totalCents, 1454);
        assert.equal(payloadOf(response.body.revisionToken).paymentMethod, paymentMethod);
      }
      assert.equal(responses.tooLarge.status, 400);
      assertError(responses.tooLarge, 'VALIDATION_ERROR', 'discount');
    });

    test('D32 expone el listado; I5 conservó detalle, ticket y cancelación', async () => {
      const seller = await login('seller');
      const app = buildAuthApp();

      const getSales = await request(app).get('/api/sales').set(seller.readOnly);
      const detail = await request(app).get('/api/sales/507f1f77bcf86cd799439011').set(seller.readOnly);
      const cancel = await request(app).patch('/api/sales/507f1f77bcf86cd799439011/cancel').set(seller.auth).send({});
      const ticket = await request(app).get('/api/sales/507f1f77bcf86cd799439011/ticket').set(seller.readOnly);
      const confirmWithoutKey = await request(app).post('/api/sales').set(seller.auth).send(body());

      assert.equal(getSales.status, 200);
      assert.deepEqual(Object.keys(getSales.body).sort(), ['items', 'limit', 'page', 'total', 'totalPages']);
      assert.ok(Array.isArray(getSales.body.items));
      assert.equal(getSales.body.page, 1);
      assert.equal(getSales.body.limit, 20);
      assert.ok(Number.isSafeInteger(getSales.body.total) && getSales.body.total >= 0);
      assert.ok(Number.isSafeInteger(getSales.body.totalPages) && getSales.body.totalPages >= 0);
      assert.equal(JSON.stringify(getSales.body).includes('confirmation'), false);

      for (const response of [detail, ticket]) {
        assert.equal(response.status, 404);
        assertError(response, 'NOT_FOUND');
      }
      assert.equal(cancel.status, 400);
      assertError(cancel, 'VALIDATION_ERROR', 'reason');
      assert.equal(confirmWithoutKey.status, 400);
      assertError(confirmWithoutKey, 'VALIDATION_ERROR', 'Idempotency-Key');
    });
  });
}
