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
  testMongoUri,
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
import { UserModel } from '../../src/models/user.model.js';
import { readGeneratedPdf } from '../helpers/ticketPdfText.js';
import { MM_TO_PT } from '../../src/utils/ticketGeometry.js';
import { CANCELLED_LABEL, TICKET_LEGEND } from '../../src/utils/ticketText.js';

const DB_NAME = 'minimarket_test_07_tickets';
const AVAILABLE = salePreviewDbAvailable(DB_NAME);
const PRODUCT_ID = '507f1f77bcf86cd799439012';
const MISSING_ID = '507f1f77bcf86cd799439099';
const CREATED_AT = new Date('2026-11-20T10:15:30.000Z');
const PATH = '/api/sales';

let userIndex = 0;

async function login(role) {
  userIndex += 1;
  const email = `${role}.ticket.${userIndex}@test.local`;
  await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const cookies = cookiesFrom(response);
  const claims = jwt.decode(cookies.minimarket_session);
  return {
    cookies,
    userId: claims.sub,
    jti: claims.jti,
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function saleSeed({ sellerId, saleNumber = 'S-000000000001', status = 'confirmed', overrides = {} } = {}) {
  const seed = {
    saleNumber,
    sellerId,
    items: [
      {
        productId: PRODUCT_ID,
        name: 'Leche entera histórica',
        barcode: 'LECHE-ANTIGUA',
        quantity: 2,
        unitPriceCents: 1250,
        subtotalCents: 2500
      }
    ],
    discount: { type: 'fixed', value: 250, amountCents: 250 },
    totalCents: 2250,
    paymentMethod: 'cash',
    status,
    businessSnapshot: {
      name: 'Comercio Histórico',
      address: 'Dirección de ayer 123',
      phone: '381-1111111',
      footer: 'Pie congelado'
    },
    confirmation: {
      previewFingerprint: 'fingerprint-secreto-no-publicar',
      priceRevisions: { [PRODUCT_ID]: 7 },
      stockRevisions: { [PRODUCT_ID]: 9 },
      acceptedNegativeStock: false,
      deficitFinalAtPreview: 0,
      incrementoDeficitAtPreview: 0
    },
    ...overrides
  };

  if (status === 'cancelled') {
    seed.cancellation = {
      userId: sellerId,
      at: new Date('2026-11-21T09:00:00.000Z'),
      reason: 'Motivo histórico de cancelación',
      deltas: [{ productId: PRODUCT_ID, quantity: 2 }]
    };
  }
  return seed;
}

async function seedSale(options) {
  const sale = await SaleModel.create(saleSeed(options));
  // Se fija el instante persistido sin depender del reloj ni de TZ.
  await SaleModel.collection.updateOne({ _id: sale._id }, { $set: { createdAt: CREATED_AT } });
  return sale;
}

async function seedDivergentCatalog() {
  const category = await CategoryModel.create({ name: 'Categoría vigente', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor vigente', isActive: true });
  await ProductModel.create({
    _id: PRODUCT_ID,
    name: 'Producto vigoroso actual',
    barcode: 'LECHE-NUEVA',
    description: '',
    categoryId: category._id,
    suppliers: [supplier._id],
    primarySupplier: supplier._id,
    pricingMode: 'MANUAL',
    salePriceCents: 99900,
    stock: 100,
    minStock: 0,
    isActive: true
  });
  await BusinessSettingsModel.create({
    _id: BUSINESS_SETTINGS_ID,
    name: 'Comercio vigoroso actual',
    address: 'Dirección nueva 999',
    phone: '381-9999999',
    footer: 'Pie vigente distinto'
  });
}

function getTicket(app, id, headers = {}) {
  return request(app)
    .get(`${PATH}/${id}/ticket`)
    .set(headers)
    .buffer(true)
    .parse((res, callback) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        if ((res.headers['content-type'] ?? '').includes('application/json')) {
          try {
            callback(null, JSON.parse(buffer.toString('utf8')));
            return;
          } catch {
            // Se entrega el buffer para que la aserción falle con claridad.
          }
        }
        callback(null, buffer);
      });
    });
}

async function parsePdf(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.headers['content-type'].split(';')[0], 'application/pdf');
  assert.ok(Buffer.isBuffer(response.body));
  assert.equal(response.body.subarray(0, 5).toString('latin1'), '%PDF-');
  return readGeneratedPdf(response.body);
}

function instrumentWrites() {
  const methods = [
    'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate',
    'findByIdAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete',
    'deleteOne', 'deleteMany', 'bulkWrite'
  ];
  const models = [
    ProductModel, SaleModel, CounterModel, IdempotencyRecordModel,
    StockMovementModel, BusinessSettingsModel
  ];
  const calls = [];
  const originals = [];
  for (const model of models) {
    for (const method of methods) {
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
      for (const { model, method, original } of originals) model[method] = original;
    }
  };
}

