import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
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
  connectPurchaseOrderDb,
  purchaseOrderDbAvailable,
  resetPurchaseOrderData
} from '../helpers/purchaseOrderTestDb.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { PURCHASE_ORDER_NUMBER_COUNTER_KEY } from '../../src/utils/purchaseOrderNumber.js';

const DB_NAME = 'minimarket_test_08_purchase_orders';
const AVAILABLE = purchaseOrderDbAvailable(DB_NAME);
const CONCURRENCY_AVAILABLE = AVAILABLE;
const BASE = '/api/purchase-orders';
const MISSING_ID = '507f1f77bcf86cd799439999';

const WRITE_METHODS = [
  'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate',
  'findByIdAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne',
  'deleteMany', 'bulkWrite', 'save'
];

let seeded = {};

async function login(role) {
  const email = `${role}@purchaseorders.test`;
  await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200, JSON.stringify(response.body));

  const cookies = cookiesFrom(response);
  const csrf = cookies['XSRF-TOKEN'];
  assert.equal(typeof csrf, 'string');
  return {
    csrf,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': csrf
    },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function productData({ name, barcode, supplierIds, primary, stock, minStock, isActive = true }) {
  return {
    name,
    description: '',
    barcode,
    stock,
    minStock,
    categoryId: seeded.category._id,
    suppliers: supplierIds,
    primarySupplier: primary,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1000,
    isActive
  };
}

async function seed() {
  seeded = {};
  seeded.category = await CategoryModel.create({ name: 'Reposición P3', isActive: true });
  seeded.supplier = await SupplierModel.create({ businessName: 'Principal P3', isActive: true });
  seeded.alternative = await SupplierModel.create({ businessName: 'Alternativa P3', isActive: true });
  seeded.inactiveSupplier = await SupplierModel.create({
    businessName: 'Inactiva P3',
    isActive: false
  });

  const created = await ProductModel.create([
    productData({
      name: 'Leche reposición',
      barcode: 'PO-P3-LECHE',
      supplierIds: [seeded.supplier._id, seeded.alternative._id],
      primary: seeded.supplier._id,
      stock: -3,
      minStock: 10
    }),
    productData({
      name: 'Pan reposición',
      barcode: 'PO-P3-PAN',
      supplierIds: [seeded.alternative._id],
      primary: seeded.alternative._id,
      stock: 2,
      minStock: 10
    }),
    productData({
      name: 'Producto inactivo P3',
      barcode: 'PO-P3-INACTIVO',
      supplierIds: [seeded.supplier._id],
      primary: seeded.supplier._id,
      stock: 1,
      minStock: 5,
      isActive: false
    }),
    productData({
      name: 'Sin principal P3',
      barcode: 'PO-P3-SIN-PRINCIPAL',
      supplierIds: [seeded.inactiveSupplier._id, seeded.alternative._id],
      primary: seeded.inactiveSupplier._id,
      stock: 1,
      minStock: 5
    })
  ]);
  [seeded.low, seeded.alternativeOnly, seeded.inactive, seeded.inactivePrimary] = created;

  await PurchaseOrderModel.create({
    orderNumber: 900,
    supplierId: seeded.supplier._id,
    status: 'pending',
    items: [{ productId: seeded.low._id, ordered: 5, received: 0 }],
    createdBy: (await createTestUser({ email: 'seed@purchaseorders.test', role: 'admin' }))._id,
    version: 1
  });

  seeded.admin = await login('admin');
  seeded.seller = await login('seller');
}

function body(overrides = {}) {
  return {
    supplierId: String(seeded.supplier._id),
    items: [{ productId: String(seeded.low._id), quantity: 3 }],
    ...overrides
  };
}

function post(path, session, payload) {
  return request(buildAuthApp())
    .post(`${BASE}${path}`)
    .set(session.auth)
    .send(payload);
}

function patch(path, session, payload) {
  return request(buildAuthApp())
    .patch(`${BASE}${path}`)
    .set(session.auth)
    .send(payload);
}

function get(path, session) {
  return request(buildAuthApp())
    .get(`${BASE}${path}`)
    .set(session.readOnly);
}

