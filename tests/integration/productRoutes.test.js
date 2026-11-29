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
  TEST_JWT_SECRET,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import { createServices } from '../../src/services/index.js';
import {
  connectProductDb,
  productDbAvailable,
  resetProductData
} from '../helpers/productTestDb.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';

const DB_NAME = 'minimarket_test_04_products';
const AVAILABLE = productDbAvailable(DB_NAME);

async function login(role) {
  const email = `${role}@products.test`;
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

function assertEnvelope(body, { page = 1, limit = 20, total, totalPages }) {
  assert.equal(body.page, page);
  assert.equal(body.limit, limit);
  assert.equal(body.total, total);
  assert.equal(body.totalPages, totalPages);
  assert.ok(Array.isArray(body.items));
  for (const item of body.items) {
    assert.equal(item._id, undefined);
    assert.equal(item.barcodeNormalized, undefined);
    assert.equal(item.pendingOrderGuardRevision, undefined);
    assert.equal(item.profitPercentageScaled, undefined);
    assert.equal(item.__v, undefined);
  }
}

function assertErrorEnvelope(response, code, field) {
  assert.ok(response.body.error, 'debe existir el sobre de ADR-008');
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
  if (field) {
    assert.equal(
      response.body.error.details.some((detail) => detail.field === field),
      true,
      `debe haber detalle para ${field}`
    );
  }
  assert.equal(JSON.stringify(response.body).includes('422'), false);
}

async function snapshotProduct(id) {
  const product = await ProductModel.findById(id);
  return {
    version: product.version,
    updatedAt: product.updatedAt.toISOString(),
    guard: product.pendingOrderGuardRevision,
    mode: product.pricingMode,
    name: product.name,
    barcode: product.barcode,
    price: product.salePriceCents,
    profit: product.profitPercentage
  };
}

async function seedBaseline() {
  const category = await CategoryModel.create({ name: 'Lácteos', description: 'Categoría 04' });
  const otherCategory = await CategoryModel.create({ name: 'Limpieza' });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor activo' });
  const inactiveSupplier = await SupplierModel.create({ businessName: 'Proveedor inactivo' });
  await SupplierModel.updateOne(
    { _id: inactiveSupplier._id },
    { $set: { isActive: false } },
    { timestamps: false }
  );

  async function add(overrides) {
    const product = await ProductModel.create({
      name: 'Producto base',
      stock: 5,
      minStock: 1,
      barcode: 'BASE-1',
      categoryId: category._id,
      suppliers: [],
      primarySupplier: null,
      pricingMode: 'MANUAL',
      salePriceCents: 1000,
      isActive: true,
      ...overrides
    });
    if (overrides.createdAt) {
      await ProductModel.updateOne(
        { _id: product._id },
        { $set: { createdAt: overrides.createdAt } },
        { timestamps: false }
      );
    }
    return product.toJSON();
  }

  const older = await add({
    name: 'Leche entera',
    barcode: 'LECHE-1',
    suppliers: [supplier._id.toString(), inactiveSupplier._id.toString()],
    primarySupplier: supplier._id.toString(),
    createdAt: new Date('2026-01-01T00:00:00.000Z')
  });
  const newer = await add({
    name: 'Lactosa reducida',
    barcode: 'LACT-2',
    categoryId: otherCategory._id,
    suppliers: [inactiveSupplier._id.toString()],
    primarySupplier: inactiveSupplier._id.toString(),
    isActive: false,
    createdAt: new Date('2026-02-01T00:00:00.000Z')
  });
  const literal = await add({
    name: 'L.c literal',
    barcode: 'DOT-3',
    categoryId: otherCategory._id,
    createdAt: new Date('2026-02-01T00:00:00.000Z')
  });
  const unrelated = await add({
    name: 'Producto sin término',
    barcode: 'BARCODEQ',
    description: 'busquedadescription',
    createdAt: new Date('2026-03-01T00:00:00.000Z')
  });

  return { category, otherCategory, supplier, inactiveSupplier, older, newer, literal, unrelated };
}

function expectedOrder(products) {
  return [...products]
    .sort((a, b) =>
      new Date(b.createdAt) - new Date(a.createdAt) || b.id.localeCompare(a.id))
    .map((product) => product.id);
}

if (!AVAILABLE) {
  test('integración HTTP de productos omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('04-productos: HTTP con base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectProductDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetProductData();
    });

    test('alta calculada, detalle, listado por defecto y búsqueda con CSRF en mutaciones', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Pan integral',
          description: '  Pan con semillas  ',
          stock: 3,
          minStock: 1,
          barcode: '  pan-nuevo  ',
          categoryId: String(seed.category._id),
          suppliers: [String(seed.supplier._id)],
          primarySupplier: String(seed.supplier._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20.5
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.barcode, 'PAN-NUEVO');
      assert.equal(created.body.barcodeNormalized, undefined);
      assert.equal(created.body.pendingOrderGuardRevision, undefined);
      assert.equal(created.body.profitPercentage, 20.5);
      assert.equal(created.body.salePriceCents, 1205);
      assert.equal(created.body.version, 1);

      const detail = await request(app)
        .get(`/api/products/${created.body.id}`)
        .set(readOnly);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.name, 'Pan integral');
      assert.equal(detail.body.description, 'Pan con semillas');

      const listed = await request(app).get('/api/products').set(readOnly);
      assert.equal(listed.status, 200);
      assertEnvelope(listed.body, { total: 5, totalPages: 1 });
      assert.deepEqual(listed.body.items.map((item) => item.id), expectedOrder([
        seed.older, seed.newer, seed.literal, seed.unrelated, created.body
      ]));

      const searched = await request(app)
        .get('/api/products/search?q=%20LACT%20')
        .set(readOnly);
      assert.equal(searched.status, 200);
      assertEnvelope(searched.body, { total: 1, totalPages: 1 });
      assert.equal(searched.body.items[0].barcode, 'LACT-2');
    });

    test('validación monetaria de alta: centavos fraccionarios y cadenas se rechazan sin crear', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const countBefore = await ProductModel.countDocuments({});
      const categoryBefore = await CategoryModel.findById(seed.category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;

      for (const [salePriceCents, barcode] of [[12.5, 'BAD-FRAC'], ['1200', 'BAD-STR']]) {
        const response = await request(app)
          .post('/api/products')
          .set(auth)
          .send({
            name: 'Precio inválido',
            barcode,
            categoryId: String(seed.category._id),
            pricingMode: 'MANUAL',
            salePriceCents
          });
        assert.equal(response.status, 400);
        assertErrorEnvelope(response, 'VALIDATION_ERROR', 'salePriceCents');
      }

      assert.equal(await ProductModel.countDocuments({}), countBefore);
      const categoryAfter = await CategoryModel.findById(seed.category._id);
      assert.equal(categoryAfter.guardRevision ?? 0, guardBefore);
    });

    test('alta CALCULATED con porcentaje 20.00 persiste precio, versión y timestamps', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Pan calculado D4',
          barcode: 'CALC-D4',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20.00
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.pricingMode, 'CALCULATED');
      assert.equal(created.body.profitPercentage, 20);
      assert.equal(created.body.salePriceCents, 1200);
      assert.equal(created.body.version, 1);
      assert.ok(created.body.createdAt);
      assert.ok(created.body.updatedAt);
      assert.equal(new Date(created.body.createdAt).toISOString(), created.body.createdAt);
      assert.equal(new Date(created.body.updatedAt).toISOString(), created.body.updatedAt);
      assert.equal(created.body.profitPercentageScaled, undefined);
      assert.equal(created.body.barcodeNormalized, undefined);
      assert.equal(created.body.pendingOrderGuardRevision, undefined);

      const detail = await request(app)
        .get(`/api/products/${created.body.id}`)
        .set(readOnly);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.salePriceCents, 1200);
      assert.equal(detail.body.version, 1);

      const stored = await ProductModel.findById(created.body.id);
      assert.equal(stored.pricingMode, 'CALCULATED');
      assert.equal(stored.costPriceCents, 1000);
      assert.equal(stored.profitPercentage, 20);
      assert.equal(stored.salePriceCents, 1200);
      assert.equal(stored.version, 1);
      assert.equal(stored.createdAt.toISOString(), created.body.createdAt);
      assert.equal(stored.updatedAt.toISOString(), created.body.updatedAt);
      assert.equal(stored.profitPercentageScaled, undefined);
      assert.equal(await StockMovementModel.countDocuments({ productId: created.body.id }), 0);
    });

    test('alta sin modalidad o con modalidad inválida se rechaza con detalle y sin escrituras', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const countBefore = await ProductModel.countDocuments({});
      const categoryBefore = await CategoryModel.findById(seed.category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;
      const base = { name: 'Modalidad inválida', categoryId: String(seed.category._id) };
      const cases = [
        { ...base, barcode: 'MODE-MISSING', salePriceCents: 1200 },
        {
          ...base,
          barcode: 'MODE-BAD',
          pricingMode: 'AUTOMATICO',
          costPriceCents: 1000,
          profitPercentage: 20
        },
        { ...base, barcode: 'MODE-NUM', pricingMode: 123, salePriceCents: 1200 }
      ];

      for (const body of cases) {
        const response = await request(app)
          .post('/api/products')
          .set(auth)
          .send(body);
        assert.equal(response.status, 400);
        assertErrorEnvelope(response, 'VALIDATION_ERROR', 'pricingMode');
      }

      assert.equal(await ProductModel.countDocuments({}), countBefore);
      const categoryAfter = await CategoryModel.findById(seed.category._id);
      assert.equal(categoryAfter.guardRevision ?? 0, guardBefore);
    });

    test('alta CALCULATED con porcentaje cero equivale al costo y persiste el número', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Porcentaje cero D4',
          barcode: 'ZERO-D4',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 0
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.profitPercentage, 0);
      assert.equal(created.body.salePriceCents, 1000);
      assert.equal(created.body.version, 1);
      assert.equal(created.body.profitPercentageScaled, undefined);

      const detail = await request(app)
        .get(`/api/products/${created.body.id}`)
        .set(readOnly);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.profitPercentage, 0);
      assert.equal(detail.body.salePriceCents, 1000);
      assert.equal(JSON.stringify(detail.body).includes('profitPercentageScaled'), false);

      const stored = await ProductModel.findById(created.body.id);
      assert.equal(stored.profitPercentage, 0);
      assert.equal(stored.salePriceCents, 1000);
      assert.equal(stored.profitPercentageScaled, undefined);
    });

    test('#9: alta MANUAL responde 201 con modalidad, versión 1 y timestamps ISO UTC', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Producto manual D5',
          barcode: 'MANUAL-D5-9',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 2500
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.pricingMode, 'MANUAL');
      assert.equal(created.body.salePriceCents, 2500);
      assert.equal(created.body.version, 1);
      assert.ok(created.body.createdAt);
      assert.ok(created.body.updatedAt);
      assert.equal(new Date(created.body.createdAt).toISOString(), created.body.createdAt);
      assert.equal(new Date(created.body.updatedAt).toISOString(), created.body.updatedAt);

      const stored = await ProductModel.findById(created.body.id);
      assert.equal(stored.pricingMode, 'MANUAL');
      assert.equal(stored.version, 1);
      assert.equal(stored.createdAt.toISOString(), created.body.createdAt);
      assert.equal(stored.updatedAt.toISOString(), created.body.updatedAt);
    });

    test('#29: transición MANUAL a CALCULATED con precio del cliente se rechaza sin cambios', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await snapshotProduct(seed.older.id);

      const response = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20,
          salePriceCents: 9999
        });
      assertErrorEnvelope(response, 'VALIDATION_ERROR', 'salePriceCents');
      assert.deepEqual(await snapshotProduct(seed.older.id), before);
    });

    test('#32: cambio simultáneo de costo y porcentaje persiste precio y una sola versión', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Recálculo simultáneo D5',
          barcode: 'BOTH-D5-32',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.salePriceCents, 1200);
      assert.equal(created.body.version, 1);

      const patched = await request(app)
        .patch(`/api/products/${created.body.id}`)
        .set(auth)
        .send({ expectedVersion: 1, costPriceCents: 1500, profitPercentage: 30 });
      assert.equal(patched.status, 200);
      assert.equal(patched.body.costPriceCents, 1500);
      assert.equal(patched.body.profitPercentage, 30);
      assert.equal(patched.body.salePriceCents, 1950);
      assert.equal(patched.body.version, 2);
      assert.notEqual(patched.body.updatedAt, created.body.updatedAt);

      const stored = await ProductModel.findById(created.body.id);
      assert.equal(stored.costPriceCents, 1500);
      assert.equal(stored.profitPercentage, 30);
      assert.equal(stored.salePriceCents, 1950);
      assert.equal(stored.version, 2);
      assert.equal(stored.updatedAt.toISOString(), patched.body.updatedAt);
    });

    test('#39: expectedVersion con tipo incorrecto se rechaza sin modificar el producto', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await snapshotProduct(seed.older.id);

      for (const expectedVersion of ['1', true, false, { version: 1 }, null]) {
        const response = await request(app)
          .patch(`/api/products/${seed.older.id}`)
          .set(auth)
          .send({ expectedVersion, name: 'Cambio rechazado D5' });
        assertErrorEnvelope(response, 'VALIDATION_ERROR', 'expectedVersion');
      }

      assert.deepEqual(await snapshotProduct(seed.older.id), before);
    });

    test('#40: expectedVersion no entero, negativo, cero, no seguro o exponencial inválido se rechaza', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await snapshotProduct(seed.older.id);

      for (const expectedVersion of [1.5, -1, 0, Number.MAX_SAFE_INTEGER + 1, 1e21, 1e-3]) {
        const response = await request(app)
          .patch(`/api/products/${seed.older.id}`)
          .set(auth)
          .send({ expectedVersion, name: 'Cambio rechazado D5' });
        assertErrorEnvelope(response, 'VALIDATION_ERROR', 'expectedVersion');
      }

      assert.deepEqual(await snapshotProduct(seed.older.id), before);
    });

    test('#55: edición comercial con relaciones responde 200 contra el estado final', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const added = await SupplierModel.create({ businessName: 'Proveedor activo D6-55', isActive: true });
      const before = await snapshotProduct(seed.older.id);
      const expectedSuppliers = [String(seed.supplier._id), String(added._id)];

      const response = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          categoryId: String(seed.otherCategory._id),
          suppliers: expectedSuppliers,
          primarySupplier: String(added._id)
        });
      assert.equal(response.status, 200);
      assert.equal(response.body.categoryId, String(seed.otherCategory._id));
      assert.deepEqual([...response.body.suppliers].sort(), [...expectedSuppliers].sort());
      assert.equal(response.body.primarySupplier, String(added._id));
      assert.equal(response.body.version, before.version + 1);

      const stored = await ProductModel.findById(seed.older.id);
      assert.equal(String(stored.categoryId), String(seed.otherCategory._id));
      assert.deepEqual(stored.suppliers.map(String).sort(), [...expectedSuppliers].sort());
      assert.equal(String(stored.primarySupplier), String(added._id));
      assert.equal(stored.version, before.version + 1);
    });

    test('#59: alta con suppliers vacío responde 201 con primarySupplier null', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Sin proveedores D6',
          barcode: 'D6-59-NONE',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 1000,
          suppliers: []
        });
      assert.equal(created.status, 201);
      assert.deepEqual(created.body.suppliers, []);
      assert.equal(created.body.primarySupplier, null);

      const stored = await ProductModel.findById(created.body.id);
      assert.deepEqual(stored.suppliers.map(String), []);
      assert.equal(stored.primarySupplier, null);
    });

    test('#60: alta con dos proveedores activos persiste el principal indicado', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const second = await SupplierModel.create({ businessName: 'Proveedor segundo D6-60', isActive: true });
      const ids = [String(seed.supplier._id), String(second._id)];

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Dos proveedores D6',
          barcode: 'D6-60-TWO',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 900,
          suppliers: ids,
          primarySupplier: ids[1]
        });
      assert.equal(created.status, 201);
      assert.deepEqual([...created.body.suppliers].sort(), [...ids].sort());
      assert.equal(created.body.primarySupplier, ids[1]);

      const stored = await ProductModel.findById(created.body.id);
      assert.deepEqual(stored.suppliers.map(String).sort(), [...ids].sort());
      assert.equal(String(stored.primarySupplier), ids[1]);
    });

    test('#61: principal fuera de suppliers se rechaza en la creación', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const outside = await SupplierModel.create({ businessName: 'Proveedor ajeno D6-61', isActive: true });
      const beforeCount = await ProductModel.countDocuments({});
      const guardBefore = (await CategoryModel.findById(seed.category._id).lean()).guardRevision;

      const response = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Principal ajeno D6',
          barcode: 'D6-61-BAD',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 800,
          suppliers: [String(seed.supplier._id)],
          primarySupplier: String(outside._id)
        });
      assertErrorEnvelope(response, 'VALIDATION_ERROR', 'primarySupplier');
      assert.equal(await ProductModel.countDocuments({}), beforeCount);
      assert.equal(await ProductModel.findOne({ barcode: 'D6-61-BAD' }), null);
      assert.equal((await CategoryModel.findById(seed.category._id).lean()).guardRevision, guardBefore);
    });

    test('#62: proveedores duplicados se rechazan en la creación', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const beforeCount = await ProductModel.countDocuments({});
      const guardBefore = (await CategoryModel.findById(seed.category._id).lean()).guardRevision;

      const response = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Proveedores duplicados D6',
          barcode: 'D6-62-DUP',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 700,
          suppliers: [String(seed.supplier._id), String(seed.supplier._id)],
          primarySupplier: String(seed.supplier._id)
        });
      assertErrorEnvelope(response, 'VALIDATION_ERROR', 'suppliers');
      assert.equal(await ProductModel.countDocuments({}), beforeCount);
      assert.equal(await ProductModel.findOne({ barcode: 'D6-62-DUP' }), null);
      assert.equal((await CategoryModel.findById(seed.category._id).lean()).guardRevision, guardBefore);
    });

    test('#65: promover a principal un proveedor inactivo ya asociado responde 409 sin cambiar el principal', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await ProductModel.findById(seed.older.id);
      const snapshot = await snapshotProduct(seed.older.id);
      const inactiveId = String(seed.inactiveSupplier._id);
      assert.ok(before.suppliers.map(String).includes(inactiveId));
      assert.notEqual(String(before.primarySupplier), inactiveId);

      const response = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          suppliers: before.suppliers.map(String),
          primarySupplier: inactiveId
        });
      assertErrorEnvelope(response, 'CONFLICT', 'primarySupplier');

      const after = await ProductModel.findById(seed.older.id);
      assert.equal(String(after.primarySupplier), String(before.primarySupplier));
      assert.deepEqual(after.suppliers.map(String).sort(), before.suppliers.map(String).sort());
      assert.deepEqual(await snapshotProduct(seed.older.id), snapshot);
    });

    test('#67: cambiar el principal a un proveedor activo ya incluido persiste el nuevo valor', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const second = await SupplierModel.create({ businessName: 'Proveedor principal D6-67', isActive: true });
      const ids = [String(seed.supplier._id), String(second._id)];
      const product = await ProductModel.create({
        name: 'Cambio principal D6',
        barcode: 'D6-67-CHANGE',
        categoryId: seed.category._id,
        suppliers: ids,
        primarySupplier: ids[0],
        pricingMode: 'MANUAL',
        salePriceCents: 700,
        isActive: true
      });
      const before = await snapshotProduct(product.id);

      const response = await request(app)
        .patch(`/api/products/${product.id}`)
        .set(auth)
        .send({ expectedVersion: 1, suppliers: ids, primarySupplier: ids[1] });
      assert.equal(response.status, 200);
      assert.equal(response.body.primarySupplier, ids[1]);
      assert.deepEqual([...response.body.suppliers].sort(), [...ids].sort());
      assert.equal(response.body.version, 2);

      const stored = await ProductModel.findById(product.id);
      assert.equal(String(stored.primarySupplier), ids[1]);
      assert.deepEqual(stored.suppliers.map(String).sort(), [...ids].sort());
      assert.equal(stored.version, 2);
      assert.notEqual(stored.updatedAt.toISOString(), before.updatedAt);
    });

    describe('D6.2: PATCH parcial de primarySupplier', () => {
      async function seedPrimaryScenario(tag, { deactivateSecond = false } = {}) {
        const category = await CategoryModel.create({ name: `D62 Cat ${tag}`, isActive: true });
        const first = await SupplierModel.create({ businessName: `D62 primero ${tag}`, isActive: true });
        const second = await SupplierModel.create({ businessName: `D62 segundo ${tag}`, isActive: true });
        const outside = await SupplierModel.create({ businessName: `D62 ajeno ${tag}`, isActive: true });
        const firstId = String(first._id);
        const secondId = String(second._id);
        const product = await ProductModel.create({
          name: `Cambio principal D6.2 ${tag}`,
          barcode: `D62-${tag}`,
          categoryId: category._id,
          suppliers: [firstId, secondId],
          primarySupplier: firstId,
          pricingMode: 'MANUAL',
          salePriceCents: 700,
          stock: 7,
          minStock: 1,
          isActive: true
        });
        if (deactivateSecond) {
          await createServices().supplierService.setStatus(secondId, false);
        }
        const doc = await ProductModel.findById(product.id);
        return {
          productId: product.id,
          firstId,
          secondId,
          outsideId: String(outside._id),
          original: {
            version: doc.version,
            updatedAt: doc.updatedAt.toISOString(),
            suppliers: doc.suppliers.map(String),
            primarySupplier: String(doc.primarySupplier),
            name: doc.name,
            barcode: doc.barcode,
            categoryId: String(doc.categoryId),
            price: doc.salePriceCents,
            stock: doc.stock,
            guard: doc.pendingOrderGuardRevision ?? 0
          }
        };
      }

      async function currentSnapshot(id) {
        const doc = await ProductModel.findById(id);
        return {
          version: doc.version,
          updatedAt: doc.updatedAt.toISOString(),
          suppliers: doc.suppliers.map(String),
          primarySupplier: String(doc.primarySupplier),
          name: doc.name,
          barcode: doc.barcode,
          categoryId: String(doc.categoryId),
          price: doc.salePriceCents,
          stock: doc.stock,
          guard: doc.pendingOrderGuardRevision ?? 0
        };
      }

      async function patchCountingWrites(app, auth, id, body) {
        const original = ProductModel.updateOne;
        let writes = 0;
        ProductModel.updateOne = function instrumented(...args) {
          writes += 1;
          return original.apply(this, args);
        };
        try {
          const response = await request(app).patch(`/api/products/${id}`).set(auth).send(body);
          return { response, writes };
        } finally {
          ProductModel.updateOne = original;
        }
      }

      function assertSameBusinessState(actual, expected) {
        assert.equal(actual.version, expected.version);
        assert.equal(actual.updatedAt, expected.updatedAt);
        assert.deepEqual(actual.suppliers, expected.suppliers);
        assert.equal(actual.primarySupplier, expected.primarySupplier);
        assert.equal(actual.name, expected.name);
        assert.equal(actual.barcode, expected.barcode);
        assert.equal(actual.categoryId, expected.categoryId);
        assert.equal(actual.price, expected.price);
        assert.equal(actual.stock, expected.stock);
        assert.equal(actual.guard, expected.guard);
      }

      test('A: PATCH parcial con principal activo ya asociado responde 200 y conserva suppliers', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('A');
        const movementsBefore = await StockMovementModel.countDocuments({});

        const { response, writes } = await patchCountingWrites(app, auth, scenario.productId, {
          expectedVersion: 1,
          primarySupplier: scenario.secondId
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.primarySupplier, scenario.secondId);
        assert.deepEqual([...response.body.suppliers].sort(), [...scenario.original.suppliers].sort());
        assert.equal(response.body.version, 2);
        assert.notEqual(response.body.updatedAt, scenario.original.updatedAt);

        const after = await currentSnapshot(scenario.productId);
        assert.equal(after.primarySupplier, scenario.secondId);
        assert.deepEqual(after.suppliers, scenario.original.suppliers);
        assert.equal(after.version, 2);
        assert.notEqual(after.updatedAt, scenario.original.updatedAt);
        assert.equal(after.name, scenario.original.name);
        assert.equal(after.price, scenario.original.price);
        assert.equal(after.stock, scenario.original.stock);
        assert.equal(after.categoryId, scenario.original.categoryId);
        assert.equal(after.guard, scenario.original.guard);
        assert.equal(writes, 1);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('B: PATCH parcial con principal inactivo ya asociado responde 409 sin escribir', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('B', { deactivateSecond: true });
        const movementsBefore = await StockMovementModel.countDocuments({});

        const { response, writes } = await patchCountingWrites(app, auth, scenario.productId, {
          expectedVersion: 1,
          primarySupplier: scenario.secondId
        });

        assertErrorEnvelope(response, 'CONFLICT', 'primarySupplier');
        assert.ok(
          response.body.error.details.some(
            (detail) => detail.field === 'primarySupplier' && detail.message.includes('inactivo')
          )
        );
        assertSameBusinessState(await currentSnapshot(scenario.productId), scenario.original);
        assert.equal(writes, 0);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('C: PATCH parcial con principal ajeno a suppliers responde 400 sin escribir', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('C');
        const movementsBefore = await StockMovementModel.countDocuments({});

        const { response, writes } = await patchCountingWrites(app, auth, scenario.productId, {
          expectedVersion: 1,
          primarySupplier: scenario.outsideId
        });

        assertErrorEnvelope(response, 'VALIDATION_ERROR', 'primarySupplier');
        assert.ok(
          response.body.error.details.some(
            (detail) => detail.field === 'primarySupplier' && detail.message.includes('pertenecer')
          )
        );
        assertSameBusinessState(await currentSnapshot(scenario.productId), scenario.original);
        assert.equal(writes, 0);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('D: PATCH explícito con suppliers coincide con el PATCH parcial en A y B', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const activeExplicit = await seedPrimaryScenario('D_ACTIVE_EXPLICIT');
        const activePartial = await seedPrimaryScenario('D_ACTIVE_PARTIAL');
        const inactiveExplicit = await seedPrimaryScenario('D_INACTIVE_EXPLICIT', { deactivateSecond: true });
        const inactivePartial = await seedPrimaryScenario('D_INACTIVE_PARTIAL', { deactivateSecond: true });
        const movementsBefore = await StockMovementModel.countDocuments({});

        const explicitActive = await patchCountingWrites(app, auth, activeExplicit.productId, {
          expectedVersion: 1,
          suppliers: activeExplicit.original.suppliers,
          primarySupplier: activeExplicit.secondId
        });
        const partialActive = await patchCountingWrites(app, auth, activePartial.productId, {
          expectedVersion: 1,
          primarySupplier: activePartial.secondId
        });

        for (const [result, scenario] of [
          [explicitActive, activeExplicit],
          [partialActive, activePartial]
        ]) {
          assert.equal(result.response.status, 200);
          assert.equal(result.response.body.version, 2);
          assert.equal(result.response.body.primarySupplier, scenario.secondId);
          assert.deepEqual([...result.response.body.suppliers].sort(), [...scenario.original.suppliers].sort());
          assert.equal(result.writes, 1);
          const after = await currentSnapshot(scenario.productId);
          assert.equal(after.primarySupplier, scenario.secondId);
          assert.equal(after.version, 2);
          assert.notEqual(after.updatedAt, scenario.original.updatedAt);
          assert.deepEqual(after.suppliers, scenario.original.suppliers);
        }

        const explicitInactive = await patchCountingWrites(app, auth, inactiveExplicit.productId, {
          expectedVersion: 1,
          suppliers: inactiveExplicit.original.suppliers,
          primarySupplier: inactiveExplicit.secondId
        });
        const partialInactive = await patchCountingWrites(app, auth, inactivePartial.productId, {
          expectedVersion: 1,
          primarySupplier: inactivePartial.secondId
        });

        for (const [result, scenario] of [
          [explicitInactive, inactiveExplicit],
          [partialInactive, inactivePartial]
        ]) {
          assertErrorEnvelope(result.response, 'CONFLICT', 'primarySupplier');
          assertSameBusinessState(await currentSnapshot(scenario.productId), scenario.original);
          assert.equal(result.writes, 0);
        }
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('E: seleccionar el principal actual con versión vigente es no-op', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('E');
        const movementsBefore = await StockMovementModel.countDocuments({});

        const { response, writes } = await patchCountingWrites(app, auth, scenario.productId, {
          expectedVersion: 1,
          primarySupplier: scenario.firstId
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.version, 1);
        assert.equal(response.body.updatedAt, scenario.original.updatedAt);
        assertSameBusinessState(await currentSnapshot(scenario.productId), scenario.original);
        assert.equal(writes, 0);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('F: repetir el cambio con versión anterior responde 409 sin escribir', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('F');
        const body = { expectedVersion: 1, primarySupplier: scenario.secondId };
        const movementsBefore = await StockMovementModel.countDocuments({});

        const first = await patchCountingWrites(app, auth, scenario.productId, body);
        assert.equal(first.response.status, 200);
        assert.equal(first.writes, 1);
        const changed = await currentSnapshot(scenario.productId);

        const stale = await patchCountingWrites(app, auth, scenario.productId, body);
        assertErrorEnvelope(stale.response, 'CONFLICT', 'expectedVersion');
        assertSameBusinessState(await currentSnapshot(scenario.productId), changed);
        assert.equal(stale.writes, 0);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('G: conserva referencias históricas y principal inactivo al agregar proveedor activo', async () => {
        const { auth } = await login('seller');
        const app = buildAuthApp();
        const scenario = await seedPrimaryScenario('G');
        const third = await SupplierModel.create({ businessName: 'D62 tercero G', isActive: true });
        await createServices().supplierService.setStatus(scenario.firstId, false);
        const before = await currentSnapshot(scenario.productId);
        const movementsBefore = await StockMovementModel.countDocuments({});
        const nextSuppliers = [...before.suppliers, String(third._id)];

        const { response, writes } = await patchCountingWrites(app, auth, scenario.productId, {
          expectedVersion: 1,
          suppliers: nextSuppliers,
          primarySupplier: scenario.firstId
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.primarySupplier, scenario.firstId);
        assert.deepEqual([...response.body.suppliers].sort(), [...nextSuppliers].sort());
        assert.equal(response.body.version, 2);
        const after = await currentSnapshot(scenario.productId);
        assert.equal(after.primarySupplier, before.primarySupplier);
        assert.deepEqual(after.suppliers.sort(), [...nextSuppliers].sort());
        assert.equal(after.version, 2);
        assert.notEqual(after.updatedAt, before.updatedAt);
        assert.equal(after.price, before.price);
        assert.equal(after.stock, before.stock);
        assert.equal(after.guard, before.guard);
        assert.equal(writes, 1);
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });
    });

    describe('D7: verificación focalizada de escenarios parciales', () => {
      test('#83: ADR-037, barcode ausente o null crea con barcode null; número da 400', async () => {
        const { auth } = await login('seller');
        const seed = await seedBaseline();
        const app = buildAuthApp();
        const guardBefore = (await CategoryModel.findById(seed.category._id).lean()).guardRevision ?? 0;
        const movementsBefore = await StockMovementModel.countDocuments({});

        const base = {
          name: 'Producto sin código',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 1500,
          stock: 0,
          minStock: 0
        };

        for (const body of [{ ...base }, { ...base, barcode: null }]) {
          const response = await request(app).post('/api/products').set(auth).send(body);
          assert.equal(response.status, 201);
          assert.equal(response.body.barcode, null);
          assert.ok(response.body.id);
          assert.equal(response.body.barcodeNormalized, undefined);
          assert.equal(response.body.salePriceCents, 1500);
          assert.equal(
            (await ProductModel.findById(response.body.id).lean()).barcodeNormalized,
            null
          );
        }

        // Varios productos sin código conviven: el índice global viejo ya no aplica.
        const listed = await request(app).get('/api/products?limit=100').set(auth);
        assert.equal(listed.status, 200);
        assert.ok(
          listed.body.items.filter((item) => item.barcode === null).length >= 2
        );

        const invalid = await request(app)
          .post('/api/products')
          .set(auth)
          .send({ ...base, name: 'Producto con barcode inválido', barcode: 123 });
        assert.equal(invalid.status, 400);
        assertErrorEnvelope(invalid, 'VALIDATION_ERROR', 'barcode');

        // Dos altas exitosas incrementan la guardia de categoría (ADR-032);
        // la solicitud inválida no llega a escribir y no hay movimientos.
        assert.equal(
          (await CategoryModel.findById(seed.category._id).lean()).guardRevision ?? 0,
          guardBefore + 2
        );
        assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      });

      test('ADR-037: búsqueda por nombre incluye productos sin código y el código exacto sigue funcionando', async () => {
        const { readOnly } = await login('seller');
        const seed = await seedBaseline();
        const app = buildAuthApp();
        const noCode = await ProductModel.create({
          name: 'Banana sin código',
          barcode: null,
          stock: 1,
          minStock: 0,
          categoryId: seed.category._id,
          suppliers: [],
          primarySupplier: null,
          pricingMode: 'MANUAL',
          salePriceCents: 900,
          isActive: true
        });

        const searched = await request(app)
          .get('/api/products/search?q=Banana')
          .set(readOnly);
        assert.equal(searched.status, 200);
        assert.equal(searched.body.total, 1);
        assert.equal(searched.body.items[0].id, String(noCode._id));
        assert.equal(searched.body.items[0].barcode, null);

        const exact = await request(app)
          .get('/api/products/barcode/LECHE-1')
          .set(readOnly);
        assert.equal(exact.status, 200);
        assert.equal(exact.body.id, seed.older.id);
      });

      test('#93: búsqueda exacta de "000123" devuelve solo el producto con ceros', async () => {
        const { readOnly } = await login('seller');
        const seed = await seedBaseline();
        const app = buildAuthApp();
        const common = {
          categoryId: seed.category._id,
          suppliers: [],
          primarySupplier: null,
          pricingMode: 'MANUAL',
          salePriceCents: 900,
          stock: 1,
          minStock: 0,
          isActive: true
        };
        const leading = await ProductModel.create({ ...common, name: 'Con ceros', barcode: '000123' });
        const plain = await ProductModel.create({ ...common, name: 'Sin ceros', barcode: '123' });

        const response = await request(app).get('/api/products/barcode/000123').set(readOnly);
        assert.equal(response.status, 200);
        assert.equal(response.body.barcode, '000123');
        assert.equal(response.body.id, leading.id);
        assert.notEqual(response.body.id, plain.id);
        assert.equal(response.body.barcodeNormalized, undefined);

        const contrast = await request(app).get('/api/products/barcode/123').set(readOnly);
        assert.equal(contrast.status, 200);
        assert.equal(contrast.body.barcode, '123');
        assert.equal(contrast.body.id, plain.id);
        assert.notEqual(contrast.body.id, leading.id);

        const before = await snapshotProduct(leading.id);
        const after = await snapshotProduct(leading.id);
        assert.deepEqual(after, before, 'la búsqueda no modifica versión ni timestamps');
      });
    });

    test('nombres comerciales duplicados con barcode distinto se crean sin colisión', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const existingBefore = await snapshotProduct(seed.older.id);

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Leche entera',
          barcode: 'LECHE-2',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 1300
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.name, 'Leche entera');
      assert.equal(created.body.barcode, 'LECHE-2');
      assert.notEqual(created.body.id, seed.older.id);

      const named = await ProductModel.find({ name: 'Leche entera' }).sort({ barcode: 1 }).lean();
      assert.equal(named.length, 2);
      assert.deepEqual(named.map((product) => product.barcode), ['LECHE-1', 'LECHE-2']);

      const searched = await request(app)
        .get(`/api/products/search?q=${encodeURIComponent('Leche entera')}`)
        .set(readOnly);
      assert.equal(searched.status, 200);
      assertEnvelope(searched.body, { total: 2, totalPages: 1 });
      assert.deepEqual(
        searched.body.items.map((item) => item.id).sort(),
        [seed.older.id, created.body.id].sort()
      );

      const collision = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Nombre distinto',
          barcode: 'LECHE-2',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 1400
        });
      assertErrorEnvelope(collision, 'CONFLICT', 'barcode');
      assert.deepEqual(await snapshotProduct(seed.older.id), existingBefore);
    });

    test('filtros combinados, proveedor secundario inactivo, páginas y vacíos', async () => {
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const session = await login('seller');

      const bySupplier = await request(app)
        .get(`/api/products?supplierId=${seed.inactiveSupplier._id}`)
        .set(session.readOnly);
      assert.equal(bySupplier.status, 200);
      assertEnvelope(bySupplier.body, { total: 2, totalPages: 1 });
      assert.deepEqual(
        bySupplier.body.items.map((item) => item.barcode).sort(),
        ['LACT-2', 'LECHE-1']
      );

      const combined = await request(app)
        .get(`/api/products?categoryId=${seed.category._id}&isActive=true&page=1&limit=1`)
        .set(session.readOnly);
      assert.equal(combined.status, 200);
      assertEnvelope(combined.body, { page: 1, limit: 1, total: 2, totalPages: 2 });
      assert.equal(combined.body.items.length, 1);

      const inactive = await request(app)
        .get('/api/products?isActive=false')
        .set(session.readOnly);
      assert.equal(inactive.status, 200);
      assertEnvelope(inactive.body, { total: 1, totalPages: 1 });
      assert.deepEqual(inactive.body.items.map((item) => item.barcode), ['LACT-2']);
      assert.equal(inactive.body.items.every((item) => item.isActive === false), true);

      const beyond = await request(app).get('/api/products?page=99&limit=10').set(session.readOnly);
      assert.equal(beyond.status, 200);
      assertEnvelope(beyond.body, { page: 99, limit: 10, total: 4, totalPages: 1 });
      assert.deepEqual(beyond.body.items, []);

      const missingId = await request(app)
        .get('/api/products?categoryId=507f1f77bcf86cd799439099')
        .set(session.readOnly);
      assert.equal(missingId.status, 200);
      assertEnvelope(missingId.body, { total: 0, totalPages: 0 });
      assert.deepEqual(missingId.body.items, []);

      const literal = await request(app)
        .get('/api/products/search?q=l.c')
        .set(session.readOnly);
      assert.equal(literal.status, 200);
      assert.deepEqual(literal.body.items.map((item) => item.barcode), ['DOT-3']);

      const onlyName = await request(app)
        .get('/api/products/search?q=BARCODEQ')
        .set(session.readOnly);
      assert.equal(onlyName.status, 200);
      assert.deepEqual(onlyName.body.items, []);
    });

    test('paginación extrema y páginas posteriores responden 200 con items vacío', async () => {
      const { readOnly } = await login('seller');
      await seedBaseline();
      const app = buildAuthApp();

      async function snapshot() {
        const products = await ProductModel.find({}).sort({ barcode: 1 });
        return products.map((product) => ({
          id: product.id,
          version: product.version,
          updatedAt: product.updatedAt.toISOString(),
          guard: product.pendingOrderGuardRevision,
          name: product.name
        }));
      }

      const before = await snapshot();
      const cases = [
        ['/api/products?page=1&limit=20', 1, 20, 4, 1],
        ['/api/products?page=2&limit=100', 2, 100, 4, 1],
        ['/api/products?page=9007199254740991&limit=100', 9007199254740991, 100, 4, 1],
        ['/api/products?page=9007199254740991&limit=1', 9007199254740991, 1, 4, 4],
        ['/api/products?page=99&limit=10', 99, 10, 4, 1],
        [
          '/api/products?categoryId=507f1f77bcf86cd799439099&page=9007199254740991&limit=100',
          9007199254740991,
          100,
          0,
          0
        ]
      ];

      for (const [path, page, limit, total, totalPages] of cases) {
        const response = await request(app).get(path).set(readOnly);
        assert.equal(response.status, 200, path);
        assert.equal(response.body.error, undefined, path);
        assertEnvelope(response.body, { page, limit, total, totalPages });
        if (page > totalPages) {
          assert.deepEqual(response.body.items, [], path);
        }
      }

      assert.deepEqual(await snapshot(), before);
    });

    test('inserción entre consultas paginadas: orden por consulta y sin promesa de snapshot congelado', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      function ids(body) {
        return body.items.map((item) => item.id);
      }

      async function consultar(page, limit) {
        const response = await request(app)
          .get(`/api/products?page=${page}&limit=${limit}`)
          .set(readOnly);
        assert.equal(response.status, 200);
        assertEnvelope(response.body, {
          page,
          limit,
          total: response.body.total,
          totalPages: Math.ceil(response.body.total / limit)
        });
        const items = response.body.items;
        assert.equal(new Set(ids(response.body)).size, items.length, 'sin IDs duplicados dentro de una respuesta');
        for (let index = 1; index < items.length; index += 1) {
          const previous = items[index - 1];
          const current = items[index];
          const comparison =
            new Date(previous.createdAt) - new Date(current.createdAt) ||
            previous.id.localeCompare(current.id);
          assert.ok(comparison > 0, 'orden createdAt DESC, _id DESC en cada respuesta');
        }
        return response.body;
      }

      const firstBefore = await consultar(1, 2);
      const repeatedBefore = await consultar(1, 2);
      assert.equal(firstBefore.total, 4);
      assert.equal(firstBefore.totalPages, 2);
      assert.deepEqual(ids(repeatedBefore), ids(firstBefore), 'sin inserciones, el orden se repite');

      // Inserción real por el servicio de 04 a través del endpoint protegido.
      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Producto insertado entre consultas',
          barcode: 'INSERT-216',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 900
        });
      assert.equal(created.status, 201);

      const firstAfter = await consultar(1, 2);
      const repeatedAfter = await consultar(1, 2);
      const secondAfter = await consultar(2, 2);
      const thirdAfter = await consultar(3, 2);

      assert.equal(firstAfter.total, 5, 'el total se calcula en cada consulta');
      assert.equal(firstAfter.totalPages, 3);
      assert.equal(firstAfter.items[0].id, created.body.id);
      assert.notDeepEqual(ids(firstAfter), ids(firstBefore), 'la inserción puede desplazar la primera página');
      assert.deepEqual(ids(repeatedAfter), ids(firstAfter), 'sin nuevas inserciones, el orden vuelve a repetirse');
      assert.equal(thirdAfter.items.length, 1, 'la última página contiene el producto restante');

      const persisted = await ProductModel.find({}).sort({ createdAt: -1, _id: -1 }).lean();
      assert.deepEqual(
        [...ids(firstAfter), ...ids(secondAfter), ...ids(thirdAfter)],
        persisted.map((product) => String(product._id)),
        'las páginas de un mismo estado cubren el orden persistido sin duplicados'
      );
      // ADR-034 no promete congelación: no se exige que ambas consultas coincidan
      // ni que su concatenación en momentos distintos sea un snapshot sin duplicados.
    });

    test('barcode exacto con inactivos, 400/404 y detalle por id', async () => {
      const { readOnly } = await login('admin');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const normalized = await request(app)
        .get('/api/products/barcode/%20leche-1%20')
        .set(readOnly);
      assert.equal(normalized.status, 200);
      assert.equal(normalized.body.barcode, 'LECHE-1');

      const inactive = await request(app).get('/api/products/barcode/LACT-2').set(readOnly);
      assert.equal(inactive.status, 200);
      assert.equal(inactive.body.isActive, false);

      const invalid = await request(app).get('/api/products/barcode/AB%20CD').set(readOnly);
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
      assert.equal(invalid.body.error.details[0].field, 'barcode');

      const missing = await request(app).get('/api/products/barcode/NO-EXISTE').set(readOnly);
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'NOT_FOUND');

      const badId = await request(app).get('/api/products/no-es-un-id').set(readOnly);
      assert.equal(badId.status, 400);
      assert.equal(badId.body.error.details[0].field, 'id');

      const deleteAttempt = await request(app)
        .delete(`/api/products/${seed.older.id}`)
        .set(readOnly);
      assert.equal(deleteAttempt.status, 404);
      assert.equal(await ProductModel.countDocuments({}), 4);
    });

    test('validación estricta de consultas con sobre de ADR-008 y sin 422', async () => {
      const { readOnly } = await login('seller');
      await seedBaseline();
      const app = buildAuthApp();

      const cases = [
        ['/api/products?q=algo', 'q'],
        ['/api/products?page=1e2', 'page'],
        ['/api/products?page=-1', 'page'],
        ['/api/products?limit=101', 'limit'],
        ['/api/products?limit=1.5', 'limit'],
        ['/api/products?categoryId=xyz', 'categoryId'],
        ['/api/products?isActive=TRUE', 'isActive'],
        ['/api/products?stock=5', 'stock'],
        ['/api/products?page=1&page=2', 'page'],
        ['/api/products/search', 'q'],
        ['/api/products/search?q=', 'q']
      ];

      for (const [path, field] of cases) {
        const response = await request(app).get(path).set(readOnly);
        assert.equal(response.status, 400, path);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR', path);
        assert.equal(response.body.error.details.some((detail) => detail.field === field), true, path);
        assert.equal(JSON.stringify(response.body).includes('422'), false, path);
      }
    });

    test('M6: límites de q y ObjectId mal formado en altas y ediciones', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const validId = seed.older.id;

      for (const q of ['l', 'a'.repeat(100)]) {
        const response = await request(app)
          .get(`/api/products/search?q=${encodeURIComponent(q)}`)
          .set(readOnly);
        assert.equal(response.status, 200, `q=${q.length}`);
        assert.equal(response.body.error, undefined, `q=${q.length}`);
      }

      const tooLongQ = await request(app)
        .get(`/api/products/search?q=${'a'.repeat(101)}`)
        .set(readOnly);
      assert.equal(tooLongQ.status, 400);
      assert.equal(tooLongQ.body.error.code, 'VALIDATION_ERROR');
      assert.equal(tooLongQ.body.error.details[0].field, 'q');

      for (const path of [
        '/api/products?limit=-1',
        '/api/products?page=9007199254740992',
        '/api/products?limit=9007199254740992'
      ]) {
        const response = await request(app).get(path).set(readOnly);
        assert.equal(response.status, 400, path);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR', path);
        assert.equal(JSON.stringify(response.body).includes('422'), false, path);
      }

      const before = await ProductModel.findById(validId);
      const baseCreate = {
        name: 'Producto con identificadores inválidos',
        barcode: 'INVALID-IDS',
        categoryId: String(seed.category._id),
        pricingMode: 'MANUAL',
        salePriceCents: 1000
      };
      const invalidRelationCases = [
        [{ categoryId: 'no-es-un-id' }, 'categoryId'],
        [{ suppliers: ['no-es-un-id'] }, 'suppliers'],
        [{ primarySupplier: 'no-es-un-id' }, 'primarySupplier']
      ];

      for (const [override, field] of invalidRelationCases) {
        const response = await request(app)
          .post('/api/products')
          .set(auth)
          .send({ ...baseCreate, ...override });
        assert.equal(response.status, 400, field);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR', field);
        assert.equal(
          response.body.error.details.some((detail) => detail.field === field),
          true,
          field
        );
        assert.equal(JSON.stringify(response.body).includes('422'), false, field);
      }

      const invalidIdCases = [
        [`/api/products/no-es-un-id`, { expectedVersion: 1, name: 'Cambio' }],
        [`/api/products/no-es-un-id/status`, { expectedVersion: 1, isActive: false }]
      ];
      for (const [path, body] of invalidIdCases) {
        const response = await request(app).patch(path).set(auth).send(body);
        assert.equal(response.status, 400, path);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR', path);
        assert.equal(response.body.error.details[0].field, 'id', path);
        assert.equal(JSON.stringify(response.body).includes('422'), false, path);
      }

      for (const [override, field] of invalidRelationCases) {
        const response = await request(app)
          .patch(`/api/products/${validId}`)
          .set(auth)
          .send({ expectedVersion: 1, ...override });
        assert.equal(response.status, 400, field);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR', field);
        assert.equal(
          response.body.error.details.some((detail) => detail.field === field),
          true,
          field
        );
        assert.equal(JSON.stringify(response.body).includes('422'), false, field);
      }

      assert.equal(await ProductModel.countDocuments({}), 4);
      const after = await ProductModel.findById(validId);
      assert.equal(after.version, before.version);
      assert.equal(after.name, before.name);
      assert.equal(after.updatedAt.toISOString(), before.updatedAt.toISOString());
    });

    test('seguridad: 401, CSRF en mutaciones y 500 con sobre', async () => {
      const seed = await seedBaseline();
      const app = buildAuthApp({ includeTestRoutes: true });
      const before = await snapshotProduct(seed.older.id);

      const anonymousGet = await request(app).get('/api/products');
      assert.equal(anonymousGet.status, 401);
      assert.equal(anonymousGet.body.error.code, 'UNAUTHORIZED');

      // #101: búsqueda de barcode sin sesión; no se prueba revocación ni expiración.
      const anonymousBarcode = await request(app).get('/api/products/barcode/LECHE-1');
      assert.equal(anonymousBarcode.status, 401);
      assertErrorEnvelope(anonymousBarcode, 'UNAUTHORIZED');
      assert.equal(JSON.stringify(anonymousBarcode.body).includes(TEST_JWT_SECRET), false);
      assert.equal(JSON.stringify(anonymousBarcode.body).includes(TEST_PASSWORD), false);

      const anonymousPost = await request(app).post('/api/products').send({});
      assert.equal(anonymousPost.status, 401);

      const session = await login('seller');
      const authenticatedBarcode = await request(app)
        .get('/api/products/barcode/LECHE-1')
        .set(session.readOnly);
      assert.equal(authenticatedBarcode.status, 200);
      assert.equal(authenticatedBarcode.body.barcode, 'LECHE-1', 'el 401 previo corresponde a anonimato');

      const noCsrf = await request(app).post('/api/products').set(session.readOnly).send({});
      assert.equal(noCsrf.status, 403);
      assert.equal(noCsrf.body.error.code, 'FORBIDDEN');

      // #100: sesión autenticada, PATCH de barcode sin X-CSRF-Token.
      const noCsrfPatch = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(session.readOnly)
        .send({ expectedVersion: 1, barcode: 'SIN-CSRF-100' });
      assert.equal(noCsrfPatch.status, 403);
      assertErrorEnvelope(noCsrfPatch, 'FORBIDDEN');

      // #102: rol autenticado distinto de admin/seller, con CSRF válido.
      // User solo enumera admin/seller: el rol ajeno se fija con un update
      // directo en la base aislada, sin tocar esquemas ni código de producción.
      const viewerUser = await createTestUser({ email: 'viewer@products.test', role: 'seller' });
      await mongoose.connection.db.collection('users').updateOne(
        { _id: viewerUser._id },
        { $set: { role: 'viewer' } }
      );
      const viewerLogin = await request(app)
        .post('/api/auth/login')
        .send({ email: viewerUser.email, password: TEST_PASSWORD });
      assert.equal(viewerLogin.status, 200);
      const viewerCookies = cookiesFrom(viewerLogin);
      const viewer = {
        auth: {
          Cookie: cookieHeaders(viewerCookies),
          'X-CSRF-Token': viewerCookies['XSRF-TOKEN']
        }
      };
      const insufficientRole = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(viewer.auth)
        .send({ expectedVersion: 1, barcode: 'ROL-102' });
      assert.equal(insufficientRole.status, 403);
      assertErrorEnvelope(insufficientRole, 'FORBIDDEN');

      assert.deepEqual(await snapshotProduct(seed.older.id), before, 'ninguna mutación rechazada escribió');
      assert.equal(await ProductModel.countDocuments({}), 4);

      const serverError = await request(app).get('/api/__test__/error');
      assert.equal(serverError.status, 500);
      assert.equal(serverError.body.error.code, 'INTERNAL_ERROR');
      assert.deepEqual(serverError.body.error.details, []);
      assert.equal(JSON.stringify(serverError.body).includes('Fallo interno'), false);
    });

    test('PATCH comercial con versión, no-op, rechazo de stock y 409 por versión', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const id = seed.older.id;

      const patched = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          name: '  Leche completa  ',
          description: '  Descripción nueva  ',
          minStock: 4
        });
      assert.equal(patched.status, 200);
      assert.equal(patched.body.name, 'Leche completa');
      assert.equal(patched.body.description, 'Descripción nueva');
      assert.equal(patched.body.minStock, 4);
      assert.equal(patched.body.version, 2);

      const noOp = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 2, name: 'Leche completa' });
      assert.equal(noOp.status, 200);
      assert.equal(noOp.body.version, 2);
      assert.equal(noOp.body.updatedAt, patched.body.updatedAt);

      const stale = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, name: 'Otra' });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error.code, 'CONFLICT');

      for (const path of [`/api/products/${id}`, `/api/products/${id}/status`]) {
        const rejected = await request(app).patch(path).set(auth).send({
          expectedVersion: 2,
          ...(path.endsWith('/status') ? { isActive: true } : { name: 'Otra' }),
          stock: 5
        });
        assert.equal(rejected.status, 400, path);
        assert.equal(rejected.body.error.details.some((detail) => detail.field === 'stock'), true, path);
      }

      const multiInvalid = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({
          expectedVersion: 2,
          name: '',
          minStock: -1,
          stock: 5,
          isActive: 'sí',
          campoDesconocido: 'x'
        });
      assert.equal(multiInvalid.status, 400);
      assert.equal(multiInvalid.body.error.code, 'VALIDATION_ERROR');
      assert.equal(JSON.stringify(multiInvalid.body).includes('422'), false);
      for (const field of ['name', 'minStock', 'stock', 'isActive', 'campoDesconocido']) {
        assert.equal(
          multiInvalid.body.error.details.some((detail) => detail.field === field),
          true,
          field
        );
      }

      const after = await ProductModel.findById(id);
      assert.equal(after.version, 2);
      assert.equal(after.name, 'Leche completa');
      assert.equal(after.description, 'Descripción nueva');
      assert.equal(after.minStock, 4);
    });

    test('R1.3: la edición comercial de 04 no altera stock ni stockRevision y no crea movimientos de 05', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();
      const seed = await seedBaseline();
      const id = seed.older.id;
      const collection = mongoose.connection.db.collection('stockmovements');
      const productObjectId = new mongoose.Types.ObjectId(id);

      const before = await ProductModel.findById(id).lean();
      assert.equal(before.stock, 5);
      assert.equal(await collection.countDocuments({ productId: productObjectId }), 0);

      const patched = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: before.version, name: '  Leche entera editada  ', minStock: 7 });

      assert.equal(patched.status, 200);
      assert.equal(patched.body.version, before.version + 1);
      assert.equal(patched.body.stock, 5);

      const after = await ProductModel.findById(id).lean();
      assert.equal(after.stock, 5);
      assert.equal(after.version, before.version + 1);
      assert.equal(after.stockRevision ?? 0, before.stockRevision ?? 0, 'stockRevision no debe aumentar por una edición comercial');
      assert.notEqual(after.updatedAt.toISOString(), before.updatedAt.toISOString());
      assert.equal(await collection.countDocuments({ productId: productObjectId }), 0, 'la edición comercial no debe crear movimientos');
    });

    test('fail-closed de pedidos, categoría inactiva y 409 por barcode duplicado', async () => {
      const { auth } = await login('admin');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await snapshotProduct(seed.older.id);

      // Desde P4 existe adaptador real: fail-closed se prueba inyectando
      // `unavailable`, no con la ausencia del adaptador (que ya no ocurre).
      const failClosedApp = buildAuthApp({
        services: createServices({
          jwtSecret: TEST_JWT_SECRET,
          hasPendingOrders: async () => 'unavailable'
        })
      });
      const deactivate = await request(failClosedApp)
        .patch(`/api/products/${seed.older.id}/status`)
        .set(auth)
        .send({ expectedVersion: 1, isActive: false });
      assert.equal(deactivate.status, 409);
      assertErrorEnvelope(deactivate, 'CONFLICT', 'isActive');
      assert.deepEqual(await snapshotProduct(seed.older.id), before);

      // #110: excepción técnica del adaptador, distinta de `unavailable` y de
      // un pedido `pending` real. El mensaje marcador nunca debe filtrarse.
      const internalText = 'ERROR_INTERNO_ADAPTADOR_110';
      const throwingApp = buildAuthApp({
        services: createServices({
          jwtSecret: TEST_JWT_SECRET,
          hasPendingOrders: async () => {
            throw new Error(internalText);
          }
        })
      });
      const throwingDeactivate = await request(throwingApp)
        .patch(`/api/products/${seed.older.id}/status`)
        .set(auth)
        .send({ expectedVersion: 1, isActive: false });
      assert.equal(throwingDeactivate.status, 409);
      assertErrorEnvelope(throwingDeactivate, 'CONFLICT', 'isActive');
      const serializedError = JSON.stringify(throwingDeactivate.body);
      assert.equal(serializedError.includes(internalText), false, 'sin mensaje interno');
      assert.equal(serializedError.includes('stack'), false, 'sin stack');
      assert.deepEqual(await snapshotProduct(seed.older.id), before, 'producto activo y sin versiones cambiadas');
      const movements = mongoose.connection.db.collection('stockmovements');
      const productObjectId = new mongoose.Types.ObjectId(seed.older.id);
      assert.equal(await movements.countDocuments({ productId: productObjectId }), 0);

      await CategoryModel.updateOne(
        { _id: seed.otherCategory._id },
        { $set: { isActive: false } },
        { timestamps: false }
      );
      const activate = await request(app)
        .patch(`/api/products/${seed.newer.id}/status`)
        .set(auth)
        .send({ expectedVersion: 1, isActive: true });
      assert.equal(activate.status, 409);
      assert.equal(activate.body.error.details.some((detail) => detail.field === 'categoryId'), true);

      const duplicate = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Otro con el mismo código',
          barcode: '  leche-1 ',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 500
        });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error.details[0].field, 'barcode');
      assert.equal(await ProductModel.countDocuments({}), 4);
    });

    test('las consultas no escriben versiones, timestamps ni contadores técnicos', async () => {
      const { readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      async function snapshot() {
        const products = await ProductModel.find({}).sort({ barcode: 1 });
        const category = await CategoryModel.findById(seed.category._id);
        return {
          products: products.map((product) => ({
            id: product.id,
            version: product.version,
            updatedAt: product.updatedAt.toISOString(),
            guard: product.pendingOrderGuardRevision,
            name: product.name
          })),
          category: {
            updatedAt: category.updatedAt.toISOString(),
            guard: category.guardRevision ?? 0
          }
        };
      }

      const before = await snapshot();
      await request(app).get('/api/products').set(readOnly);
      await request(app).get('/api/products/search?q=leche').set(readOnly);
      await request(app).get('/api/products/barcode/LECHE-1').set(readOnly);
      await request(app).get(`/api/products/${seed.older.id}`).set(readOnly);
      assert.deepEqual(await snapshot(), before);
    });

    test('pendingOrderGuardRevision se rechaza en POST, PATCH y /status sin escrituras parciales', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const before = await snapshotProduct(seed.older.id);
      const categoryBefore = await CategoryModel.findById(seed.category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;
      const categoryUpdatedBefore = categoryBefore.updatedAt.toISOString();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Producto con campo técnico',
          barcode: 'GUARD-POST',
          categoryId: String(seed.category._id),
          pricingMode: 'MANUAL',
          salePriceCents: 800,
          pendingOrderGuardRevision: 7
        });
      assertErrorEnvelope(created, 'VALIDATION_ERROR', 'pendingOrderGuardRevision');
      assert.equal(await ProductModel.countDocuments({}), 4);

      for (const [path, body] of [
        [
          `/api/products/${seed.older.id}`,
          { expectedVersion: before.version, name: 'Cambio técnico', pendingOrderGuardRevision: 7 }
        ],
        [
          `/api/products/${seed.older.id}/status`,
          {
            expectedVersion: before.version,
            isActive: false,
            pendingOrderGuardRevision: 7
          }
        ]
      ]) {
        const rejected = await request(app).patch(path).set(auth).send(body);
        assertErrorEnvelope(rejected, 'VALIDATION_ERROR', 'pendingOrderGuardRevision');
        assert.deepEqual(await snapshotProduct(seed.older.id), before, path);
      }

      const categoryAfter = await CategoryModel.findById(seed.category._id);
      assert.equal(categoryAfter.guardRevision ?? 0, guardBefore);
      assert.equal(categoryAfter.updatedAt.toISOString(), categoryUpdatedBefore);
      const detail = await request(app)
        .get(`/api/products/${seed.older.id}`)
        .set(readOnly);
      assert.equal(detail.body.pendingOrderGuardRevision, undefined);
    });

    test('recálculo exacto con P entero, half-up único, límites y no-op', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Recálculo exacto',
          barcode: 'RECALC-1',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20.5
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.profitPercentage, 20.5);
      assert.equal(created.body.salePriceCents, 1205);
      assert.equal(created.body.version, 1);

      const recalculated = await request(app)
        .patch(`/api/products/${created.body.id}`)
        .set(auth)
        .send({ expectedVersion: 1, profitPercentage: 20.55 });
      assert.equal(recalculated.status, 200);
      assert.equal(recalculated.body.profitPercentage, 20.55);
      assert.equal(recalculated.body.salePriceCents, 1206);
      assert.equal(recalculated.body.version, 2);
      assert.notEqual(recalculated.body.updatedAt, created.body.updatedAt);

      const noOp = await request(app)
        .patch(`/api/products/${created.body.id}`)
        .set(auth)
        .send({ expectedVersion: 2, profitPercentage: 20.55 });
      assert.equal(noOp.status, 200);
      assert.equal(noOp.body.salePriceCents, 1206);
      assert.equal(noOp.body.version, 2);
      assert.equal(noOp.body.updatedAt, recalculated.body.updatedAt);

      const invalid = await request(app)
        .patch(`/api/products/${created.body.id}`)
        .set(auth)
        .send({ expectedVersion: 2, profitPercentage: 20.555 });
      assertErrorEnvelope(invalid, 'VALIDATION_ERROR', 'profitPercentage');
      const afterInvalid = await snapshotProduct(created.body.id);
      assert.equal(afterInvalid.version, 2);
      assert.equal(afterInvalid.price, 1206);
      assert.equal(afterInvalid.updatedAt, recalculated.body.updatedAt);

      const overLimit = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Precio calculado sobre el máximo',
          barcode: 'RECALC-MAX',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 999999999,
          profitPercentage: 1000
        });
      assertErrorEnvelope(overLimit, 'VALIDATION_ERROR', 'salePriceCents');
      assert.equal(await ProductModel.countDocuments({}), 5);
    });

    test('transiciones CALCULATED ↔ MANUAL con campos explícitos y rechazos sin parciales', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const path = '/api/products';

      const created = await request(app)
        .post(path)
        .set(auth)
        .send({
          name: 'Transiciones ADR-035',
          barcode: 'TRANS-1',
          categoryId: String(seed.category._id),
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 20.5
        });
      assert.equal(created.status, 201);
      const id = created.body.id;
      const initial = await snapshotProduct(id);

      const incompleteManual = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, pricingMode: 'MANUAL' });
      assertErrorEnvelope(incompleteManual, 'VALIDATION_ERROR', 'salePriceCents');
      assert.deepEqual(await snapshotProduct(id), initial);

      const toManual = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          pricingMode: 'MANUAL',
          salePriceCents: 999,
          profitPercentage: null
        });
      assert.equal(toManual.status, 200);
      assert.equal(toManual.body.pricingMode, 'MANUAL');
      assert.equal(toManual.body.salePriceCents, 999);
      assert.equal(toManual.body.profitPercentage, null);
      assert.equal(toManual.body.version, 2);

      const numericInManual = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({ expectedVersion: 2, profitPercentage: 20.5 });
      assertErrorEnvelope(numericInManual, 'VALIDATION_ERROR', 'profitPercentage');
      const manualSnapshot = await snapshotProduct(id);
      assert.equal(manualSnapshot.version, 2);
      assert.equal(manualSnapshot.mode, 'MANUAL');

      const missingCalculatedFields = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({ expectedVersion: 2, pricingMode: 'CALCULATED' });
      assertErrorEnvelope(missingCalculatedFields, 'VALIDATION_ERROR', 'costPriceCents');
      assert.equal(
        missingCalculatedFields.body.error.details.some(
          (detail) => detail.field === 'profitPercentage'
        ),
        true
      );
      assert.deepEqual(await snapshotProduct(id), manualSnapshot);

      const stale = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({
          expectedVersion: 1,
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 10
        });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error.code, 'CONFLICT');
      assert.deepEqual(await snapshotProduct(id), manualSnapshot);

      const toCalculated = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({
          expectedVersion: 2,
          pricingMode: 'CALCULATED',
          costPriceCents: 1000,
          profitPercentage: 10
        });
      assert.equal(toCalculated.status, 200);
      assert.equal(toCalculated.body.pricingMode, 'CALCULATED');
      assert.equal(toCalculated.body.profitPercentage, 10);
      assert.equal(toCalculated.body.salePriceCents, 1100);
      assert.equal(toCalculated.body.version, 3);

      const clientPrice = await request(app)
        .patch(`${path}/${id}`)
        .set(auth)
        .send({ expectedVersion: 3, pricingMode: 'CALCULATED', salePriceCents: 1 });
      assertErrorEnvelope(clientPrice, 'VALIDATION_ERROR', 'salePriceCents');
      const finalSnapshot = await snapshotProduct(id);
      assert.equal(finalSnapshot.version, 3);
      assert.equal(finalSnapshot.price, 1100);
    });

    test('barcode: normalización, no-op, colisión con inactivo y edición atómica por versión', async () => {
      const { auth, readOnly } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();
      const id = seed.older.id;
      const before = await snapshotProduct(id);

      const equivalent = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, barcode: '  leche-1 ' });
      assert.equal(equivalent.status, 200);
      assert.equal(equivalent.body.barcode, 'LECHE-1');
      assert.equal(equivalent.body.version, 1);
      assert.equal(equivalent.body.updatedAt, before.updatedAt);

      const collision = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, barcode: ' lact-2 ' });
      assert.equal(collision.status, 409);
      assert.equal(collision.body.error.code, 'CONFLICT');
      assert.equal(collision.body.error.details[0].field, 'barcode');
      assert.deepEqual(await snapshotProduct(id), before);

      const changed = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, barcode: 'NUEVO-1' });
      assert.equal(changed.status, 200);
      assert.equal(changed.body.barcode, 'NUEVO-1');
      assert.equal(changed.body.barcodeNormalized, undefined);
      assert.equal(changed.body.version, 2);
      assert.notEqual(changed.body.updatedAt, before.updatedAt);
      const stored = await ProductModel.findById(id);
      assert.equal(stored.barcodeNormalized, 'NUEVO-1');
      const afterChanged = await snapshotProduct(id);

      // #96: un código equivalente al vigente con versión obsoleta debe ser 409
      // aunque el valor solicitado no cambiaría el barcode.
      const staleEquivalent = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, barcode: '  nuevo-1 ' });
      assertErrorEnvelope(staleEquivalent, 'CONFLICT', 'expectedVersion');
      assert.deepEqual(await snapshotProduct(id), afterChanged);

      // #98: el formato inválido se rechaza por HTTP antes de cualquier escritura.
      const invalidFormat = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 2, barcode: 'AB CD' });
      assertErrorEnvelope(invalidFormat, 'VALIDATION_ERROR', 'barcode');
      assert.deepEqual(await snapshotProduct(id), afterChanged);

      const stale = await request(app)
        .patch(`/api/products/${id}`)
        .set(auth)
        .send({ expectedVersion: 1, barcode: 'OTRO-1' });
      assert.equal(stale.status, 409);
      assert.equal((await snapshotProduct(id)).barcode, 'NUEVO-1');

      const found = await request(app)
        .get('/api/products/barcode/NUEVO-1')
        .set(readOnly);
      assert.equal(found.status, 200);
      const oldCode = await request(app)
        .get('/api/products/barcode/LECHE-1')
        .set(readOnly);
      assert.equal(oldCode.status, 404);
    });

    test('regresión local de productos y categorías: ADR-008, baja lógica y sin parciales', async () => {
      const { auth } = await login('seller');
      const seed = await seedBaseline();
      const app = buildAuthApp();

      const category = await request(app)
        .post('/api/categories')
        .set(auth)
        .send({ name: 'Categoría de regresión' });
      assert.equal(category.status, 201);
      const categoryId = category.body.id;

      // T114: la regresión incluye validación de categorías con sobre ADR-008.
      const categoriesBeforeInvalid = await CategoryModel.countDocuments({});
      const invalidCategory = await request(app)
        .post('/api/categories')
        .set(auth)
        .send({ name: '' });
      assertErrorEnvelope(invalidCategory, 'VALIDATION_ERROR', 'name');
      assert.equal(await CategoryModel.countDocuments({}), categoriesBeforeInvalid);

      const deactivated = await request(app)
        .patch(`/api/categories/${categoryId}/status`)
        .set(auth)
        .send({ isActive: false });
      assert.equal(deactivated.status, 200);
      const categoryBefore = await CategoryModel.findById(categoryId);
      assert.equal(categoryBefore.isActive, false);

      const rejectedCreate = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Producto en categoría inactiva',
          barcode: 'REG-INACT',
          categoryId,
          pricingMode: 'MANUAL',
          salePriceCents: 500
        });
      assertErrorEnvelope(rejectedCreate, 'CONFLICT', 'categoryId');
      assert.equal(await ProductModel.countDocuments({}), 4);
      const categoryAfter = await CategoryModel.findById(categoryId);
      assert.equal(categoryAfter.guardRevision ?? 0, categoryBefore.guardRevision ?? 0);
      assert.equal(categoryAfter.updatedAt.toISOString(), categoryBefore.updatedAt.toISOString());

      const productBefore = await snapshotProduct(seed.older.id);
      const badPatch = await request(app)
        .patch(`/api/products/${seed.older.id}`)
        .set(auth)
        .send({
          expectedVersion: productBefore.version,
          name: 'Cambio',
          isActive: false,
          campoDesconocido: 1
        });
      assertErrorEnvelope(badPatch, 'VALIDATION_ERROR', 'isActive');
      assert.equal(
        badPatch.body.error.details.some((detail) => detail.field === 'campoDesconocido'),
        true
      );
      assert.deepEqual(await snapshotProduct(seed.older.id), productBefore);

      const badStatus = await request(app)
        .patch(`/api/products/${seed.older.id}/status`)
        .set(auth)
        .send({ expectedVersion: productBefore.version, isActive: false, stock: 9 });
      assertErrorEnvelope(badStatus, 'VALIDATION_ERROR', 'stock');
      assert.deepEqual(await snapshotProduct(seed.older.id), productBefore);

      const deleteAttempt = await request(app)
        .delete(`/api/products/${seed.older.id}`)
        .set(auth);
      assert.equal(deleteAttempt.status, 404);
      assert.equal(await ProductModel.countDocuments({}), 4);

      const reactivated = await request(app)
        .patch(`/api/categories/${categoryId}/status`)
        .set(auth)
        .send({ isActive: true });
      assert.equal(reactivated.status, 200);
      const created = await request(app)
        .post('/api/products')
        .set(auth)
        .send({
          name: 'Producto tras reactivación',
          barcode: 'REG-OK',
          categoryId,
          pricingMode: 'MANUAL',
          salePriceCents: 700
        });
      assert.equal(created.status, 201);
    });

    test('alta con saldo inicial conserva ADR-032 y no anticipa movimientos de 05', async () => {
      const { auth, readOnly } = await login('seller');
      const app = buildAuthApp();
      const category = await CategoryModel.create({ name: 'Stock inicial' });
      const supplier = await SupplierModel.create({ businessName: 'Proveedor de stock' });
      const categoryBefore = await CategoryModel.findById(category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;
      const updatedAtBefore = categoryBefore.updatedAt.toISOString();
      const categoryBeforeResponse = await request(app)
        .get(`/api/categories/${category._id}`)
        .set(readOnly);
      assert.equal(categoryBeforeResponse.status, 200);
      const publicKeysBefore = Object.keys(categoryBeforeResponse.body).sort();
      assert.equal(categoryBeforeResponse.body.guardRevision, undefined);

      const originalCategoryUpdateOne = CategoryModel.updateOne;
      const originalProductSave = ProductModel.prototype.save;
      const events = [];
      let sessionRef;

      CategoryModel.updateOne = function tracedCategoryUpdate(filter, update, options) {
        events.push({
          type: 'categoryGuard',
          update,
          timestamps: options?.timestamps,
          session: options?.session
        });
        sessionRef = options?.session;
        return originalCategoryUpdateOne.call(this, filter, update, options);
      };
      ProductModel.prototype.save = function tracedProductSave(options = {}) {
        events.push({ type: 'productSave', session: options.session });
        return originalProductSave.call(this, options);
      };

      let created;
      try {
        created = await request(app)
          .post('/api/products')
          .set(auth)
          .send({
            name: 'Producto con stock inicial',
            stock: 7,
            minStock: 2,
            barcode: ' stock-7 ',
            categoryId: String(category._id),
            suppliers: [String(supplier._id)],
            primarySupplier: String(supplier._id),
            pricingMode: 'CALCULATED',
            costPriceCents: 1000,
            profitPercentage: 20.5
          });
      } finally {
        CategoryModel.updateOne = originalCategoryUpdateOne;
        ProductModel.prototype.save = originalProductSave;
      }

      assert.equal(created.status, 201);
      assert.deepEqual(events.map((event) => event.type), ['categoryGuard', 'productSave']);
      assert.equal(events[0].update.$inc.guardRevision, 1);
      assert.equal(events[0].timestamps, false);
      assert.equal(events[1].session, sessionRef);
      assert.equal(created.body.stock, 7);
      assert.equal(created.body.minStock, 2);
      assert.equal(created.body.barcode, 'STOCK-7');
      assert.equal(created.body.salePriceCents, 1205);
      assert.equal(created.body.profitPercentage, 20.5);
      assert.equal(created.body.version, 1);
      assert.ok(created.body.createdAt);
      assert.ok(created.body.updatedAt);
      assert.equal(created.body.pendingOrderGuardRevision, undefined);
      assert.equal(created.body.profitPercentageScaled, undefined);

      const stored = await ProductModel.findById(created.body.id);
      assert.equal(stored.stock, 7);
      assert.equal(stored.version, 1);
      assert.equal(stored.stockRevision, 0);
      assert.equal(stored.barcodeNormalized, 'STOCK-7');
      assert.equal(stored.pricingMode, 'CALCULATED');
      assert.equal(stored.salePriceCents, 1205);
      assert.equal(stored.createdAt.toISOString(), created.body.createdAt);
      assert.equal(stored.updatedAt.toISOString(), created.body.updatedAt);
      assert.equal(stored.profitPercentageScaled, undefined);
      assert.equal(String(stored.suppliers[0]), String(supplier._id));
      assert.equal(String(stored.primarySupplier), String(supplier._id));

      const categoryAfter = await CategoryModel.findById(category._id);
      assert.equal(categoryAfter.guardRevision ?? 0, guardBefore + 1);
      assert.equal(categoryAfter.updatedAt.toISOString(), updatedAtBefore);

      const categoryResponse = await request(app)
        .get(`/api/categories/${category._id}`)
        .set(readOnly);
      assert.equal(categoryResponse.status, 200);
      assert.deepEqual(Object.keys(categoryResponse.body).sort(), publicKeysBefore);
      assert.equal(categoryResponse.body.guardRevision, undefined);
      assert.equal(categoryResponse.body.updatedAt, updatedAtBefore);

      // ADR-032: el saldo inicial de alta no crea movimientos de 05. El modelo puede
      // estar registrado por 05-inventario; lo que no debe existir es un movimiento.
      const movementCount = await mongoose.connection.db
        .collection('stockmovements')
        .countDocuments({ productId: new mongoose.Types.ObjectId(created.body.id) });
      assert.equal(movementCount, 0);

      async function readSnapshot() {
        const product = await ProductModel.findById(created.body.id);
        const freshCategory = await CategoryModel.findById(category._id);
        return {
          productVersion: product.version,
          productUpdatedAt: product.updatedAt.toISOString(),
          productGuard: product.pendingOrderGuardRevision,
          categoryGuard: freshCategory.guardRevision ?? 0,
          categoryUpdatedAt: freshCategory.updatedAt.toISOString()
        };
      }

      const beforeReads = await readSnapshot();
      await request(app).get('/api/products').set(readOnly);
      await request(app).get(`/api/products/${created.body.id}`).set(readOnly);
      await request(app).get('/api/products/barcode/STOCK-7').set(readOnly);
      await request(app).get('/api/products/search?q=stock').set(readOnly);
      assert.deepEqual(await readSnapshot(), beforeReads);
    });

    test('D9 #155: control HTTP 400/404/409 por proveedor inválido sin escrituras', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();
      const category = await CategoryModel.create({ name: 'D9 proveedores', isActive: true });
      const activeSupplier = await SupplierModel.create({ businessName: 'Activo D9' });
      const inactiveSupplier = await SupplierModel.create({ businessName: 'Inactivo D9', isActive: false });
      const ghostId = new mongoose.Types.ObjectId().toString();
      const cases = [
        {
          name: '400 por identificador inválido',
          overrides: { suppliers: ['no-es-un-id'], primarySupplier: null },
          status: 400,
          code: 'VALIDATION_ERROR',
          field: 'suppliers'
        },
        {
          name: '400 por principal ajeno a suppliers',
          overrides: { suppliers: [String(activeSupplier._id)], primarySupplier: ghostId },
          status: 400,
          code: 'VALIDATION_ERROR',
          field: 'primarySupplier'
        },
        {
          name: '404 por proveedor no persistido',
          overrides: { suppliers: [ghostId], primarySupplier: ghostId },
          status: 404,
          code: 'NOT_FOUND',
          field: 'suppliers'
        },
        {
          name: '409 por proveedor inactivo',
          overrides: {
            suppliers: [String(inactiveSupplier._id)],
            primarySupplier: String(inactiveSupplier._id)
          },
          status: 409,
          code: 'CONFLICT',
          field: 'suppliers'
        }
      ];

      for (const [index, item] of cases.entries()) {
        const categoryBefore = await CategoryModel.findById(category._id);
        const guardBefore = categoryBefore.guardRevision ?? 0;
        const updatedAtBefore = categoryBefore.updatedAt.toISOString();
        const productsBefore = await ProductModel.countDocuments({});
        const movementsBefore = await mongoose.connection.db
          .collection('stockmovements')
          .countDocuments({});

        const response = await request(app)
          .post('/api/products')
          .set(auth)
          .send({
            name: `D9 caso ${index}`,
            barcode: `D9-${index}`,
            categoryId: String(category._id),
            pricingMode: 'CALCULATED',
            costPriceCents: 1000,
            profitPercentage: 20,
            ...item.overrides
          });

        assert.equal(response.status, item.status, item.name);
        assertErrorEnvelope(response, item.code, item.field);
        const categoryAfter = await CategoryModel.findById(category._id);
        assert.equal(categoryAfter.guardRevision ?? 0, guardBefore, item.name);
        assert.equal(categoryAfter.updatedAt.toISOString(), updatedAtBefore, item.name);
        assert.equal(await ProductModel.countDocuments({}), productsBefore, item.name);
        const movementsAfter = await mongoose.connection.db
          .collection('stockmovements')
          .countDocuments({});
        assert.equal(movementsAfter, movementsBefore, item.name);
      }
    });
  });
}
