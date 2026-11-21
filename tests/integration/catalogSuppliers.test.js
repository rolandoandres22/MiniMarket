import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';

import {
  buildAuthApp,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  TEST_JWT_SECRET,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import { createCsrfService } from '../../src/services/csrf.service.js';
import {
  catalogDbAvailable,
  connectCatalogDb,
  resetCatalogData
} from '../helpers/catalogTestDb.js';
import { SupplierModel } from '../../src/models/supplier.model.js';

const DB_NAME = 'minimarket_test_03_suppliers';
const AVAILABLE = catalogDbAvailable(DB_NAME);

async function login(role) {
  const email = `${role}@suppliers.test`;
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
  test('integración de proveedores omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('03-catalogos: proveedores HTTP con base aislada', () => {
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

    test('admin y seller crean, detallan, listan y editan proveedores', async () => {
      for (const role of ['admin', 'seller']) {
        const { auth } = await login(role);
        const app = buildAuthApp();

        const created = await request(app)
          .post('/api/suppliers')
          .set(auth)
          .send({ businessName: `Distribuidora ${role}`, phone: '3815551234' });
        assert.equal(created.status, 201);
        assert.equal(created.body.businessName, `Distribuidora ${role}`);
        assert.equal(created.body.isActive, true);
        assert.equal(created.body.cuit, undefined);
        assert.equal(created.body._id, undefined);

        const detail = await request(app).get(`/api/suppliers/${created.body.id}`).set(withoutCsrf(auth));
        assert.equal(detail.status, 200);
        assert.equal(detail.body.id, created.body.id);

        const updated = await request(app)
          .patch(`/api/suppliers/${created.body.id}`)
          .set(auth)
          .send({ notes: 'Atención de lunes a viernes' });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.notes, 'Atención de lunes a viernes');

        const listed = await request(app).get('/api/suppliers').set(withoutCsrf(auth));
        assert.equal(listed.status, 200);
        assert.deepEqual(Object.keys(listed.body).sort(), [
          'items', 'limit', 'page', 'total', 'totalPages'
        ]);
      }
    });

    test('normaliza el CUIT, rechaza duplicados y permite múltiples ausencias', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();

      const first = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Norte', cuit: '20-12345678-6' });
      assert.equal(first.status, 201);
      assert.equal(first.body.cuit, '20123456786');

      const duplicate = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Otra razón', cuit: '20123456786' });
      assert.equal(duplicate.status, 409);
      assert.deepEqual(duplicate.body.error.details, [
        { field: 'cuit', message: 'El CUIT ya está registrado' }
      ]);

      const deactivated = await request(app)
        .patch(`/api/suppliers/${first.body.id}/status`)
        .set(auth)
        .send({ isActive: false });
      assert.equal(deactivated.status, 200);
      assert.equal(deactivated.body.isActive, false);

      const duplicateInactive = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Duplica inactivo', cuit: '20-12345678-6' });
      assert.equal(duplicateInactive.status, 409);
      const stored = await SupplierModel.findById(first.body.id);
      assert.equal(stored.isActive, false);
      assert.equal(stored.cuit, '20123456786');

      for (const payload of [
        { businessName: 'Sin CUIT' },
        { businessName: 'CUIT null', cuit: null },
        { businessName: 'CUIT vacío', cuit: '' }
      ]) {
        const response = await request(app).post('/api/suppliers').set(auth).send(payload);
        assert.equal(response.status, 201);
        assert.equal(response.body.cuit, undefined);
      }

      const invalid = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Inválido', cuit: '20-12345678-0' });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.details[0].field, 'cuit');

      const cleared = await request(app)
        .patch(`/api/suppliers/${first.body.id}`)
        .set(auth)
        .send({ cuit: null });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.body.cuit, undefined);

      const reused = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Reutiliza', cuit: '20-12345678-6' });
      assert.equal(reused.status, 201);
    });

    test('no exige unicidad de razón social, email ni teléfono', async () => {
      const { auth } = await login('admin');
      const app = buildAuthApp();
      const payload = {
        businessName: 'Razón repetida',
        email: 'contacto@test.local',
        phone: '3815550000'
      };

      const first = await request(app).post('/api/suppliers').set(auth).send(payload);
      const second = await request(app).post('/api/suppliers').set(auth).send(payload);
      assert.equal(first.status, 201);
      assert.equal(second.status, 201);
      assert.notEqual(first.body.id, second.body.id);
    });

    test('PATCH general rechaza isActive y solo /status cambia el estado', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();
      const created = await request(app).post('/api/suppliers').set(auth).send({ businessName: 'Sur' });

      const rejected = await request(app)
        .patch(`/api/suppliers/${created.body.id}`)
        .set(auth)
        .send({ notes: 'Nota', isActive: false });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.error.details[0].field, 'isActive');

      const deactivated = await request(app)
        .patch(`/api/suppliers/${created.body.id}/status`)
        .set(auth)
        .send({ isActive: false });
      assert.equal(deactivated.status, 200);
      assert.equal(deactivated.body.isActive, false);
      assert.equal(deactivated.body.id, created.body.id);

      const reactivated = await request(app)
        .patch(`/api/suppliers/${created.body.id}/status`)
        .set(auth)
        .send({ isActive: true });
      assert.equal(reactivated.status, 200);
      assert.equal(reactivated.body.isActive, true);
      assert.equal(await SupplierModel.countDocuments(), 1);
    });

    test('autenticación, CSRF, ids, límites y DELETE respetan el contrato', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();
      const created = await request(app).post('/api/suppliers').set(auth).send({ businessName: 'Este' });
      const id = created.body.id;

      assert.equal((await request(app).get('/api/suppliers')).status, 401);
      assert.equal((await request(app).post('/api/suppliers').send({ businessName: 'X' })).status, 401);

      const noCsrf = await request(app)
        .patch(`/api/suppliers/${id}`)
        .set(withoutCsrf(auth))
        .send({ notes: 'x' });
      assert.equal(noCsrf.status, 403);

      const otherSession = await login('admin');
      const crossSession = await request(app)
        .patch(`/api/suppliers/${id}/status`)
        .set({
          Cookie: otherSession.auth.Cookie,
          'X-CSRF-Token': auth['X-CSRF-Token']
        })
        .send({ isActive: false });
      assert.equal(crossSession.status, 403);
      const untouched = await SupplierModel.findById(id);
      assert.equal(untouched.isActive, true);

      assert.equal((await request(app).get('/api/suppliers').set(withoutCsrf(auth))).status, 200);
      assert.equal((await request(app).get('/api/suppliers/nope').set(withoutCsrf(auth))).status, 400);
      assert.equal(
        (await request(app).get('/api/suppliers/507f1f77bcf86cd799439012').set(withoutCsrf(auth))).status,
        404
      );

      const invalid = await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'x'.repeat(151) });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.details[0].field, 'businessName');

      assert.equal((await request(app).delete(`/api/suppliers/${id}`).set(auth)).status, 404);
      assert.equal(await SupplierModel.countDocuments(), 1);
    });

    test('paginación, filtro de estado y búsqueda sobre razón social y CUIT', async () => {
      const { auth } = await login('admin');
      const app = buildAuthApp();

      await request(app).post('/api/suppliers').set(auth).send({ businessName: 'Alfa SRL' });
      await request(app)
        .post('/api/suppliers')
        .set(auth)
        .send({ businessName: 'Beta SRL', cuit: '20-12345678-6' });
      await request(app)
        .patch('/api/suppliers/' + (await SupplierModel.findOne({ businessName: 'Beta SRL' })).id + '/status')
        .set(auth)
        .send({ isActive: false });

      const inactive = await request(app).get('/api/suppliers?isActive=false').set(withoutCsrf(auth));
      assert.equal(inactive.body.total, 1);
      assert.equal(inactive.body.items[0].businessName, 'Beta SRL');

      const byName = await request(app).get('/api/suppliers?q=ALFA').set(withoutCsrf(auth));
      assert.equal(byName.body.total, 1);

      const byCuit = await request(app).get('/api/suppliers?q=201234').set(withoutCsrf(auth));
      assert.equal(byCuit.body.total, 1);
      assert.equal(byCuit.body.items[0].businessName, 'Beta SRL');

      const paged = await request(app).get('/api/suppliers?page=2&limit=1').set(withoutCsrf(auth));
      assert.equal(paged.body.total, 2);
      assert.equal(paged.body.totalPages, 2);
      assert.equal(paged.body.items.length, 1);

      const tooLarge = await request(app).get('/api/suppliers?limit=101').set(withoutCsrf(auth));
      assert.equal(tooLarge.status, 400);
    });

    test('longitudes y formatos inválidos responden 400 sin persistir cambios', async () => {
      const { auth } = await login('seller');
      const app = buildAuthApp();
      const original = {
        businessName: 'Distribuidora Original',
        phone: '3815551234',
        email: 'contacto@test.local',
        address: 'Calle 1',
        notes: 'Nota original'
      };
      const created = await request(app).post('/api/suppliers').set(auth).send(original);
      assert.equal(created.status, 201);

      const invalidChanges = [
        { phone: 'a'.repeat(31) },
        { email: 'sin-formato' },
        { address: 'a'.repeat(201) },
        { notes: 'a'.repeat(1001) }
      ];
      for (const changes of invalidChanges) {
        const response = await request(app)
          .patch(`/api/suppliers/${created.body.id}`)
          .set(auth)
          .send(changes);
        assert.equal(response.status, 400);
        assert.equal(response.body.error.code, 'VALIDATION_ERROR');
        assert.equal(response.body.error.details.length > 0, true);
      }

      const stored = await SupplierModel.findById(created.body.id);
      assert.equal(stored.phone, original.phone);
      assert.equal(stored.email, original.email);
      assert.equal(stored.address, original.address);
      assert.equal(stored.notes, original.notes);
      assert.equal(await SupplierModel.countDocuments(), 1);
    });

    test('un token CSRF expirado responde 403 sin mutar el proveedor', async () => {
      const { auth, cookies } = await login('seller');
      const app = buildAuthApp();
      const created = await request(app).post('/api/suppliers').set(auth).send({ businessName: 'Protegido' });
      const jti = jwt.decode(cookies.minimarket_session).jti;
      const expired = createCsrfService({ jwtSecret: TEST_JWT_SECRET, ttlMs: -1000 }).issue(jti);

      const response = await request(app)
        .patch(`/api/suppliers/${created.body.id}/status`)
        .set({
          Cookie: cookieHeaders({
            minimarket_session: cookies.minimarket_session,
            'XSRF-TOKEN': expired
          }),
          'X-CSRF-Token': expired
        })
        .send({ isActive: false });
      assert.equal(response.status, 403);
      assert.equal(response.body.error.code, 'FORBIDDEN');

      const stored = await SupplierModel.findById(created.body.id);
      assert.equal(stored.isActive, true);
    });
  });
}
