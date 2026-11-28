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
import { PURCHASE_ORDER_NUMBER_COUNTER_KEY } from '../../src/utils/purchaseOrderNumber.js';

const DB_NAME = 'minimarket_test_08_po_receipts';
const AVAILABLE = purchaseOrderDbAvailable(DB_NAME);
const RACES_ENABLED = process.env.PURCHASE_ORDER_RECEIPT_RACE_TESTS === '1';
const BASE = '/api/purchase-orders';
const MISSING_ID = '507f1f77bcf86cd799439999';

let seeded = {};

async function login(role) {
  const email = `${role}@purchaseorders-receipts.test`;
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
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function productData({ name, barcode, stock, isActive = true }) {
  return {
    name,
    description: '',
    barcode,
    stock,
    minStock: 10,
    categoryId: seeded.category._id,
    suppliers: [seeded.supplier._id],
    primarySupplier: seeded.supplier._id,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1000,
    isActive
  };
}

async function seed() {
  seeded = {};
  seeded.category = await CategoryModel.create({ name: 'Reposición P5', isActive: true });
  seeded.supplier = await SupplierModel.create({ businessName: 'Proveedor P5', isActive: true });

  const created = await ProductModel.create([
    productData({ name: 'Producto A P5', barcode: 'PO-P5-A', stock: 5 }),
    productData({ name: 'Producto B P5', barcode: 'PO-P5-B', stock: 2 }),
    productData({ name: 'Inactivo P5', barcode: 'PO-P5-INACTIVO', stock: 1, isActive: false })
  ]);
  [seeded.a, seeded.b, seeded.inactive] = created;

  seeded.admin = await login('admin');
  seeded.seller = await login('seller');
}

function post(path, session, payload) {
  return request(buildAuthApp()).post(`${BASE}${path}`).set(session.auth).send(payload);
}

function patch(path, session, payload) {
  return request(buildAuthApp()).patch(`${BASE}${path}`).set(session.auth).send(payload);
}

async function createPending(items, supplierId = String(seeded.supplier._id)) {
  const draft = await post('/', seeded.admin, {
    supplierId,
    items: items.map(({ id, quantity }) => ({ productId: String(id), quantity }))
  });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));

  const pending = await patch(`/${draft.body.id}/confirm`, seeded.admin);
  assert.equal(pending.status, 200, JSON.stringify(pending.body));
  assert.equal(pending.body.status, 'pending');
  return pending.body;
}

function receive(orderId, key, body, session = seeded.admin) {
  return request(buildAuthApp())
    .post(`${BASE}/${orderId}/receipts`)
    .set(session.auth)
    .set('Idempotency-Key', key)
    .send(body);
}

function receiptBody(id, quantity, note) {
  return {
    items: [{ productId: String(id), quantity }],
    ...(note === undefined ? {} : { note })
  };
}

async function stockOf(productId) {
  const product = await ProductModel.findById(productId).lean();
  return product.stock;
}

async function movementsOf(productId) {
  return StockMovementModel.find({ productId: String(productId) }).sort({ createdAt: 1 }).lean();
}

async function orderOf(orderId) {
  return PurchaseOrderModel.findById(orderId).lean();
}

function assertEnvelope(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
  assert.equal(Object.hasOwn(response.body.error, 'Idempotency-Key'), false);
}

/** Barrera de sincronización real: no simula errores ni sustituye MongoDB. */
function barrier(size, timeoutMs = 10000) {
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(release, timeoutMs);
  timer.unref?.();
  let arrived = 0;

  return async function arrive() {
    arrived += 1;
    if (arrived >= size) {
      clearTimeout(timer);
      release();
    }
    await ready;
  };
}

function withOrderWriteBarrier(work) {
  const original = PurchaseOrderModel.updateOne;
  const arrive = barrier(2);
  let armed = 0;

  PurchaseOrderModel.updateOne = function fencedUpdate(filter, update, options) {
    if (update?.$push?.receipts && armed < 2) {
      armed += 1;
      const model = this;
      return (async () => {
        await arrive();
        return original.call(model, filter, update, options);
      })();
    }
    return original.call(this, filter, update, options);
  };

  return work().finally(() => {
    PurchaseOrderModel.updateOne = original;
  });
}

