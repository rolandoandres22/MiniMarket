import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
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
  businessSettingsDbAvailable,
  connectBusinessSettingsDb,
  resetBusinessSettingsData
} from '../helpers/businessSettingsTestDb.js';
import { SessionModel } from '../../src/models/session.model.js';
import {
  BUSINESS_SETTINGS_ID,
  BusinessSettingsModel
} from '../../src/models/businessSettings.model.js';
import { createServices } from '../../src/services/index.js';

const DB_NAME = 'minimarket_test_06_business_settings';
const AVAILABLE = businessSettingsDbAvailable(DB_NAME);
const PATH = '/api/business-settings';

const payload = (overrides = {}) => ({
  name: 'MiniMarket Prueba',
  address: 'Calle Falsa 123',
  phone: '11 4444 4444',
  ...overrides
});

async function login(role) {
  const email = `${role}@settings.test`;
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

function assertError(response, code, field) {
  assert.ok(response.body.error, 'debe existir el sobre de ADR-008');
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
  if (field) {
    assert.equal(
      response.body.error.details.some((detail) => detail.field === field),
      true,
      `detalle esperado para ${field}`
    );
  }
}

function assertPublicSettings(body) {
  for (const technical of ['_id', '__v', 'key', 'passwordHash', 'jti', 'guardRevision']) {
    assert.equal(body[technical], undefined, `no debe exponer ${technical}`);
  }
  for (const field of ['name', 'address', 'phone']) {
    assert.equal(typeof body[field], 'string');
  }
}

if (!AVAILABLE) {
  test('integración HTTP de BusinessSettings omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('06-ventas I2: configuración comercial con base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectBusinessSettingsDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetBusinessSettingsData();
    });

    test('GET requiere sesión y devuelve 404 cuando aún no hay configuración', async () => {
      const anonymous = await request(buildAuthApp()).get(PATH);
      assert.equal(anonymous.status, 401);
      assertError(anonymous, 'UNAUTHORIZED');

      const seller = await login('seller');
      const missing = await request(buildAuthApp()).get(PATH).set(seller.readOnly);
      assert.equal(missing.status, 404);
      assertError(missing, 'NOT_FOUND');
      assert.equal(await BusinessSettingsModel.countDocuments({}), 0);
    });

    test('GET con sesión revocada es 401 y con seller válido devuelve campos públicos', async () => {
      const seller = await login('seller');
      const settings = await BusinessSettingsModel.create(payload({ footer: 'Pie' }));
      assert.equal(settings._id.toString(), BUSINESS_SETTINGS_ID);

      const revoked = await request(buildAuthApp()).get(PATH).set(seller.readOnly);
      assert.equal(revoked.status, 200);

      const jti = jwt.decode(seller.cookies['minimarket_session']).jti;
      await SessionModel.updateOne({ jti }, { $set: { revokedAt: new Date() } });
      const afterRevocation = await request(buildAuthApp()).get(PATH).set(seller.readOnly);
      assert.equal(afterRevocation.status, 401);
      assertError(afterRevocation, 'UNAUTHORIZED');

      await SessionModel.updateOne({ jti }, { $set: { revokedAt: null } });
      const ok = await request(buildAuthApp()).get(PATH).set(seller.readOnly);
      assert.equal(ok.status, 200);
      assertPublicSettings(ok.body);
      assert.equal(ok.body.name, payload().name);
      assert.equal(ok.body.footer, 'Pie');
    });

    test('PATCH de admin crea y actualiza un único documento sin campos técnicos', async () => {
      const admin = await login('admin');
      const app = buildAuthApp();

      const created = await request(app).patch(PATH).set(admin.auth).send(payload());
      assert.equal(created.status, 200);
      assertPublicSettings(created.body);
      assert.equal(created.body.footer, undefined);

      const updated = await request(app)
        .patch(PATH)
        .set(admin.auth)
        .send(payload({ name: 'Nombre nuevo', footer: 'Gracias' }));
      assert.equal(updated.status, 200);
      assert.equal(updated.body.name, 'Nombre nuevo');
      assert.equal(updated.body.footer, 'Gracias');

      assert.equal(await BusinessSettingsModel.countDocuments({}), 1);
      const stored = await BusinessSettingsModel.findOne({});
      assert.equal(stored._id.toString(), BUSINESS_SETTINGS_ID);
      assert.equal(stored.name, 'Nombre nuevo');

      const cleared = await request(app).patch(PATH).set(admin.auth).send(payload({ name: 'Sin pie' }));
      assert.equal(cleared.status, 200);
      assert.equal(cleared.body.footer, undefined);
      assert.equal((await BusinessSettingsModel.findOne({})).footer, undefined);
    });

    test('PATCH rechaza seller, ausencia de sesión y CSRF faltante o alterado sin escribir', async () => {
      const admin = await login('admin');
      const seller = await login('seller');
      const app = buildAuthApp();

      const forbidden = await request(app).patch(PATH).set(seller.auth).send(payload());
      assert.equal(forbidden.status, 403);
      assertError(forbidden, 'FORBIDDEN');

      const anonymous = await request(app).patch(PATH).send(payload());
      assert.equal(anonymous.status, 401);

      const withoutCsrf = await request(app).patch(PATH).set(admin.readOnly).send(payload());
      assert.equal(withoutCsrf.status, 403);
      assertError(withoutCsrf, 'FORBIDDEN');

      const badCsrf = await request(app)
        .patch(PATH)
        .set(admin.readOnly)
        .set('X-CSRF-Token', `${admin.cookies['XSRF-TOKEN']}x`)
        .send(payload());
      assert.equal(badCsrf.status, 403);

      const otherCsrf = await request(app)
        .patch(PATH)
        .set(admin.readOnly)
        .set('X-CSRF-Token', seller.cookies['XSRF-TOKEN'])
        .send(payload());
      assert.equal(otherCsrf.status, 403);

      assert.equal(await BusinessSettingsModel.countDocuments({}), 0);
    });

    test('PATCH rechaza campos desconocidos, ausentes y fuera de límite con 400', async () => {
      const admin = await login('admin');
      const app = buildAuthApp();

      const unknown = await request(app).patch(PATH).set(admin.auth).send({ ...payload(), logo: 'x' });
      assert.equal(unknown.status, 400);
      assertError(unknown, 'VALIDATION_ERROR', 'logo');

      const missing = await request(app)
        .patch(PATH)
        .set(admin.auth)
        .send({ name: 'Solo nombre', address: 'Dirección' });
      assert.equal(missing.status, 400);
      assertError(missing, 'VALIDATION_ERROR', 'phone');

      const tooLong = await request(app)
        .patch(PATH)
        .set(admin.auth)
        .send(payload({ name: 'x'.repeat(151) }));
      assert.equal(tooLong.status, 400);
      assertError(tooLong, 'VALIDATION_ERROR', 'name');

      assert.equal(await BusinessSettingsModel.countDocuments({}), 0);
    });

    test('dos PATCH concurrentes conservan un solo documento con datos válidos', async () => {
      const admin = await login('admin');
      const app = buildAuthApp();
      const [first, second] = await Promise.all([
        request(app).patch(PATH).set(admin.auth).send(payload({ name: 'Primer nombre' })),
        request(app).patch(PATH).set(admin.auth).send(payload({ name: 'Segundo nombre' }))
      ]);

      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(await BusinessSettingsModel.countDocuments({}), 1);
      const stored = await BusinessSettingsModel.findOne({});
      assert.ok(['Primer nombre', 'Segundo nombre'].includes(stored.name));
      assert.equal(stored._id.toString(), BUSINESS_SETTINGS_ID);
    });

    test('D32 expone el listado; I4 ya expone POST y no hay ticket aquí', async () => {
      const admin = await login('admin');
      const app = buildAuthApp();

      const sales = await request(app).get('/api/sales').set(admin.readOnly);
      assert.equal(sales.status, 200);
      assert.deepEqual(Object.keys(sales.body).sort(), ['items', 'limit', 'page', 'total', 'totalPages']);
      assert.ok(Array.isArray(sales.body.items));
      assert.equal(sales.body.page, 1);
      assert.equal(sales.body.limit, 20);
      assert.equal(JSON.stringify(sales.body).includes('confirmation'), false);

      // La ruta de confirmación existe desde I4: sin Idempotency-Key responde
      // 400 VALIDATION_ERROR antes de cualquier acceso a configuración.
      const confirmation = await request(app).post('/api/sales').set(admin.auth).send({});
      assert.equal(confirmation.status, 400);
      assert.equal(confirmation.body.error.code, 'VALIDATION_ERROR');
      assert.ok(
        confirmation.body.error.details.some((detail) => detail.field === 'Idempotency-Key')
      );

      const ticket = await request(app).get(`${PATH}/ticket`).set(admin.readOnly);
      assert.equal(ticket.status, 404);
    });

    test('snapshot real falla en cerrado sin configuración y queda congelado tras un cambio', async () => {
      const service = createServices({ jwtSecret: 'unit-test-secret' }).businessSettingsService;

      let missing;
      try {
        await service.getSnapshot();
      } catch (error) {
        missing = error;
      }
      assert.equal(missing?.status, 409);
      assert.equal(missing?.code, 'CONFLICT');
      assert.equal(missing?.message, 'configuración del comercio no disponible');
      assert.equal(await BusinessSettingsModel.countDocuments({}), 0);

      await service.update(payload({ footer: 'Pie original' }));
      const session = await mongoose.startSession();
      let snapshot;
      try {
        snapshot = await service.getSnapshot({ session });
      } finally {
        await session.endSession();
      }
      assert.deepEqual(snapshot, {
        name: payload().name,
        address: payload().address,
        phone: payload().phone,
        footer: 'Pie original'
      });

      await service.update(payload({ name: 'Nombre posterior', footer: 'Otro pie' }));
      assert.equal(snapshot.name, payload().name);
      assert.equal(snapshot.footer, 'Pie original');
      assert.equal((await BusinessSettingsModel.findOne({})).name, 'Nombre posterior');
    });
  });
}