function instrumentReads() {
  const methods = ['find', 'findOne', 'countDocuments', 'aggregate', 'distinct', 'exists'];
  const targets = [ProductModel, BusinessSettingsModel, UserModel];
  const calls = [];
  const originals = [];
  for (const model of targets) {
    for (const method of methods) {
      if (typeof model[method] !== 'function') continue;
      const original = model[method];
      originals.push({ model, method, original });
      model[method] = function instrumented(...args) {
        calls.push(`${model.modelName}.${method}`);
        return original.apply(this, args);
      };
    }
  }
  const saleOriginal = SaleModel.findOne;
  SaleModel.findOne = function instrumentedFindOne(...args) {
    calls.push('Sale.findOne');
    return saleOriginal.apply(this, args);
  };
  originals.push({ model: SaleModel, method: 'findOne', original: saleOriginal });
  return {
    calls,
    restore() {
      for (const { model, method, original } of originals) model[method] = original;
    }
  };
}

async function collectionState() {
  return {
    sales: await SaleModel.countDocuments({}),
    counters: await CounterModel.countDocuments({}),
    idempotency: await IdempotencyRecordModel.countDocuments({}),
    movements: await StockMovementModel.countDocuments({}),
    settings: await BusinessSettingsModel.countDocuments({}),
    products: await ProductModel.countDocuments({})
  };
}

