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
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';

const DB_NAME = 'minimarket_test_08_po_receipts_audit';
const withMongo = purchaseOrderDbAvailable(DB_NAME) ? describe : describe.skip;
const BASE = '/api/purchase-orders';

async function login(role) {
  const email = `${role}@purchaseorders-audit.test`;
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
    auth: { Cookie: cookieHeaders(cookies), 'X-CSRF-Token': csrf }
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

async function seed({ stock = 10 } = {}) {
  const stamp = `${Date.now()}${Math.round(Math.random() * 1e6)}`;
  const category = await CategoryModel.create({ name: `Auditoría ${stamp}`, isActive: true });
  const supplier = await SupplierModel.create({ businessName: `Proveedor ${stamp}`, isActive: true });
  const product = await ProductModel.create(productData({
    name: `Producto ${stamp}`,
    barcode: `AUDIT-${stamp}`,
    stock,
    categoryId: category._id,
    supplierId: supplier._id
  }));
  return { category, supplier, product };
}

withMongo('Auditoría HTTP de recepciones P5', () => {
  let admin;
  let seller;

  before(async () => {
    const connected = await connectPurchaseOrderDb(DB_NAME);
    if (!connected) return;
    await resetPurchaseOrderData();
  });

  beforeEach(async () => {
    await resetPurchaseOrderData();
    admin = await login('admin');
    seller = await login('seller');
  });

  after(async () => {
    await disconnectTestDb();
  });

  async function pendingOrder(data, quantities) {
    const created = await request(buildAuthApp())
      .post(BASE)
      .set(admin.auth)
      .send({
        supplierId: String(data.supplier._id),
        items: quantities.map((quantity) => ({ productId: String(data.product._id), quantity }))
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const confirmed = await request(buildAuthApp())
      .patch(`${BASE}/${created.body.id}/confirm`)
      .set(admin.auth);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    return confirmed.body;
  }

  function receive(orderId, session, key, body) {
    return request(buildAuthApp())
      .post(`${BASE}/${orderId}/receipts`)
      .set(session.auth)
      .set('Idempotency-Key', key)
      .send(body);
  }

  test('AUD-HTTP-01: replay tras otra recepción y con estado distinto preserva historial y stockRevision', async () => {
    const data = await seed();
    const order = await pendingOrder(data, [10]);
    const body = { items: [{ productId: String(data.product._id), quantity: 4 }] };
    const first = await receive(order.id, admin, 'aud-replay-a', body);
    assert.equal(first.status, 201, JSON.stringify(first.body));

    const second = await receive(order.id, admin, 'aud-replay-b', {
      items: [{ productId: String(data.product._id), quantity: 3 }]
    });
    assert.equal(second.status, 201, JSON.stringify(second.body));

    const beforeReplay = await ProductModel.findById(data.product._id).lean();
    const movementsBeforeReplay = await StockMovementModel.countDocuments({});

    await PurchaseOrderModel.updateOne({ _id: order.id }, { $set: { status: 'received' } });
    const replay = await receive(order.id, admin, 'aud-replay-a', body);
    assert.equal(replay.status, 201, JSON.stringify(replay.body));
    assert.deepEqual(replay.body, first.body);

    const persisted = await IdempotencyRecordModel.findOne({
      scope: `purchaseOrders.receipt:${admin.id}`,
      key: 'aud-replay-a'
    }).lean();
    assert.deepEqual(JSON.parse(JSON.stringify(persisted.resultBody)), replay.body);

    const afterReplay = await ProductModel.findById(data.product._id).lean();
    assert.equal(afterReplay.stock, beforeReplay.stock);
    assert.equal(afterReplay.stockRevision, beforeReplay.stockRevision);
    assert.equal(afterReplay.version, beforeReplay.version);
    assert.equal(afterReplay.priceRevision, beforeReplay.priceRevision);
    assert.equal(await StockMovementModel.countDocuments({}), movementsBeforeReplay);

    const reloaded = await PurchaseOrderModel.findById(order.id).lean();
    assert.equal(reloaded.receipts.length, 2);
    assert.equal(reloaded.items[0].received, 7);
  });

  test('AUD-HTTP-02: clave reutilizada en otro pedido y con otra carga responde 409 sin efectos', async () => {
    const firstData = await seed();
    const secondData = await seed();
    const firstOrder = await pendingOrder(firstData, [10]);
    const secondOrder = await pendingOrder(secondData, [10]);

    const first = await receive(firstOrder.id, admin, 'aud-shared-key', {
      items: [{ productId: String(firstData.product._id), quantity: 2 }]
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));

    const different = await receive(firstOrder.id, admin, 'aud-shared-key', {
      items: [{ productId: String(firstData.product._id), quantity: 3 }]
    });
    assert.equal(different.status, 409, JSON.stringify(different.body));

    const otherOrder = await receive(secondOrder.id, admin, 'aud-shared-key', {
      items: [{ productId: String(secondData.product._id), quantity: 2 }]
    });
    assert.equal(otherOrder.status, 409, JSON.stringify(otherOrder.body));

    assert.equal((await ProductModel.findById(firstData.product._id).lean()).stock, 12);
    assert.equal((await ProductModel.findById(secondData.product._id).lean()).stock, 10);
    assert.equal(await StockMovementModel.countDocuments({}), 1);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
  });

  test('AUD-HTTP-03: stock negativo y recepciones sucesivas encadenan previousStock/newStock', async () => {
    const data = await seed({ stock: -5 });
    const order = await pendingOrder(data, [10]);
    const first = await receive(order.id, admin, 'aud-neg-1', {
      items: [{ productId: String(data.product._id), quantity: 3 }]
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await receive(order.id, admin, 'aud-neg-2', {
      items: [{ productId: String(data.product._id), quantity: 5 }]
    });
    assert.equal(second.status, 201, JSON.stringify(second.body));

    const reloaded = await ProductModel.findById(data.product._id).lean();
    assert.equal(reloaded.stock, 3);
    const movements = await StockMovementModel.find({}).sort({ createdAt: 1 }).lean();
    assert.deepEqual(movements.map((movement) => [
      movement.previousStock, movement.newStock, movement.quantityChange
    ]), [[-5, -2, 3], [-2, 3, 5]]);
    const orderAfter = await PurchaseOrderModel.findById(order.id).lean();
    assert.equal(orderAfter.items[0].ordered, 10);
    assert.equal(orderAfter.items[0].received, 8);
    assert.equal(second.body.items[0].pending, 2);
  });

  test('AUD-HTTP-04: seller, CSRF ausente, Idempotency-Key ausente y DTO estricto son rechazados', async () => {
    const data = await seed();
    const order = await pendingOrder(data, [10]);
    const body = { items: [{ productId: String(data.product._id), quantity: 1 }] };

    const forbidden = await request(buildAuthApp())
      .post(`${BASE}/${order.id}/receipts`)
      .set(seller.auth)
      .set('Idempotency-Key', 'aud-seller')
      .send(body);
    assert.equal(forbidden.status, 403, JSON.stringify(forbidden.body));

    const noCsrf = await request(buildAuthApp())
      .post(`${BASE}/${order.id}/receipts`)
      .set('Cookie', admin.auth.Cookie)
      .set('Idempotency-Key', 'aud-no-csrf')
      .send(body);
    assert.equal(noCsrf.status, 403, JSON.stringify(noCsrf.body));

    const noKey = await request(buildAuthApp())
      .post(`${BASE}/${order.id}/receipts`)
      .set(admin.auth)
      .send(body);
    assert.equal(noKey.status, 400, JSON.stringify(noKey.body));

    const strict = await request(buildAuthApp())
      .post(`${BASE}/${order.id}/receipts`)
      .set(admin.auth)
      .set('Idempotency-Key', 'aud-strict')
      .set('content-type', 'application/json')
      .send(JSON.stringify({
        items: [{ productId: String(data.product._id), quantity: 1, extra: true }]
      }));
    assert.equal(strict.status, 400, JSON.stringify(strict.body));

    assert.equal(await StockMovementModel.countDocuments({}), 0);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
  });

  async function assertTerminalReceiptWithoutEffects(order, productId, terminalStatus, key) {
    await PurchaseOrderModel.updateOne(
      { _id: order.id },
      { $set: { status: terminalStatus } }
    );

    const before = await ProductModel.findById(productId).lean();
    const persistedBefore = await PurchaseOrderModel.findById(order.id).lean();
    const movementsBefore = await StockMovementModel.countDocuments({});
    const recordsBefore = await IdempotencyRecordModel.countDocuments({});

    const response = await receive(order.id, admin, key, {
      items: [{ productId, quantity: 1 }]
    });
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error.code, 'CONFLICT');

    const after = await ProductModel.findById(productId).lean();
    assert.equal(after.stock, before.stock);
    assert.equal(after.stockRevision, before.stockRevision);
    assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);

    const persistedAfter = await PurchaseOrderModel.findById(order.id).lean();
    assert.equal(persistedAfter.receipts.length, persistedBefore.receipts.length);
    assert.equal(persistedAfter.items[0].received, persistedBefore.items[0].received);
    assert.equal(persistedAfter.version, persistedBefore.version);
    assert.equal(await IdempotencyRecordModel.countDocuments({}), recordsBefore);
    assert.equal(await IdempotencyRecordModel.countDocuments({ key }), 0);
  }

  test('AUD-HTTP-05: recepción sobre pedido received responde 409 sin efectos', async () => {
    const data = await seed();
    const order = await pendingOrder(data, [10]);
    await assertTerminalReceiptWithoutEffects(
      order, String(data.product._id), 'received', 'aud-terminal-received'
    );
  });

  test('AUD-HTTP-06: recepción sobre pedido cancelled responde 409 sin efectos', async () => {
    const data = await seed();
    const order = await pendingOrder(data, [10]);
    await assertTerminalReceiptWithoutEffects(
      order, String(data.product._id), 'cancelled', 'aud-terminal-cancelled'
    );
  });
});
