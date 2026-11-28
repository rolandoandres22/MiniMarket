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
  catalogDbAvailable,
  connectCatalogDb,
  resetCatalogData
} from '../helpers/catalogTestDb.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { PRODUCT_QUERY_UNAVAILABLE } from '../../src/services/activeProductQuery.js';

const DB_NAME = 'minimarket_test_03_categories';
const AVAILABLE = catalogDbAvailable(DB_NAME);

async function login(role) {
  const email = `${role}@categories.test`;
  await createTestUser({ email, role });
  const app = buildAuthApp();
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200);

  const cookies = cookiesFrom(response);
  return {
    cookies,
    auth: {
      Cookie: cookieHeaders(cookies),
      'X-CSRF-Token': cookies['XSRF-TOKEN']
    }
  };
}

function withoutCsrf(auth) {
  return { Cookie: auth.Cookie };
}

if (!AVAILABLE) {
  test('integración de categorías omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('03-catalogos: categorías HTTP con base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectCatalogDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetCatalogData();
    });

    test('admin y seller crean, detallan, listan y editan categorías', async () => {
      for (const role of ['admin', 'seller']) {
        const { auth } = await login(role);
        const app = buildAuthApp({ hasActiveProducts: async () => false });

        const created = await request(app)
          .post('/api/categories')
          .set(auth)
          .send({ name: `Bebidas ${role}`, description: 'Descripción' });
        assert.equal(created.status, 201);
        assert.deepEqual(Object.keys(created.body).sort(), [
          'createdAt', 'description', 'id', 'isActive', 'name', 'updatedAt'
        ]);
        assert.equal(created.body.isActive, true);
        assert.equal(created.body.nameNormalized, undefined);

        const detail = await request(app).get(`/api/categories/${created.body.id}`).set(withoutCsrf(auth));
        assert.equal(detail.status, 200);
        assert.equal(detail.body.id, created.body.id);

        const updated = await request(app)
          .patch(`/api/categories/${created.body.id}`)
          .set(auth)
          .send({ name: `Bebidas ${role} actualizada` });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.name, `Bebidas ${role} actualizada`);

        const listed = await request(app).get('/api/categories').set(withoutCsrf(auth));
        assert.equal(listed.status, 200);
        assert.deepEqual(Object.keys(listed.body).sort(), [
          'items', 'limit', 'page', 'total', 'totalPages'
        ]);
        assert.ok(listed.body.items.some((item) => item.id === created.body.id));
      }
    });

    test('el alta conserva el nombre original, acepta isActive opcional y normaliza para unicidad', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp({ hasActiveProducts: async () => false });

      const created = await request(app)
        .post('/api/categories')
        .set(auth)
        .send({ name: '  Lácteos  ', isActive: false });
      assert.equal(created.status, 201);
      assert.equal(created.body.name, '  Lácteos  ');
      assert.equal(created.body.isActive, false);

      const duplicate = await request(app)
        .post('/api/categories')
        .set(auth)
        .send({ name: 'Lácteos' });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error.code, 'CONFLICT');
      assert.deepEqual(duplicate.body.error.details, [
        { field: 'name', message: 'El nombre ya está registrado' }
      ]);
      assert.equal(await CategoryModel.countDocuments(), 1);
    });

    test('la unicidad alcanza a categorías inactivas', async () => {
      const { auth } = await login('admin');
      const app = buildAuthApp({ hasActiveProducts: async () => false });

      const created = await request(app).post('/api/categories').set(auth).send({ name: 'Cafe' });
      assert.equal(created.status, 201);

      const deactivated = await request(app)
        .patch(`/api/categories/${created.body.id}/status`)
        .set(auth)
        .send({ isActive: false });
      assert.equal(deactivated.status, 200);

      const duplicate = await request(app).post('/api/categories').set(auth).send({ name: 'Cafe' });
      assert.equal(duplicate.status, 409);

      const distinct = await request(app).post('/api/categories').set(auth).send({ name: 'Café' });
      assert.equal(distinct.status, 201);
    });

    test('PATCH general rechaza isActive con 400 y no modifica el estado', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp({ hasActiveProducts: async () => false });
      const created = await request(app).post('/api/categories').set(auth).send({ name: 'Bebidas' });

      const rejected = await request(app)
        .patch(`/api/categories/${created.body.id}`)
        .set(auth)
        .send({ name: 'Otro nombre', isActive: false });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.error.code, 'VALIDATION_ERROR');
      assert.equal(rejected.body.error.details[0].field, 'isActive');

      const stored = await CategoryModel.findById(created.body.id);
      assert.equal(stored.isActive, true);
      assert.equal(stored.name, 'Bebidas');
      assert.equal(stored.nameNormalized, 'bebidas');
    });

    test('el doble false permite baja y reactivación sin borrar ni cambiar el id', async () => {
      const { auth } = await login('admin');
      let adapterCalls = 0;
      const app = buildAuthApp({
        hasActiveProducts: async () => {
          adapterCalls += 1;
          return false;
        }
      });
      const created = await request(app).post('/api/categories').set(auth).send({ name: 'Panadería' });

      const deactivated = await request(app)
        .patch(`/api/categories/${created.body.id}/status`)
        .set(auth)
        .send({ isActive: false });
      assert.equal(deactivated.status, 200);
      assert.equal(deactivated.body.isActive, false);
      assert.equal(deactivated.body.id, created.body.id);
      assert.equal(adapterCalls, 1);

      const reactivated = await request(app)
        .patch(`/api/categories/${created.body.id}/status`)
        .set(auth)
        .send({ isActive: true });
      assert.equal(reactivated.status, 200);
      assert.equal(reactivated.body.isActive, true);
      assert.equal(adapterCalls, 1);
      assert.equal(await CategoryModel.countDocuments(), 1);
    });

    test('productos activos y adaptador unavailable bloquean la desactivación sin escribir', async () => {
      const { auth } = await login('seller');
      let caseIndex = 0;

      for (const [app, expectedMessage, expectedDetail] of [
        [
          buildAuthApp({ hasActiveProducts: async () => true }),
          'La categoría tiene productos activos',
          'No se puede desactivar una categoría con productos activos'
        ],
        [
          buildAuthApp({ hasActiveProducts: async () => PRODUCT_QUERY_UNAVAILABLE }),
          'Verificación de productos activos no disponible',
          'Verificación de productos activos no disponible'
        ]
      ]) {
        const created = await request(app)
          .post('/api/categories')
          .set(auth)
          .send({ name: `Congelados ${caseIndex++}` });
        assert.equal(created.status, 201);

        const rejected = await request(app)
          .patch(`/api/categories/${created.body.id}/status`)
          .set(auth)
          .send({ isActive: false });
        assert.equal(rejected.status, 409);
        assert.equal(rejected.body.error.code, 'CONFLICT');
        assert.equal(rejected.body.error.message, expectedMessage);
        assert.deepEqual(rejected.body.error.details[0], {
          field: 'isActive',
          message: expectedDetail
        });

        const stored = await CategoryModel.findById(created.body.id);
        assert.equal(stored.isActive, true);
      }
    });

    test('autenticación, CSRF, ids y DELETE respetan el contrato', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp({ hasActiveProducts: async () => false });
      const created = await request(app).post('/api/categories').set(auth).send({ name: 'Limpieza' });
      const id = created.body.id;

      assert.equal((await request(app).get('/api/categories')).status, 401);
      assert.equal((await request(app).post('/api/categories').send({ name: 'X' })).status, 401);

      const noCsrf = await request(app).patch(`/api/categories/${id}`).set(withoutCsrf(auth)).send({ name: 'X' });
      assert.equal(noCsrf.status, 403);
      assert.equal(noCsrf.body.error.code, 'FORBIDDEN');

      const altered = await request(app)
        .patch(`/api/categories/${id}`)
        .set({ Cookie: auth.Cookie, 'X-CSRF-Token': `${auth['X-CSRF-Token']}x` })
        .send({ name: 'X' });
      assert.equal(altered.status, 403);

      const getWithoutCsrf = await request(app).get('/api/categories').set(withoutCsrf(auth));
      assert.equal(getWithoutCsrf.status, 200);

      const invalidId = await request(app).get('/api/categories/no-es-id').set(withoutCsrf(auth));
      assert.equal(invalidId.status, 400);
      assert.equal(invalidId.body.error.details[0].field, 'id');

      const missing = await request(app)
        .get('/api/categories/507f1f77bcf86cd799439012')
        .set(withoutCsrf(auth));
      assert.equal(missing.status, 404);

      const deleted = await request(app).delete(`/api/categories/${id}`).set(auth);
      assert.equal(deleted.status, 404);
      assert.equal(await CategoryModel.countDocuments(), 1);
    });

    test('paginación, filtro, búsqueda y orden son estables', async () => {
      const { auth } = await login('admin');
      const app = buildAuthApp({ hasActiveProducts: async () => false });
      const ids = [];

      for (const name of ['Alfa', 'Beta', 'Gamma']) {
        const created = await request(app).post('/api/categories').set(auth).send({ name });
        ids.push(created.body.id);
      }
      await request(app)
        .patch(`/api/categories/${ids[1]}/status`)
        .set(auth)
        .send({ isActive: false });

      const inactive = await request(app)
        .get('/api/categories?isActive=false')
        .set(withoutCsrf(auth));
      assert.equal(inactive.body.total, 1);
      assert.equal(inactive.body.items[0].name, 'Beta');

      const search = await request(app).get('/api/categories?q=alf').set(withoutCsrf(auth));
      assert.equal(search.body.total, 1);
      assert.equal(search.body.items[0].name, 'Alfa');

      const page = await request(app)
        .get('/api/categories?page=2&limit=2')
        .set(withoutCsrf(auth));
      assert.equal(page.body.page, 2);
      assert.equal(page.body.limit, 2);
      assert.equal(page.body.total, 3);
      assert.equal(page.body.totalPages, 2);
      assert.equal(page.body.items.length, 1);

      const again = await request(app)
        .get('/api/categories?page=2&limit=2')
        .set(withoutCsrf(auth));
      assert.deepEqual(again.body.items.map((item) => item.id), page.body.items.map((item) => item.id));

      const tooLarge = await request(app).get('/api/categories?limit=101').set(withoutCsrf(auth));
      assert.equal(tooLarge.status, 400);
      assert.equal(tooLarge.body.error.details[0].field, 'limit');
    });

    test('los errores no exponen stack, tokens ni secretos', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp({ hasActiveProducts: async () => false });
      const rejected = await request(app)
        .post('/api/categories')
        .set(auth)
        .send({ name: 'X'.repeat(101) });

      const serialized = JSON.stringify(rejected.body);
      assert.equal(rejected.status, 400);
      for (const secret of ['stack', 'jti', 'minimarket_session', TEST_PASSWORD, process.env.JWT_SECRET]) {
        assert.equal(serialized.includes(secret), false);
      }
    });

    test('un fallo inesperado responde 500 con el sobre y sin datos sensibles', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp({
        models: {
          CategoryModel: {
            findById: async () => {
              throw new Error('fallo simulado con dato sensible');
            }
          }
        }
      });

      const response = await request(app)
        .get('/api/categories/507f1f77bcf86cd799439011')
        .set(withoutCsrf(auth));
      assert.equal(response.status, 500);
      assert.equal(response.body.error.code, 'INTERNAL_ERROR');
      assert.equal(typeof response.body.error.message, 'string');
      assert.deepEqual(response.body.error.details, []);
      const serialized = JSON.stringify(response.body);
      for (const secret of ['fallo simulado', 'stack', 'minimarket_session', TEST_PASSWORD]) {
        assert.equal(serialized.includes(secret), false);
      }
      assert.equal(await CategoryModel.countDocuments(), 0);
    });
  });
}