if (!AVAILABLE) {
  test('integración HTTP de ticket omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('07-tickets I4: ticket HTTP sobre MongoDB aislado', () => {
    let connected = false;
    let admin;
    let seller;
    let otherSeller;
    let app;

    before(async () => {
      connected = await connectSalePreviewDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
      assert.equal(new URL(testMongoUri(DB_NAME)).pathname, `/${DB_NAME}`);
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetSalePreviewData();
      userIndex = 0;
      admin = await login('admin');
      seller = await login('seller');
      otherSeller = await login('seller');
      app = buildAuthApp();
    });

    test('I4.01: admin obtiene el ticket de una venta ajena', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { pages } = await parsePdf(await getTicket(app, sale.id, admin.readOnly));
      assert.equal(pages.length, 1);
    });

    test('I4.02: seller obtiene el ticket de su propia venta', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      await parsePdf(await getTicket(app, sale.id, seller.readOnly));
    });

    test('I4.03: seller recibe 403 en la venta de otro vendedor', async () => {
      const sale = await seedSale({ sellerId: otherSeller.userId });
      const response = await getTicket(app, sale.id, seller.readOnly);
      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'FORBIDDEN');
      assert.deepEqual(response.body.error.details, []);
    });

    test('I4.04: sin cookie JWT responde 401', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const response = await getTicket(app, sale.id);
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'UNAUTHORIZED');
    });

    test('I4.05: una sesión revocada responde 401', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      await SessionModel.updateOne({ jti: seller.jti }, { $set: { revokedAt: new Date() } });
      const response = await getTicket(app, sale.id, seller.readOnly);
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'UNAUTHORIZED');
    });

    test('I4.06: un id con formato inválido responde 400 con detalle saleId', async () => {
      const response = await getTicket(app, 'no-es-un-object-id', seller.readOnly);
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.equal(response.body.error.details[0].field, 'saleId');
    });

    test('I4.07: una venta inexistente responde 404', async () => {
      const response = await getTicket(app, MISSING_ID, seller.readOnly);
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, 'NOT_FOUND');
    });

    test('I4.08: una venta cancelada genera ticket 200 con CANCELADA', async () => {
      const sale = await seedSale({ sellerId: seller.userId, status: 'cancelled' });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.includes(CANCELLED_LABEL));
      assert.ok(allText.includes('Motivo histórico de cancelación'));
      assert.ok(allText.includes('$ 22,50'));
    });

    test('I4.09: el PDF es válido, de 58 mm y nunca A4', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { document, pages } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.equal(document.getPageCount(), pages.length);
      const expectedWidth = 58 * MM_TO_PT;
      for (const page of pages) {
        assert.ok(Math.abs(page.width - expectedWidth) < 0.01, `ancho ${page.width}`);
        assert.notEqual(Math.round(page.width), 595);
        assert.notEqual(Math.round(page.height), 842);
      }
    });

    test('I4.10: Content-Type y Content-Disposition son binarios y seguros', async () => {
      const sale = await seedSale({ sellerId: seller.userId, saleNumber: 'S-000000000042' });
      const response = await getTicket(app, sale.id, seller.readOnly);
      assert.equal(response.headers['content-type'].split(';')[0], 'application/pdf');
      assert.equal(
        response.headers['content-disposition'],
        'inline; filename="S-000000000042.pdf"'
      );
    });

    test('I4.11: un saleNumber no seguro usa el nombre ticket.pdf', async () => {
      const sale = await seedSale({ sellerId: seller.userId, saleNumber: '../ruta/secreto' });
      const response = await getTicket(app, sale.id, seller.readOnly);
      assert.equal(response.headers['content-disposition'], 'inline; filename="ticket.pdf"');
    });

    test('I4.12: el texto usa snapshots y no catálogo ni configuración vigente', async () => {
      await seedDivergentCatalog();
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));

      assert.ok(allText.includes('Leche entera histórica'));
      assert.ok(allText.includes('Comercio Histórico'));
      assert.ok(allText.includes('Dirección de ayer 123'));
      assert.ok(allText.includes('Pie congelado'));
      assert.ok(allText.includes('$ 22,50'));
      assert.equal(allText.includes('Producto vigoroso actual'), false);
      assert.equal(allText.includes('Comercio vigoroso actual'), false);
      assert.equal(allText.includes('Pie vigente distinto'), false);
    });

    test('I4.13: el PDF no publica campos técnicos ni de auditoría', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      for (const hidden of [
        'fingerprint-secreto-no-publicar', 'priceRevision', 'stockRevision', 'confirmation'
      ]) {
        assert.equal(allText.includes(hidden), false, `El PDF publica ${hidden}`);
      }
    });

    test('I4.14: la leyenda no fiscal está presente', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.includes(TICKET_LEGEND));
    });

    test('I4.15: los importes usan ARS con dos decimales', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.includes('$ 25,00'));
      assert.ok(allText.includes('$ 2,50'));
      assert.ok(allText.includes('$ 22,50'));
    });

    test('I4.16: la fecha se muestra en America/Argentina/Buenos_Aires', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.includes('20/11/2026 07:15:30'), allText);
    });

    test('I4.17: el medio de pago congelado aparece en el comprobante', async () => {
      const sale = await seedSale({
        sellerId: seller.userId,
        overrides: { paymentMethod: 'debit' }
      });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.toLowerCase().includes('débito') || allText.toLowerCase().includes('debito'));
    });

    test('I4.18: el descuento congelado aparece en el comprobante', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const { allText } = await parsePdf(await getTicket(app, sale.id, seller.readOnly));
      assert.ok(allText.toLowerCase().includes('descuento'));
      assert.ok(allText.includes('$ 2,50'));
    });

    test('I4.19: la consulta no altera colecciones ni invoca escrituras', async () => {
      await seedDivergentCatalog();
      const sale = await seedSale({ sellerId: seller.userId });
      const before = await collectionState();
      const spy = instrumentWrites();
      try {
        await parsePdf(await getTicket(app, sale.id, seller.readOnly));
        assert.deepEqual(await collectionState(), before);
        assert.deepEqual(spy.calls, []);
      } finally {
        spy.restore();
      }
    });

    test('I4.20: se consulta Sale una sola vez', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      const spy = instrumentReads();
      try {
        await parsePdf(await getTicket(app, sale.id, seller.readOnly));
        assert.equal(spy.calls.filter((call) => call === 'Sale.findOne').length, 1);
      } finally {
        spy.restore();
      }
    });

    test('I4.21: no se consultan Product, BusinessSettings ni User para el ticket', async () => {
      await seedDivergentCatalog();
      const sale = await seedSale({ sellerId: seller.userId });
      const spy = instrumentReads();
      try {
        await parsePdf(await getTicket(app, sale.id, seller.readOnly));
        const catalogCalls = spy.calls.filter(
          (call) => call.startsWith('Product.') || call.startsWith('BusinessSettings.')
        );
        const userCalls = spy.calls.filter((call) => call.startsWith('User.'));

        assert.deepEqual(catalogCalls, [], 'el ticket no consulta catálogo ni configuración vigente');
        // `authenticate` consulta User.findById, que Mongoose delega a
        // User.findOne. Esa es la única lectura legítima de User del flujo.
        assert.deepEqual(userCalls, ['User.findOne'], 'el ticket no consulta User');
        assert.equal(spy.calls.filter((call) => call === 'Sale.findOne').length, 1);
      } finally {
        spy.restore();
      }
    });

    test('I4.22: datos históricos incoherentes responden 500 sin detalles ni PDF', async () => {
      const sale = await seedSale({ sellerId: seller.userId });
      await SaleModel.collection.updateOne(
        { _id: sale._id },
        { $set: { totalCents: 999999 } }
      );
      const response = await getTicket(app, sale.id, seller.readOnly);

      assert.equal(response.status, 500);
      assert.equal(response.headers['content-type'].split(';')[0], 'application/json');
      assert.deepEqual(response.body, {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Error interno del servidor',
          details: []
        }
      });
      assert.equal(Buffer.isBuffer(response.body), false);
    });
  });
}