function instrumentWrites() {
  const calls = [];
  const originals = [];
  for (const model of [ProductModel, CounterModel, PurchaseOrderModel, StockMovementModel, SaleModel]) {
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

if (!AVAILABLE) {
  test('P3 MongoDB aislado omitido: requiere MONGODB_URI', { skip: true }, () => {});
} else {
  before(async () => {
    assert.equal(await connectPurchaseOrderDb(DB_NAME), true);
  });

  after(async () => {
    await disconnectTestDb();
  });

  beforeEach(async () => {
    await resetPurchaseOrderData();
    await seed();
  });

  describe('08-pedidos P3: HTTP real sobre MongoDB aislado', () => {
    test('P3-01/31/32/34/36: sugerencias con stock negativo, pending aparte y sin escrituras', async () => {
      const writes = instrumentWrites();
      try {
        const response = await get('/suggestions', seeded.admin);
        assert.equal(response.status, 200, JSON.stringify(response.body));

        const row = response.body
          .flatMap((group) => group.items)
          .find((item) => item.productId === String(seeded.low._id));
        assert.ok(row);
        assert.equal(row.stock, -3);
        assert.equal(row.faltante, 13);
        assert.equal(row.pendingInOrder, 5);

        const warningRow = response.body
          .flatMap((group) => group.items)
          .find((item) => item.productId === String(seeded.inactivePrimary._id));
        assert.equal(warningRow.primarySupplierInactive, true);
        assert.match(warningRow.warning, /inactivo/i);
      } finally {
        writes.restore();
      }
      assert.deepEqual(writes.calls, []);
    });

    test('P3-02/03/04/05: seller 403, anónimo 401 y GET sin CSRF', async () => {
      for (const path of ['/suggestions', '/', `/${seeded.low._id}`]) {
        const seller = await request(buildAuthApp()).get(`${BASE}${path}`).set(seeded.seller.readOnly);
        assert.equal(seller.status, 403);
        assert.equal(seller.body.error.code, 'FORBIDDEN');

        const anonymous = await request(buildAuthApp()).get(`${BASE}${path}`);
        assert.equal(anonymous.status, 401);
        assert.equal(anonymous.body.error.code, 'UNAUTHORIZED');
      }

      assert.equal((await get('/suggestions', seeded.admin)).status, 200);
      assert.equal((await get('/', seeded.admin)).status, 200);
      assert.equal((await get(`/${seeded.low._id}`, seeded.admin)).status, 404);
    });

    test('P3-06/08/19/37/38: creación válida, numeración separada y sin stock ni movimientos', async () => {
      const noCsrf = await request(buildAuthApp())
        .post(`${BASE}/`)
        .set('Cookie', seeded.admin.auth.Cookie)
        .send(body());
      assert.equal(noCsrf.status, 403);

      const stockBefore = seeded.low.stock;
      const response = await post('/', seeded.admin, body());
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.status, 'draft');
      assert.equal(response.body.orderNumber, 1);
      assert.equal(response.body.items[0].pending, 3);
      assert.equal(Object.hasOwn(response.body, 'idempotencyKey'), false);

      const counter = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
      assert.equal(counter.sequence, 1);
      assert.equal(await CounterModel.countDocuments({ key: 'saleNumber' }), 0);

      const product = await ProductModel.findById(seeded.low._id).lean();
      assert.equal(product.stock, stockBefore);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });

    test('P3-09/10/12/13/14/15/16/17/20: rechazos sin pedido persistido', async () => {
      const before = await PurchaseOrderModel.countDocuments({});
      const cases = [
        [404, 'NOT_FOUND', body({ supplierId: MISSING_ID })],
        [400, 'VALIDATION_ERROR', body({ supplierId: String(seeded.inactiveSupplier._id) })],
        [400, 'VALIDATION_ERROR', body({
          supplierId: String(seeded.supplier._id),
          items: [{ productId: String(seeded.alternativeOnly._id), quantity: 1 }]
        })],
        [404, 'NOT_FOUND', body({ items: [{ productId: MISSING_ID, quantity: 1 }] })],
        [400, 'VALIDATION_ERROR', body({ items: [{ productId: String(seeded.inactive._id), quantity: 1 }] })],
        [400, 'VALIDATION_ERROR', body({ items: [{ productId: String(seeded.low._id), quantity: 0 }] })],
        [400, 'VALIDATION_ERROR', body({ items: [
          { productId: String(seeded.low._id), quantity: 1 },
          { productId: String(seeded.low._id), quantity: 2 }
        ] })],
        [400, 'VALIDATION_ERROR', body({ status: 'pending', orderNumber: 55, version: 9 })]
      ];

      for (const [status, code, payload] of cases) {
        const response = await post('/', seeded.admin, payload);
        assert.equal(response.status, status, JSON.stringify(response.body));
        assert.equal(response.body.error.code, code);
      }
      assert.equal(await PurchaseOrderModel.countDocuments({}), before);
      assert.equal(await CounterModel.countDocuments({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }), 1);
      assert.equal((await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean()).sequence, 0);
    });

    test('P3-11: proveedor alternativo activo asociado se elige manualmente', async () => {
      const response = await post('/', seeded.admin, body({
        supplierId: String(seeded.alternative._id),
        items: [{ productId: String(seeded.alternativeOnly._id), quantity: 2 }]
      }));
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.supplierId, String(seeded.alternative._id));
    });

    test('P3-22/23/26/27/28/29/30: listado, detalle y edición de draft', async () => {
      const created = await post('/', seeded.admin, body());
      assert.equal(created.status, 201);
      const id = created.body.id;

      const list = await get(`/?status=draft&supplierId=${seeded.supplier._id}`, seeded.admin);
      assert.equal(list.status, 200);
      assert.ok(list.body.some((order) => order.id === id));

      const detail = await get(`/${id}`, seeded.admin);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.version, 1);

      const edited = await patch(`/${id}`, seeded.admin, {
        ...body({ items: [{ productId: String(seeded.low._id), quantity: 8 }] }),
        version: 1
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.version, 2);
      assert.equal(edited.body.items[0].ordered, 8);

      const stale = await patch(`/${id}`, seeded.admin, { ...body(), version: 1 });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error.code, 'CONFLICT');

      const noop = await patch(`/${id}`, seeded.admin, {
        ...body({ items: [{ productId: String(seeded.low._id), quantity: 8 }] }),
        version: 2
      });
      assert.equal(noop.status, 200);
      assert.equal(noop.body.version, 2);

      await PurchaseOrderModel.updateOne({ _id: id }, { $set: { status: 'pending' } });
      const pending = await patch(`/${id}`, seeded.admin, {
        ...body({ items: [{ productId: String(seeded.low._id), quantity: 3 }] }),
        version: 2
      });
      assert.equal(pending.status, 200, JSON.stringify(pending.body));
      assert.equal(pending.body.version, 3);
      assert.equal(pending.body.status, 'pending');

      await PurchaseOrderModel.updateOne(
        { _id: id },
        { $push: { receipts: {
          idempotencyKey: 'receipt-edicion-p4',
          createdBy: seeded.category._id,
          originRef: 'purchaseOrders.test:p4',
          lines: [{ productId: seeded.low._id, quantity: 1 }]
        } } }
      );
      const withReceipt = await patch(`/${id}`, seeded.admin, { ...body(), version: 3 });
      assert.equal(withReceipt.status, 409);
      assert.match(withReceipt.body.error.message, /recepciones/i);

      await PurchaseOrderModel.updateOne({ _id: id }, { $set: { status: 'cancelled' } });
      const terminal = await patch(`/${id}`, seeded.admin, { ...body(), version: 3 });
      assert.equal(terminal.status, 409);

      const counter = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
      assert.equal(counter.sequence, 1);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });

    test('P3-24/25: ID inexistente y malformado', async () => {
      const missing = await get(`/${MISSING_ID}`, seeded.admin);
      assert.equal(missing.status, 404);
      const malformed = await get('/no-es-object-id', seeded.admin);
      assert.equal(malformed.status, 400);
    });

    if (!CONCURRENCY_AVAILABLE) {
      test('P3-21 concurrencia transaccional real omitida: requiere MONGODB_URI', { skip: true }, () => {});
    } else {
      test('P3-21: concurrencia real de numeración sobre base aislada', async () => {
        const total = 5;
        const responses = await Promise.all(
          Array.from({ length: total }, () => post('/', seeded.admin, body()))
        );
        assert.ok(responses.every((response) => response.status === 201));
        const numbers = responses.map((response) => response.body.orderNumber);
        assert.equal(new Set(numbers).size, total);

        const counter = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
        assert.equal(counter.sequence, total);
        assert.equal(await PurchaseOrderModel.countDocuments({ status: 'draft' }), total);
      });
    }
  });
}
