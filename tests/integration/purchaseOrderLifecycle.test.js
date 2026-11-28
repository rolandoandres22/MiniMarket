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
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { SessionModel } from '../../src/models/session.model.js';

const DB_NAME = 'minimarket_test_08_po_lifecycle';
const withMongo = purchaseOrderDbAvailable(DB_NAME) ? describe : describe.skip;
const BASE = '/api/purchase-orders';
const MISSING_ID = '507f1f77bcf86cd799439999';

async function login(role) {
  const email = `${role}@purchaseorders-lifecycle.test`;
  const user = await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200, JSON.stringify(response.body));

  const cookies = cookiesFrom(response);
  const csrf = cookies['XSRF-TOKEN'];
  assert.equal(typeof csrf, 'string');
  return {
    id: String(user._id),
    csrf,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': csrf
    },
    cookieOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function productData({ name, barcode, stock, categoryId, supplierId }) {
  return {
    name,
    description: '',
    barcode,
    stock,
    minStock: 0,
    categoryId,
    suppliers: [supplierId],
    primarySupplier: supplierId,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1000,
    isActive: true
  };
}

function assertEnvelope(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error.code, code, JSON.stringify(response.body));
  assert.ok(Array.isArray(response.body.error.details));
}

withMongo('Cierre y cancelación HTTP de 08 con MongoDB aislado', () => {
  let admin;
  let seller;
  let seeded;

  before(async () => {
    assert.equal(await connectPurchaseOrderDb(DB_NAME), true);
  });

  beforeEach(async () => {
    await resetPurchaseOrderData();
    seeded = {};
    seeded.category = await CategoryModel.create({ name: 'Ciclo P6', isActive: true });
    seeded.supplier = await SupplierModel.create({ businessName: 'Proveedor P6', isActive: true });
    const stamp = `${Date.now()}${Math.round(Math.random() * 1e6)}`;
    const products = await ProductModel.create([
      productData({
        name: `Producto A ${stamp}`,
        barcode: `P6-A-${stamp}`,
        stock: 5,
        categoryId: seeded.category._id,
        supplierId: seeded.supplier._id
      }),
      productData({
        name: `Producto B ${stamp}`,
        barcode: `P6-B-${stamp}`,
        stock: 3,
        categoryId: seeded.category._id,
        supplierId: seeded.supplier._id
      })
    ]);
    [seeded.a, seeded.b] = products;
    admin = await login('admin');
    seller = await login('seller');
  });

  after(async () => {
    await disconnectTestDb();
  });

  function post(path, session, payload) {
    return request(buildAuthApp()).post(`${BASE}${path}`).set(session.auth).send(payload);
  }

  function patch(path, session, payload) {
    return request(buildAuthApp()).patch(`${BASE}${path}`).set(session.auth).send(payload);
  }

  function closeOrder(orderId, session = admin, body = { reason: 'Cierre administrativo' }) {
    return patch(`/${orderId}/close`, session, body);
  }

  function cancelOrder(orderId, session = admin, body = {}) {
    return patch(`/${orderId}/cancel`, session, body);
  }

  function receive(orderId, key, body, session = admin) {
    return request(buildAuthApp())
      .post(`${BASE}/${orderId}/receipts`)
      .set(session.auth)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function receiptBody(productId, quantity) {
    return { items: [{ productId: String(productId), quantity }] };
  }

  async function createDraft(items) {
    const response = await post('/', admin, {
      supplierId: String(seeded.supplier._id),
      items: items.map(({ id, quantity }) => ({ productId: String(id), quantity }))
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body;
  }

  async function createPending(items) {
    const draft = await createDraft(items);
    const confirmed = await patch(`/${draft.id}/confirm`, admin);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    return confirmed.body;
  }

  async function snapshot() {
    return {
      stockA: (await ProductModel.findById(seeded.a._id).lean()).stock,
      stockB: (await ProductModel.findById(seeded.b._id).lean()).stock,
      movements: await StockMovementModel.countDocuments({}),
      receipts: await IdempotencyRecordModel.countDocuments({}),
      counter: await CounterModel.countDocuments({}),
      sales: await SaleModel.countDocuments({})
    };
  }

  function assertNoCommercialWrites(before, after) {
    assert.deepEqual(after, before);
  }

  test('LIFE-HTTP-01: cierre sin recepciones produce none y bloquea recepciones posteriores', async () => {
    const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
    const before = await snapshot();

    const closed = await closeOrder(order.id);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.status, 'received');
    assert.equal(closed.body.closureOutcome, 'none');
    assert.equal(closed.body.closureReason, 'Cierre administrativo');
    assert.equal(closed.body.closedBy, admin.id);
    assert.ok(closed.body.closedAt);
    assert.equal(closed.body.version, order.version + 1);
    assert.equal(closed.body.orderNumber, order.orderNumber);
    assert.equal(closed.body.items[0].ordered, 10);
    assert.equal(closed.body.items[0].received, 0);
    assert.deepEqual(closed.body.receipts, []);
    assertNoCommercialWrites(before, await snapshot());

    const late = await receive(order.id, 'p6-late-none', receiptBody(seeded.a._id, 1));
    assertEnvelope(late, 409, 'CONFLICT');
    assertNoCommercialWrites(before, await snapshot());
  });

  test('LIFE-HTTP-02: cierre parcialmente recibido produce short y conserva historial', async () => {
    const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
    const received = await receive(order.id, 'p6-partial', receiptBody(seeded.a._id, 4));
    assert.equal(received.status, 201, JSON.stringify(received.body));
    const before = await snapshot();

    const closed = await closeOrder(order.id, admin, { reason: 'Cierre con faltante' });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.closureOutcome, 'short');
    assert.equal(closed.body.items[0].ordered, 10);
    assert.equal(closed.body.items[0].received, 4);
    assert.equal(closed.body.receipts.length, 1);
    assertNoCommercialWrites(before, await snapshot());
  });

  test('LIFE-HTTP-03: cierre completo produce complete', async () => {
    const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
    await receive(order.id, 'p6-complete', receiptBody(seeded.a._id, 10));
    const closed = await closeOrder(order.id);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.closureOutcome, 'complete');
  });

  test('LIFE-HTTP-04: excedente en A no compensa faltante en B', async () => {
    const order = await createPending([
      { id: seeded.a._id, quantity: 10 },
      { id: seeded.b._id, quantity: 10 }
    ]);
    await receive(order.id, 'p6-excess-a', receiptBody(seeded.a._id, 15));
    await receive(order.id, 'p6-short-b', receiptBody(seeded.b._id, 5));

    const closed = await closeOrder(order.id);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.closureOutcome, 'short');
    assert.deepEqual(
      closed.body.items.map((item) => [item.ordered, item.received, item.pending]),
      [[10, 15, 0], [10, 5, 5]]
    );
  });

  test('LIFE-HTTP-05: excedentes en todos los productos producen complete', async () => {
    const order = await createPending([
      { id: seeded.a._id, quantity: 10 },
      { id: seeded.b._id, quantity: 10 }
    ]);
    await receive(order.id, 'p6-excess-a2', receiptBody(seeded.a._id, 12));
    await receive(order.id, 'p6-excess-b2', receiptBody(seeded.b._id, 11));

    const closed = await closeOrder(order.id);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.closureOutcome, 'complete');
  });

  test('LIFE-HTTP-06: cierre de draft, repetido y de cancelado responde 409', async () => {
    const draft = await createDraft([{ id: seeded.a._id, quantity: 3 }]);
    assertEnvelope(await closeOrder(draft.id), 409, 'CONFLICT');

    const pending = await createPending([{ id: seeded.a._id, quantity: 3 }]);
    assert.equal((await closeOrder(pending.id)).status, 200);
    assertEnvelope(await closeOrder(pending.id), 409, 'CONFLICT');

    const cancelled = await createPending([{ id: seeded.a._id, quantity: 3 }]);
    assert.equal((await cancelOrder(cancelled.id)).status, 200);
    assertEnvelope(await closeOrder(cancelled.id), 409, 'CONFLICT');
  });

  test('LIFE-HTTP-07: cancelación de draft registra motivo, usuario y fecha sin efectos comerciales', async () => {
    const draft = await createDraft([{ id: seeded.a._id, quantity: 4 }]);
    const before = await snapshot();

    const cancelled = await cancelOrder(draft.id, admin, { reason: 'Pedido erróneo' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.status, 'cancelled');
    assert.equal(cancelled.body.cancelledBy, admin.id);
    assert.ok(cancelled.body.cancelledAt);
    assert.equal(cancelled.body.cancellationReason, 'Pedido erróneo');
    assert.equal(cancelled.body.version, draft.version + 1);
    assert.equal(cancelled.body.orderNumber, draft.orderNumber);
    assertNoCommercialWrites(before, await snapshot());
  });

  test('LIFE-HTTP-08: cancelación de pending sin recepciones conserva identidad y número', async () => {
    const order = await createPending([{ id: seeded.a._id, quantity: 6 }]);
    const before = await snapshot();

    const cancelled = await cancelOrder(order.id);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.status, 'cancelled');
    assert.equal(cancelled.body.orderNumber, order.orderNumber);
    assert.equal(cancelled.body.items[0].ordered, 6);
    assert.equal(cancelled.body.items[0].received, 0);
    assert.equal(cancelled.body.version, order.version + 1);
    assertNoCommercialWrites(before, await snapshot());
  });

  test('LIFE-HTTP-09: cancelación con recepciones, acumulados, terminal o repetida responde 409', async () => {
    const withReceipt = await createPending([{ id: seeded.a._id, quantity: 5 }]);
    await receive(withReceipt.id, 'p6-cancel-receipt', receiptBody(seeded.a._id, 2));
    assertEnvelope(await cancelOrder(withReceipt.id), 409, 'CONFLICT');

    const withAccumulated = await createPending([{ id: seeded.a._id, quantity: 5 }]);
    await PurchaseOrderModel.updateOne(
      { _id: withAccumulated.id },
      { $set: { 'items.0.received': 3 } }
    );
    assertEnvelope(await cancelOrder(withAccumulated.id), 409, 'CONFLICT');

    const closed = await createPending([{ id: seeded.a._id, quantity: 5 }]);
    assert.equal((await closeOrder(closed.id)).status, 200);
    assertEnvelope(await cancelOrder(closed.id), 409, 'CONFLICT');

    const cancelled = await createPending([{ id: seeded.a._id, quantity: 5 }]);
    assert.equal((await cancelOrder(cancelled.id)).status, 200);
    assertEnvelope(await cancelOrder(cancelled.id), 409, 'CONFLICT');
  });

  test('LIFE-HTTP-10: seller, anónimo, sesión revocada e inactivo son rechazados', async () => {
    const pending = await createPending([{ id: seeded.a._id, quantity: 2 }]);

    assertEnvelope(await closeOrder(pending.id, seller), 403, 'FORBIDDEN');
    assertEnvelope(await cancelOrder(pending.id, seller), 403, 'FORBIDDEN');
    assertEnvelope(
      await request(buildAuthApp()).patch(`${BASE}/${pending.id}/close`).send({ reason: 'x' }),
      401,
      'UNAUTHORIZED'
    );

    await SessionModel.updateMany({ userId: admin.id }, { $set: { revokedAt: new Date() } });
    assertEnvelope(await closeOrder(pending.id), 401, 'UNAUTHORIZED');
    assertEnvelope(await cancelOrder(pending.id), 401, 'UNAUTHORIZED');
  });

  test('LIFE-HTTP-11: CSRF ausente o inválido responde 403', async () => {
    const pending = await createPending([{ id: seeded.a._id, quantity: 2 }]);
    const noCsrf = await request(buildAuthApp())
      .patch(`${BASE}/${pending.id}/close`)
      .set(admin.cookieOnly)
      .send({ reason: 'Sin CSRF' });
    assertEnvelope(noCsrf, 403, 'FORBIDDEN');

    const badCsrf = await request(buildAuthApp())
      .patch(`${BASE}/${pending.id}/cancel`)
      .set('Cookie', admin.auth.Cookie)
      .set('X-CSRF-Token', 'token-invalido')
      .send({});
    assertEnvelope(badCsrf, 403, 'FORBIDDEN');
  });

  test('LIFE-HTTP-12: ID inválido, pedido inexistente y DTO estricto responden ADR-008', async () => {
    const pending = await createPending([{ id: seeded.a._id, quantity: 2 }]);

    assertEnvelope(await closeOrder('no-es-un-id', admin), 400, 'VALIDATION_ERROR');
    assertEnvelope(await cancelOrder('no-es-un-id', admin), 400, 'VALIDATION_ERROR');
    assertEnvelope(await closeOrder(MISSING_ID), 404, 'NOT_FOUND');
    assertEnvelope(await cancelOrder(MISSING_ID), 404, 'NOT_FOUND');

    const invalidClose = [
      {},
      { reason: '   ' },
      { reason: 'Motivo', closureOutcome: 'short' },
      { reason: 'Motivo', status: 'received' },
      { reason: 'Motivo', closedBy: admin.id }
    ];
    for (const body of invalidClose) {
      assertEnvelope(await closeOrder(pending.id, admin, body), 400, 'VALIDATION_ERROR');
    }
    for (const body of [{ closureOutcome: 'none' }, { cancelledBy: admin.id }, { status: 'cancelled' }]) {
      assertEnvelope(await cancelOrder(pending.id, admin, body), 400, 'VALIDATION_ERROR');
    }

    const raw = await request(buildAuthApp())
      .patch(`${BASE}/${pending.id}/close`)
      .set(admin.auth)
      .set('content-type', 'application/json')
      .send(JSON.stringify({ reason: 'Motivo', extra: true }));
    assertEnvelope(raw, 400, 'VALIDATION_ERROR');
    assert.notEqual(raw.status, 422);
  });
});
