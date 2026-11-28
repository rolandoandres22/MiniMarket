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
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import {
  connectSalePreviewDb,
  resetSalePreviewData,
  salePreviewDbAvailable
} from '../helpers/salePreviewTestDb.js';
import { readGeneratedPdf } from '../helpers/ticketPdfText.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { BusinessSettingsModel } from '../../src/models/businessSettings.model.js';
import { CANCELLED_LABEL, TICKET_LEGEND } from '../../src/utils/ticketText.js';

const DB_NAME = 'minimarket_test_07_tickets_history';
const AVAILABLE = salePreviewDbAvailable(DB_NAME);
const SALES_PATH = '/api/sales';
const PRODUCTS_PATH = '/api/products';
const SETTINGS_PATH = '/api/business-settings';

const ORIGINAL_SETTINGS = Object.freeze({
  name: 'MiniMarket Histórico',
  address: 'Av. Libertador 1234',
  phone: '381-4567890',
  footer: '¡Gracias por su compra!'
});

const CHANGED_SETTINGS = Object.freeze({
  name: 'Comercio Vigente Nuevo',
  address: 'Calle Nueva 9999',
  phone: '999-8888888',
  footer: 'Pie nuevo vigente'
});

const CHANGED_PRODUCT = Object.freeze({
  name: 'Producto vigente actual',
  barcode: 'VIGENTE-NUEVO',
  salePriceCents: 98765
});

const CANCELLATION_REASON = 'Arrepentimiento del cliente';

const WRITE_METHODS = Object.freeze([
  'create',
  'insertMany',
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findByIdAndUpdate',
  'findOneAndReplace',
  'replaceOne',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
  'bulkWrite'
]);