function withIdempotencyClaimBarrier(work) {
  const original = IdempotencyRecordModel.create;
  const arrive = barrier(2);
  let armed = 0;

  IdempotencyRecordModel.create = function fencedCreate(docs, options) {
    if (docs?.[0]?.scope?.startsWith('purchaseOrders.receipt:') && armed < 2) {
      armed += 1;
      const model = this;
      return (async () => {
        await arrive();
        return original.call(model, docs, options);
      })();
    }
    return original.call(this, docs, options);
  };

  return work().finally(() => {
    IdempotencyRecordModel.create = original;
  });
}

function withProductStockBarrier(work) {
  const original = ProductModel.findOneAndUpdate;
  const arrive = barrier(2);
  let armed = 0;

  ProductModel.findOneAndUpdate = function fencedUpdate(filter, update, options) {
    if (update?.$inc?.stock && armed < 2) {
      armed += 1;
      const model = this;
      return (async () => {
        await arrive();
        return original.call(model, filter, update, options);
      })();
    }
    return original.call(this, filter, update, options);
  };

  return work().finally(() => {
    ProductModel.findOneAndUpdate = original;
  });
}

if (!AVAILABLE) {
  test('P5 MongoDB aislado omitido: requiere MONGODB_URI', { skip: true }, () => {});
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

  describe('08-pedidos P5: HTTP real sobre MongoDB aislado', () => {
    test('P5-H01: pedido 20 recibido 25 conserva cantidades, suma 25 de stock y audita el movimiento', async () => {
      const beforeStock = await stockOf(seeded.a._id);
      const order = await createPending([{ id: seeded.a._id, quantity: 20 }]);
      const counterBefore = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
      assert.ok(counterBefore, 'la creación del pedido debe inicializar el contador');

      const response = await receive(
        order.id,
        'rcv-h01-25',
        receiptBody(seeded.a._id, 25, '  remito 25  ')
      );
      assert.equal(response.status, 201, JSON.stringify(response.body));

      const item = response.body.items[0];
      assert.equal(item.ordered, 20);
      assert.equal(item.received, 25);
      assert.equal(item.pending, 0);
      assert.equal(response.body.status, 'pending');
      assert.equal(response.body.receipts.length, 1);
      assert.match(response.body.receipts[0].originRef,
        new RegExp(`^purchaseOrders\\.receipt:${order.id}:[a-f0-9]{24}$`));
      assert.equal(response.body.receipts[0].note, 'remito 25');
      assert.equal(Object.hasOwn(response.body.receipts[0], 'idempotencyKey'), false);
      assert.equal(Object.hasOwn(response.body, 'idempotencyKey'), false);

      assert.equal(await stockOf(seeded.a._id), beforeStock + 25);
      const movements = await movementsOf(seeded.a._id);
      assert.equal(movements.length, 1);
      assert.equal(movements[0].type, 'purchaseOrderReceipt');
      assert.equal(movements[0].quantityChange, 25);
      assert.equal(movements[0].previousStock, beforeStock);
      assert.equal(movements[0].newStock, beforeStock + 25);
      assert.equal(String(movements[0].userId), seeded.admin.id);
      assert.equal(movements[0].originRef, response.body.receipts[0].originRef);

      const counterAfter = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
      assert.equal(counterAfter.sequence, counterBefore.sequence);
      assert.equal(await CounterModel.countDocuments({ key: 'saleNumber' }), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });

    test('P5-H02: recepciones parciales sucesivas acumulan y conservan cada recepción', async () => {
      const beforeStock = await stockOf(seeded.a._id);
      const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);

      const first = await receive(order.id, 'rcv-h02-4', receiptBody(seeded.a._id, 4, 'primera'));
      const second = await receive(order.id, 'rcv-h02-3', receiptBody(seeded.a._id, 3, '  segunda  '));
      assert.equal(first.status, 201, JSON.stringify(first.body));
      assert.equal(second.status, 201, JSON.stringify(second.body));

      assert.equal(second.body.status, 'pending');
      assert.equal(second.body.items[0].ordered, 10);
      assert.equal(second.body.items[0].received, 7);
      assert.equal(second.body.items[0].pending, 3);
      assert.equal(second.body.receipts.length, 2);
      assert.equal(second.body.receipts[0].note, 'primera');
      assert.equal(second.body.receipts[1].note, 'segunda');
      assert.notEqual(second.body.receipts[0].originRef, second.body.receipts[1].originRef);
      assert.equal(await stockOf(seeded.a._id), beforeStock + 7);

      const movements = await movementsOf(seeded.a._id);
      assert.deepEqual(movements.map((movement) => movement.quantityChange), [4, 3]);
      assert.equal(new Set(movements.map((movement) => movement.originRef)).size, 2);
    });

    test('P5-H03: replay con la misma clave y carga devuelve el cuerpo original sin reescribir', async () => {
      const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
      const body = receiptBody(seeded.a._id, 2, 'remito estable');

      const first = await receive(order.id, 'rcv-h03-replay', body);
      const beforeStock = await stockOf(seeded.a._id);
      const second = await receive(order.id, 'rcv-h03-replay', body);
      assert.equal(first.status, 201);
      assert.equal(second.status, 201, JSON.stringify(second.body));
      assert.deepEqual(second.body, first.body);
      assert.equal(await stockOf(seeded.a._id), beforeStock);
      assert.equal((await movementsOf(seeded.a._id)).length, 1);
      assert.equal((await orderOf(order.id)).receipts.length, 1);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
    });

    test('P5-H04: misma clave con carga distinta responde 409 sin escrituras', async () => {
      const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
      const first = await receive(order.id, 'rcv-h04-conflict', receiptBody(seeded.a._id, 2));
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const beforeStock = await stockOf(seeded.a._id);

      const second = await receive(order.id, 'rcv-h04-conflict', receiptBody(seeded.a._id, 3));
      assertEnvelope(second, 409, 'CONFLICT');
      assert.equal(await stockOf(seeded.a._id), beforeStock);
      assert.equal((await movementsOf(seeded.a._id)).length, 1);
      assert.equal((await orderOf(order.id)).receipts.length, 1);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
    });

    test('P5-H05: seguridad, CSRF, cabecera y DTO inválido no escriben', async () => {
      const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
      const beforeStock = await stockOf(seeded.a._id);
      const good = receiptBody(seeded.a._id, 1);

      const seller = await receive(order.id, 'rcv-h05-seller', good, seeded.seller);
      const anonymous = await request(buildAuthApp())
        .post(`${BASE}/${order.id}/receipts`)
        .set('Idempotency-Key', 'rcv-h05-anon')
        .send(good);
      const noCsrf = await request(buildAuthApp())
        .post(`${BASE}/${order.id}/receipts`)
        .set('Cookie', seeded.admin.auth.Cookie)
        .set('Idempotency-Key', 'rcv-h05-csrf')
        .send(good);
      const missingKey = await request(buildAuthApp())
        .post(`${BASE}/${order.id}/receipts`)
        .set(seeded.admin.auth)
        .send(good);

      assertEnvelope(seller, 403, 'FORBIDDEN');
      assertEnvelope(anonymous, 401, 'UNAUTHORIZED');
      assertEnvelope(noCsrf, 403, 'FORBIDDEN');
      assertEnvelope(missingKey, 400, 'VALIDATION_ERROR');

      const invalidBodies = [
        { ...good, idempotencyKey: 'rcv-h05-body' },
        { ...good, originRef: 'forjado' },
        { items: [{ productId: String(seeded.a._id), quantity: 0 }] },
        { items: [{ productId: String(seeded.a._id), quantity: 1.5 }] },
        { items: [{ productId: String(seeded.a._id), quantity: 1 }, { productId: String(seeded.a._id), quantity: 2 }] },
        { items: [{ productId: String(seeded.b._id), quantity: 1 }] }
      ];
      for (const body of invalidBodies) {
        assertEnvelope(await receive(order.id, `rcv-h05-${invalidBodies.indexOf(body)}`, body), 400, 'VALIDATION_ERROR');
      }
      assertEnvelope(await receive('no-es-un-id', 'rcv-h05-id', good), 400, 'VALIDATION_ERROR');
      assertEnvelope(await receive(MISSING_ID, 'rcv-h05-missing', good), 404, 'NOT_FOUND');

      assert.equal(await stockOf(seeded.a._id), beforeStock);
      assert.equal((await movementsOf(seeded.a._id)).length, 0);
      assert.equal((await orderOf(order.id)).receipts.length, 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });

    test('P5-H06: draft y producto inactivo desde la confirmación se rechazan sin stock', async () => {
      const draft = await post('/', seeded.admin, {
        supplierId: String(seeded.supplier._id),
        items: [{ productId: String(seeded.a._id), quantity: 5 }]
      });
      assert.equal(draft.status, 201);
      assertEnvelope(await receive(draft.body.id, 'rcv-h06-draft', receiptBody(seeded.a._id, 1)), 409, 'CONFLICT');

      const order = await createPending([{ id: seeded.a._id, quantity: 5 }]);
      await ProductModel.updateOne({ _id: seeded.a._id }, { $set: { isActive: false } });
      assertEnvelope(await receive(order.id, 'rcv-h06-inactive', receiptBody(seeded.a._id, 1)), 409, 'CONFLICT');

      assert.equal((await movementsOf(seeded.a._id)).length, 0);
      assert.equal((await orderOf(order.id)).receipts.length, 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });

    test('P5-H07: fallo inyectado en el movimiento hace rollback de stock, acumulado y clave', async () => {
      const order = await createPending([{ id: seeded.a._id, quantity: 5 }]);
      const beforeStock = await stockOf(seeded.a._id);
      const original = StockMovementModel.create;
      let injected = 0;

      StockMovementModel.create = function failingCreate(...args) {
        injected += 1;
        if (injected === 1) throw new Error('movimiento-fallido-inyectado');
        return original.apply(this, args);
      };

      try {
        const response = await receive(order.id, 'rcv-h07-rollback', receiptBody(seeded.a._id, 2));
        assert.equal(response.status, 500, JSON.stringify(response.body));
        assert.equal(response.body.error.code, 'INTERNAL_ERROR');
      } finally {
        StockMovementModel.create = original;
      }

      assert.equal(injected, 1);
      assert.equal(await stockOf(seeded.a._id), beforeStock);
      assert.equal((await movementsOf(seeded.a._id)).length, 0);
      assert.equal((await orderOf(order.id)).receipts.length, 0);
      assert.equal((await orderOf(order.id)).items[0].received, 0);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), 0);
    });
  });

  if (!RACES_ENABLED) {
    test('P5 carreras reales omitidas: requiere PURCHASE_ORDER_RECEIPT_RACE_TESTS=1', { skip: true }, () => {});
  } else {
    describe('08-pedidos P5: carreras reales sobre MongoDB aislado', () => {
      test('P5-R01: claves distintas sobre el mismo pedido/producto no pierden ni duplican efectos', async () => {
        const order = await createPending([{ id: seeded.a._id, quantity: 20 }]);
        const beforeStock = await stockOf(seeded.a._id);
        const attempts = [
          { key: 'rcv-r01-a', quantity: 2 },
          { key: 'rcv-r01-b', quantity: 3 }
        ];

        // Bajo esta barrera MongoDB puede agotar los reintentos de una de las
        // transacciones; el contrato autoriza entonces un 409 sin efectos
        // parciales. Lo que no se admite es stock o acumulados huérfanos.
        const responses = await withOrderWriteBarrier(() => Promise.all(
          attempts.map(({ key, quantity }) =>
            receive(order.id, key, receiptBody(seeded.a._id, quantity)))
        ));
        const statuses = responses.map((response) => response.status).sort();
        assert.ok(
          JSON.stringify(statuses) === JSON.stringify([201, 201]) ||
          JSON.stringify(statuses) === JSON.stringify([201, 409]),
          JSON.stringify(responses.map((response) => response.body))
        );

        const successes = responses.filter((response) => response.status === 201);
        for (const conflict of responses.filter((response) => response.status === 409)) {
          assertEnvelope(conflict, 409, 'CONFLICT');
        }
        const quantities = successes.map((response) => response.body.receipts[0].lines[0].quantity);
        const total = quantities.reduce((sum, quantity) => sum + quantity, 0);

        const stored = await orderOf(order.id);
        assert.equal(stored.items[0].received, total);
        assert.equal(stored.receipts.length, successes.length);
        assert.equal(await stockOf(seeded.a._id), beforeStock + total);
        assert.deepEqual(
          (await movementsOf(seeded.a._id)).map((movement) => movement.quantityChange).sort(),
          quantities.sort()
        );
        assert.equal(await IdempotencyRecordModel.countDocuments({}), successes.length);
      });

      test('P5-R02: misma clave y carga en carrera confirma una sola operación y ambas replayan', async () => {
        const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
        const beforeStock = await stockOf(seeded.a._id);
        const body = receiptBody(seeded.a._id, 2);

        const responses = await withIdempotencyClaimBarrier(() => Promise.all([
          receive(order.id, 'rcv-r02-misma', body),
          receive(order.id, 'rcv-r02-misma', body)
        ]));
        assert.deepEqual(responses.map((response) => response.status), [201, 201],
          JSON.stringify(responses.map((response) => response.body)));
        assert.deepEqual(responses[0].body, responses[1].body);

        const stored = await orderOf(order.id);
        assert.equal(stored.items[0].received, 2);
        assert.equal(stored.receipts.length, 1);
        assert.equal(await stockOf(seeded.a._id), beforeStock + 2);
        assert.equal((await movementsOf(seeded.a._id)).length, 1);
        assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
      });

      test('P5-R03: misma clave con cargas distintas en carrera deja una sola recepción', async () => {
        const order = await createPending([{ id: seeded.a._id, quantity: 10 }]);
        const beforeStock = await stockOf(seeded.a._id);

        const responses = await withIdempotencyClaimBarrier(() => Promise.all([
          receive(order.id, 'rcv-r03-distinta', receiptBody(seeded.a._id, 2)),
          receive(order.id, 'rcv-r03-distinta', receiptBody(seeded.a._id, 3))
        ]));
        assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409],
          JSON.stringify(responses.map((response) => response.body)));
        const winner = responses.find((response) => response.status === 201);
        const quantity = winner.body.receipts[0].lines[0].quantity;

        const stored = await orderOf(order.id);
        assert.equal(stored.items[0].received, quantity);
        assert.equal(stored.receipts.length, 1);
        assert.equal(await stockOf(seeded.a._id), beforeStock + quantity);
        assert.equal((await movementsOf(seeded.a._id)).length, 1);
        assert.equal(await IdempotencyRecordModel.countDocuments({}), 1);
      });

      test('P5-R04: pedidos distintos sobre el mismo producto suman stock sin perder movimientos', async () => {
        const first = await createPending([{ id: seeded.a._id, quantity: 10 }]);
        const second = await createPending([{ id: seeded.a._id, quantity: 10 }]);
        const beforeStock = await stockOf(seeded.a._id);

        const responses = await withProductStockBarrier(() => Promise.all([
          receive(first.id, 'rcv-r04-order-1', receiptBody(seeded.a._id, 2)),
          receive(second.id, 'rcv-r04-order-2', receiptBody(seeded.a._id, 3))
        ]));
        assert.deepEqual(responses.map((response) => response.status), [201, 201],
          JSON.stringify(responses.map((response) => response.body)));

        assert.equal((await orderOf(first.id)).items[0].received, 2);
        assert.equal((await orderOf(second.id)).items[0].received, 3);
        assert.equal(await stockOf(seeded.a._id), beforeStock + 5);
        assert.deepEqual(
          (await movementsOf(seeded.a._id)).map((movement) => movement.quantityChange).sort(),
          [2, 3]
        );
      });
    });
  }
}
