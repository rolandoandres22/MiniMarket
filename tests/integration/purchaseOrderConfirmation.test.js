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
import { createServices } from '../../src/services/index.js';
import { PURCHASE_ORDER_NUMBER_COUNTER_KEY } from '../../src/utils/purchaseOrderNumber.js';

const DB_NAME = 'minimarket_test_08_po_confirm';
const AVAILABLE = purchaseOrderDbAvailable(DB_NAME);
const BASE = '/api/purchase-orders';
const MISSING_ID = '507f1f77bcf86cd799439999';

let seeded = {};

async function login(role, email = `${role}@purchaseorders-confirm.test`) {
  await createTestUser({ email, role });
  const response = await request(buildAuthApp())
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200, JSON.stringify(response.body));

  const cookies = cookiesFrom(response);
  const csrf = cookies['XSRF-TOKEN'];
  return {
    csrf,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': csrf
    },
    readOnly: { Cookie: cookieHeaders(cookies) }
  };
}

function productData(name, barcode, supplierIds, primary, stock = 5) {
  return {
    name,
    description: '',
    barcode,
    stock,
    minStock: 10,
    categoryId: seeded.category._id,
    suppliers: supplierIds,
    primarySupplier: primary,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1250,
    isActive: true,
    version: 1
  };
}

async function seed() {
  seeded = {};
  seeded.category = await CategoryModel.create({ name: 'Confirmación P4', isActive: true });
  seeded.supplier = await SupplierModel.create({ businessName: 'Proveedor P4', isActive: true });
  seeded.alternative = await SupplierModel.create({ businessName: 'Alternativa P4', isActive: true });
  seeded.inactiveSupplier = await SupplierModel.create({
    businessName: 'Proveedor inactivo P4',
    isActive: false
  });

  const [first, second, inactive, unassociated, terminalReceived, terminalCancelled] =
    await ProductModel.create([
      productData('Producto P4 A', 'P4-A', [seeded.supplier._id, seeded.alternative._id], seeded.supplier._id),
      productData('Producto P4 B', 'P4-B', [seeded.supplier._id], seeded.supplier._id, 2),
      productData('Producto inactivo P4', 'P4-INACTIVO', [seeded.supplier._id], seeded.supplier._id),
      productData('Producto ajeno P4', 'P4-AJENO', [seeded.alternative._id], seeded.alternative._id),
      productData('Producto terminal recibido P4', 'P4-TERMINAL-R', [seeded.alternative._id], seeded.alternative._id),
      productData('Producto terminal cancelado P4', 'P4-TERMINAL-C', [seeded.alternative._id], seeded.alternative._id)
    ]);
  await ProductModel.updateOne({ _id: inactive._id }, { $set: { isActive: false } });

  [seeded.first, seeded.second, seeded.inactive, seeded.unassociated] =
    [first, second, inactive, unassociated];
  seeded.terminalProducts = { received: terminalReceived, cancelled: terminalCancelled };
  seeded.admin = await login('admin');
  seeded.seller = await login('seller');
}

function draftBody(overrides = {}) {
  return {
    supplierId: String(seeded.supplier._id),
    items: [{ productId: String(seeded.first._id), quantity: 3 }],
    ...overrides
  };
}

function post(path, session, payload) {
  return request(buildAuthApp()).post(`${BASE}${path}`).set(session.auth).send(payload);
}

function patch(path, session, payload) {
  return request(buildAuthApp()).patch(`${BASE}${path}`).set(session.auth).send(payload);
}