/** Implementación independiente del formateador de producción, para comparar el PDF contra Sale. */
function ars(cents) {
  const value = BigInt(cents);
  const pesos = (value / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${pesos},${(value % 100n).toString().padStart(2, '0')}`;
}

function argentinaDateTime(value) {
  const parts = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value])
  );
  return `${values.day}/${values.month}/${values.year} ${values.hour}:${values.minute}:${values.second}`;
}

async function login(role, suffix) {
  const email = `${role}.history.${suffix}@test.local`;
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
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': cookies['XSRF-TOKEN']
    },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

async function createProducts(app, seller) {
  const category = await CategoryModel.create({ name: 'Categoría histórica', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor histórico', isActive: true });

  async function create(payload) {
    const response = await request(app).post(PRODUCTS_PATH).set(seller.auth).send({
      description: '',
      categoryId: String(category._id),
      suppliers: [String(supplier._id)],
      primarySupplier: String(supplier._id),
      pricingMode: 'MANUAL',
      isActive: true,
      minStock: 0,
      ...payload
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body;
  }

  return Promise.all([
    create({
      name: 'Café Ñandú',
      barcode: 'CAFE-ANDU-001',
      salePriceCents: 1250,
      stock: 8
    }),
    create({
      name: 'Pan integral con semillas',
      barcode: 'PAN-001',
      salePriceCents: 600,
      stock: 10
    })
  ]);
}

async function createSettings(app, admin, values) {
  const response = await request(app).patch(SETTINGS_PATH).set(admin.auth).send(values);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

function previewDto(products) {
  return {
    items: [
      { productId: products[0].id, quantity: 2 },
      { productId: products[1].id, quantity: 3 }
    ],
    discount: { type: 'percentage', value: 10 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false
  };
}

async function confirmSale(app, seller, products, key) {
  const dto = previewDto(products);
  const preview = await request(app).post(`${SALES_PATH}/preview`).set(seller.auth).send(dto);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.ok(preview.body.revisionToken);

  const response = await request(app)
    .post(SALES_PATH)
    .set(seller.auth)
    .set('Idempotency-Key', key)
    .send({ ...dto, revisionToken: preview.body.revisionToken });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.status, 'confirmed');
  return response.body;
}

async function modifyCurrentData(app, seller, admin, product) {
  const changed = await request(app)
    .patch(`${PRODUCTS_PATH}/${product.id}`)
    .set(seller.auth)
    .send({
      expectedVersion: product.version,
      ...CHANGED_PRODUCT
    });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.name, CHANGED_PRODUCT.name);
  assert.equal(changed.body.barcode, CHANGED_PRODUCT.barcode);
  assert.equal(changed.body.salePriceCents, CHANGED_PRODUCT.salePriceCents);

  const settings = await createSettings(app, admin, CHANGED_SETTINGS);
  assert.equal(settings.name, CHANGED_SETTINGS.name);
  return { product: changed.body, settings };
}

function getTicket(app, id, headers) {
  return request(app)
    .get(`${SALES_PATH}/${id}/ticket`)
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
            // Se deja el buffer para que la aserción muestre la respuesta real.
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
  const pdf = await readGeneratedPdf(response.body);
  assert.ok(pdf.pages.length >= 1);
  assert.ok(pdf.pages.every((page) => Math.abs(page.width - 164.4094) < 1e-3));
  assert.ok(pdf.pages.every((page) => page.tokens.length > 0));
  return pdf;
}

function normalizeDocs(documents) {
  return documents
    .map((document) => JSON.parse(JSON.stringify(document)))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

async function persistedState() {
  const [sales, products, movements, counters, idempotency, settings] = await Promise.all([
    SaleModel.find({}).lean(),
    ProductModel.find({}).lean(),
    StockMovementModel.find({}).lean(),
    CounterModel.find({}).lean(),
    IdempotencyRecordModel.find({}).lean(),
    BusinessSettingsModel.find({}).lean()
  ]);

  return {
    sales: normalizeDocs(sales),
    products: normalizeDocs(products),
    movements: normalizeDocs(movements),
    counters: normalizeDocs(counters),
    idempotency: normalizeDocs(idempotency),
    settings: normalizeDocs(settings)
  };
}

function instrumentWrites() {
  const models = [
    SaleModel,
    ProductModel,
    StockMovementModel,
    CounterModel,
    IdempotencyRecordModel,
    BusinessSettingsModel
  ];
  const calls = [];
  const originals = [];

  for (const model of models) {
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

async function assertTicketIsReadOnly(app, id, seller, admin) {
  const before = await persistedState();
  const spy = instrumentWrites();
  try {
    const [sellerResponse, adminResponse] = await Promise.all([
      getTicket(app, id, seller.readOnly),
      getTicket(app, id, admin.readOnly)
    ]);
    assert.equal(sellerResponse.status, 200);
    assert.equal(adminResponse.status, 200);
    assert.deepEqual(await persistedState(), before, 'el ticket no debe alterar el estado persistido');
    assert.deepEqual(spy.calls, [], 'el ticket no debe invocar métodos de escritura');
    return await parsePdf(sellerResponse);
  } finally {
    spy.restore();
  }
}

function assertHistoricalContent(text, sale, products, settings) {
  assert.equal(sale.items.length, products.length);
  const productById = new Map(products.map((product) => [product.id, product]));
  sale.items.forEach((item) => {
    const original = productById.get(item.productId);
    assert.ok(original, 'la venta debe conservar el producto original en cada renglón');
    assert.equal(item.name, original.name, 'el snapshot conserva el nombre original');
    assert.equal(item.barcode, original.barcode, 'el snapshot conserva el barcode original');
    assert.equal(item.unitPriceCents, original.salePriceCents, 'el snapshot conserva el precio original');
    assert.ok(text.includes(item.name), `falta el nombre histórico ${item.name}`);
    assert.ok(
      text.includes(`${item.quantity} x ${ars(item.unitPriceCents)}`),
      `faltan cantidad y precio históricos de ${item.name}`
    );
    assert.ok(text.includes(ars(item.subtotalCents)), `falta el subtotal histórico de ${item.name}`);
  });

  const expectedBusiness = {
    name: settings.name,
    address: settings.address,
    phone: settings.phone,
    footer: settings.footer
  };
  assert.deepEqual(sale.businessSnapshot, expectedBusiness, 'el snapshot de comercio es el original');
  for (const value of [settings.name, settings.address, settings.phone, settings.footer]) {
    assert.ok(text.includes(value), `falta el dato histórico del comercio: ${value}`);
  }

  const subtotalCents = sale.items.reduce((sum, item) => sum + item.subtotalCents, 0);
  assert.ok(text.includes(`Número de venta: ${sale.saleNumber}`));
  assert.ok(text.includes(`Fecha: ${argentinaDateTime(sale.createdAt)}`));
  assert.ok(text.includes(ars(subtotalCents)), 'falta el subtotal de la venta');
  assert.ok(text.includes(`Descuento ${sale.discount.value}%:`), 'falta el descuento congelado');
  assert.ok(text.includes(ars(sale.discount.amountCents)), 'falta el importe de descuento');
  assert.ok(text.includes(ars(sale.totalCents)), 'falta el total congelado');
  assert.ok(text.includes('Medio de pago: Efectivo'));
  assert.ok(text.includes(TICKET_LEGEND));

  for (const value of [
    CHANGED_PRODUCT.name,
    CHANGED_PRODUCT.barcode,
    ars(CHANGED_PRODUCT.salePriceCents),
    CHANGED_SETTINGS.name,
    CHANGED_SETTINGS.address,
    CHANGED_SETTINGS.phone,
    CHANGED_SETTINGS.footer
  ]) {
    assert.equal(text.includes(value), false, `no debe aparecer el dato vigente ${value}`);
  }
}

if (!AVAILABLE) {
  test('integración R09-S03 omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('07-tickets I5: historicidad real R09-S03 sobre MongoDB aislado', () => {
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
    });

    test('I5.01: preview/confirmación reales, cambios vigentes y PDF histórico sin escrituras', async () => {
      const app = buildAuthApp();
      const admin = await login('admin', 'r09');
      const seller = await login('seller', 'r09');
      const products = await createProducts(app, seller);
      const settings = await createSettings(app, admin, ORIGINAL_SETTINGS);
      const sale = await confirmSale(app, seller, products, 'ticket-r09-s03-history');

      const currentSale = await request(app).get(`${SALES_PATH}/${sale.id}`).set(seller.readOnly);
      assert.equal(currentSale.status, 200, JSON.stringify(currentSale.body));
      assert.deepEqual(currentSale.body, sale, 'GET /api/sales/:id y confirmación devuelven la misma proyección');

      await modifyCurrentData(app, seller, admin, products[0]);
      const { allText } = await assertTicketIsReadOnly(app, sale.id, seller, admin);
      assertHistoricalContent(allText, sale, products, settings);
      assert.equal(allText.includes(CANCELLED_LABEL), false);
    });

    test('I5.02: cancelación real conserva el ticket histórico y no escribe al generarlo', async () => {
      const app = buildAuthApp();
      const admin = await login('admin', 'cancel');
      const seller = await login('seller', 'cancel');
      const products = await createProducts(app, seller);
      const settings = await createSettings(app, admin, ORIGINAL_SETTINGS);
      const sale = await confirmSale(app, seller, products, 'ticket-r09-s03-cancel');

      await modifyCurrentData(app, seller, admin, products[0]);
      const cancelled = await request(app)
        .patch(`${SALES_PATH}/${sale.id}/cancel`)
        .set(seller.auth)
        .send({ reason: CANCELLATION_REASON });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
      assert.equal(cancelled.body.status, 'cancelled');
      assert.equal(cancelled.body.cancellation.reason, CANCELLATION_REASON);

      const { allText } = await assertTicketIsReadOnly(app, sale.id, seller, admin);
      assertHistoricalContent(allText, sale, products, settings);
      assert.ok(allText.includes(CANCELLED_LABEL));
      assert.ok(allText.includes(`Motivo: ${CANCELLATION_REASON}`));
      assert.ok(
        allText.includes(`Fecha de cancelación: ${argentinaDateTime(cancelled.body.cancellation.at)}`)
      );
      assert.equal(allText.includes('-$ '), false, 'los importes no se invierten');
      for (const technical of ['userId', 'deltas', 'requestId', 'confirmation', 'previewFingerprint']) {
        assert.equal(allText.includes(technical), false, `no debe aparecer ${technical}`);
      }
    });
  });
}