async function createDraft(overrides = {}) {
  const response = await post('/', seeded.admin, draftBody(overrides));
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

function confirmHeaders(session, { csrf = true } = {}) {
  if (!session) return {};
  const headers = { Cookie: session.auth.Cookie };
  if (csrf) headers['X-CSRF-Token'] = session.csrf;
  return headers;
}

function confirmOrder(id, session = seeded.admin, options) {
  return request(buildAuthApp())
    .patch(`${BASE}/${id}/confirm`)
    .set(confirmHeaders(session, options));
}

async function counterSequence() {
  const counter = await CounterModel.findOne({ key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }).lean();
  return counter?.sequence ?? 0;
}

async function productState(id) {
  const product = await ProductModel.findById(id).lean();
  return {
    stock: product.stock,
    version: product.version,
    guard: product.pendingOrderGuardRevision,
    isActive: product.isActive,
    salePriceCents: product.salePriceCents,
    stockRevision: product.stockRevision,
    priceRevision: product.priceRevision
  };
}

if (!AVAILABLE) {
  test('P4 MongoDB aislado omitido: requiere MONGODB_URI', { skip: true }, () => {});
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

  describe('08-pedidos P4: HTTP real sobre MongoDB aislado', () => {
    test('P4-01/02/03/04/05/06/07/08/09/10/11: seguridad, ID y transiciones de confirmación', async () => {
      const draft = await createDraft();
      const valid = await confirmOrder(draft.id);
      assert.equal(valid.status, 200, JSON.stringify(valid.body));
      assert.equal(valid.body.status, 'pending');
      assert.equal(valid.body.version, 2);

      const cases = [
        ['seller', await confirmOrder(draft.id, seeded.seller), 403, 'FORBIDDEN'],
        ['anónimo', await confirmOrder(draft.id, null), 401, 'UNAUTHORIZED'],
        ['sin CSRF', await confirmOrder(draft.id, seeded.admin, { csrf: false }), 403, 'FORBIDDEN'],
        ['repetida', await confirmOrder(draft.id), 409, 'CONFLICT'],
        ['ID inexistente', await confirmOrder(MISSING_ID), 404, 'NOT_FOUND'],
        ['ID malformado', await confirmOrder('no-es-object-id'), 400, 'VALIDATION_ERROR']
      ];
      for (const [name, response, status, code] of cases) {
        assert.equal(response.status, status, `${name}: ${JSON.stringify(response.body)}`);
        assert.equal(response.body.error.code, code);
        assert.ok(Array.isArray(response.body.error.details));
      }

      const altered = await request(buildAuthApp())
        .patch(`${BASE}/${draft.id}/confirm`)
        .set('Cookie', seeded.admin.auth.Cookie)
        .set('X-CSRF-Token', 'token-alterado');
      assert.equal(altered.status, 403);
      assert.equal(altered.body.error.code, 'FORBIDDEN');

      const terminal = await createDraft();
      await PurchaseOrderModel.updateOne({ _id: terminal.id }, { $set: { status: 'cancelled' } });
      const terminalResponse = await confirmOrder(terminal.id);
      assert.equal(terminalResponse.status, 409);

      const logout = await request(buildAuthApp())
        .post('/api/auth/logout')
        .set(seeded.admin.auth);
      assert.equal(logout.status, 200);
      const revoked = await confirmOrder(draft.id);
      assert.equal(revoked.status, 401);
      assert.equal(revoked.body.error.code, 'UNAUTHORIZED');
    });

    test('P4-12/13/14/15/16/17/18/19/20/21/22: catálogo, multiproducto, guarda y sin stock', async () => {
      const before = await productState(seeded.first._id);
      const beforeSecond = await productState(seeded.second._id);

      const draft = await createDraft({
        items: [
          { productId: String(seeded.first._id), quantity: 4 },
          { productId: String(seeded.second._id), quantity: 2 }
        ]
      });
      // La creación del borrador ya consumió un número: se mide el contador
      // justo antes de confirmar para comprobar que la confirmación no lo toca.
      const sequenceBefore = await counterSequence();
      const response = await confirmOrder(draft.id);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.orderNumber, draft.orderNumber);
      assert.equal(response.body.version, 2);
      assert.equal(response.body.items.length, 2);

      assert.equal(await counterSequence(), sequenceBefore);
      assert.equal((await productState(seeded.first._id)).guard, before.guard + 1);
      assert.equal((await productState(seeded.second._id)).guard, beforeSecond.guard + 1);

      for (const [id, previous] of [
        [seeded.first._id, before],
        [seeded.second._id, beforeSecond]
      ]) {
        const after = await productState(id);
        assert.equal(after.stock, previous.stock);
        assert.equal(after.version, previous.version);
        assert.equal(after.salePriceCents, previous.salePriceCents);
        assert.equal(after.stockRevision, previous.stockRevision);
        assert.equal(after.priceRevision, previous.priceRevision);
      }
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);

      const invalidCatalog = [];
      const inactiveSupplierDraft = await createDraft();
      await SupplierModel.updateOne(
        { _id: seeded.supplier._id },
        { $set: { isActive: false } }
      );
      invalidCatalog.push(['proveedor inactivo', await confirmOrder(inactiveSupplierDraft.id)]);
      await SupplierModel.updateOne({ _id: seeded.supplier._id }, { $set: { isActive: true } });

      const inactiveProductDraft = await createDraft();
      await ProductModel.updateOne(
        { _id: seeded.first._id },
        { $set: { isActive: false } }
      );
      invalidCatalog.push(['producto inactivo', await confirmOrder(inactiveProductDraft.id)]);
      await ProductModel.updateOne({ _id: seeded.first._id }, { $set: { isActive: true } });

      const missingProductDraft = await createDraft();
      await PurchaseOrderModel.updateOne(
        { _id: missingProductDraft.id },
        { $set: { items: [{ productId: MISSING_ID, ordered: 3, received: 0 }] } }
      );
      const missingResponse = await confirmOrder(missingProductDraft.id);
      assert.equal(missingResponse.status, 404, JSON.stringify(missingResponse.body));
      assert.equal(missingResponse.body.error.code, 'NOT_FOUND');

      const unassociatedDraft = await createDraft();
      await PurchaseOrderModel.updateOne(
        { _id: unassociatedDraft.id },
        { $set: { items: [{ productId: seeded.unassociated._id, ordered: 3, received: 0 }] } }
      );
      invalidCatalog.push(['producto no asociado', await confirmOrder(unassociatedDraft.id)]);

      for (const [name, result] of invalidCatalog) {
        assert.equal(result.status, 409, `${name}: ${JSON.stringify(result.body)}`);
        assert.equal(result.body.error.code, 'CONFLICT');
      }
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });

    test('P4-23/24/25/26/27/28: adaptador real, estados no bloqueantes y fail-closed', async () => {
      const confirmedDraft = await createDraft();
      await confirmOrder(confirmedDraft.id);
      const blocked = await request(buildAuthApp())
        .patch(`/api/products/${seeded.first._id}/status`)
        .set(seeded.admin.auth)
        .send({ expectedVersion: 1, isActive: false });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
      assert.equal(blocked.body.error.code, 'CONFLICT');
      assert.equal((await productState(seeded.first._id)).isActive, true);

      const draftOnly = await createDraft({
        items: [{ productId: String(seeded.second._id), quantity: 1 }]
      });
      assert.equal(draftOnly.status, 'draft');
      const draftDeactivation = await request(buildAuthApp())
        .patch(`/api/products/${seeded.second._id}/status`)
        .set(seeded.admin.auth)
        .send({ expectedVersion: 1, isActive: false });
      assert.equal(draftDeactivation.status, 200, JSON.stringify(draftDeactivation.body));

      for (const status of ['received', 'cancelled']) {
        const product = seeded.terminalProducts[status];
        const order = await createDraft({
          supplierId: String(seeded.alternative._id),
          items: [{ productId: String(product._id), quantity: 1 }]
        });
        await PurchaseOrderModel.updateOne({ _id: order.id }, { $set: { status } });
        const response = await request(buildAuthApp())
          .patch(`/api/products/${product._id}/status`)
          .set(seeded.admin.auth)
          .send({ expectedVersion: 1, isActive: false });
        assert.equal(response.status, 200, `${status}: ${JSON.stringify(response.body)}`);
      }

      const injected = createServices({
        jwtSecret: 'test-secret-for-02-auth-con-32-caracteres',
        hasPendingOrders: async () => 'unavailable'
      });
      const unavailableApp = buildAuthApp({ services: injected });
      const unavailableLogin = await request(unavailableApp)
        .post('/api/auth/login')
        .send({ email: 'admin@purchaseorders-confirm.test', password: TEST_PASSWORD });
      assert.equal(unavailableLogin.status, 200);
      const unavailableCookies = cookiesFrom(unavailableLogin);
      const unavailableHeaders = {
        Cookie: cookieHeaders(unavailableCookies),
        'X-CSRF-Token': unavailableCookies['XSRF-TOKEN']
      };
      const unavailable = await request(unavailableApp)
        .patch(`/api/products/${seeded.first._id}/status`)
        .set(unavailableHeaders)
        .send({ expectedVersion: 1, isActive: false });
      assert.equal(unavailable.status, 409);
      assert.equal((await productState(seeded.first._id)).isActive, true);
    });

    test('P4-29/31/35: edición pending incorpora producto con guarda y sin efectos de inventario', async () => {
      const draft = await createDraft();
      await confirmOrder(draft.id);
      const stockBefore = await productState(seeded.second._id);

      const edited = await patch(`/${draft.id}`, seeded.admin, {
        supplierId: String(seeded.supplier._id),
        items: [
          { productId: String(seeded.first._id), quantity: 2 },
          { productId: String(seeded.second._id), quantity: 5 }
        ],
        version: 2
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.version, 3);
      assert.equal(edited.body.orderNumber, draft.orderNumber);
      assert.equal((await productState(seeded.second._id)).guard, stockBefore.guard + 1);
      assert.equal((await productState(seeded.second._id)).stock, stockBefore.stock);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);

      await PurchaseOrderModel.updateOne(
        { _id: draft.id },
        { $push: { receipts: {
          idempotencyKey: 'p4-recepcion-edicion',
          createdBy: seeded.category._id,
          originRef: 'purchaseOrders.p4.test',
          lines: [{ productId: seeded.first._id, quantity: 1 }]
        } } }
      );
      const blocked = await patch(`/${draft.id}`, seeded.admin, {
        supplierId: String(seeded.supplier._id),
        items: [{ productId: String(seeded.first._id), quantity: 1 }],
        version: 3
      });
      assert.equal(blocked.status, 409);
      assert.match(blocked.body.error.message, /recepciones/i);
    });

    test('P4-34: fallo transitorio en una guarda no confirma pedido ni deja guarda parcial', async () => {
      const draft = await createDraft({
        items: [
          { productId: String(seeded.first._id), quantity: 1 },
          { productId: String(seeded.second._id), quantity: 1 }
        ]
      });
      const before = await productState(seeded.first._id);
      const beforeSecond = await productState(seeded.second._id);
      const original = ProductModel.updateOne;
      ProductModel.updateOne = function failingGuard(filter, update, options) {
        if (String(filter._id) === String(seeded.second._id) &&
            update?.$inc?.pendingOrderGuardRevision !== undefined) {
          return Promise.reject(new Error('fallo inyectado en la guarda'));
        }
        return original.call(this, filter, update, options);
      };

      let response;
      try {
        response = await confirmOrder(draft.id);
      } finally {
        ProductModel.updateOne = original;
      }

      assert.equal(response.status, 500, JSON.stringify(response.body));
      assert.equal(response.body.error.code, 'INTERNAL_ERROR');
      assert.equal(JSON.stringify(response.body).includes('stack'), false);
      assert.equal(JSON.stringify(response.body).includes('fallo inyectado'), false);

      const order = await PurchaseOrderModel.findById(draft.id).lean();
      assert.equal(order.status, 'draft');
      assert.equal(order.version, 1);
      assert.equal((await productState(seeded.first._id)).guard, before.guard);
      assert.equal((await productState(seeded.second._id)).guard, beforeSecond.guard);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.equal(await SaleModel.countDocuments({}), 0);
    });
  });
}
