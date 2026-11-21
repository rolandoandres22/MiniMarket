import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import {
  buildAuthApp,
  connectTestDb,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  resetAuthData,
  testMongoUri,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import { SessionModel } from '../../src/models/session.model.js';
import { UserModel } from '../../src/models/user.model.js';
import { AdminIntegrityModel, ADMIN_INTEGRITY_ID, ensureAdminIntegrity } from '../../src/models/adminIntegrity.model.js';
import { comparePassword } from '../../src/services/password.service.js';

const DB_NAME = 'minimarket_test_02_auth_revocation';
const AVAILABLE = Boolean(testMongoUri(DB_NAME));

async function login(app, email, password = TEST_PASSWORD) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password });
  assert.equal(response.status, 200);
  return cookiesFrom(response);
}

async function loginAgent(app, email, password = TEST_PASSWORD) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password });
  assert.equal(response.status, 200);
  return { agent, cookies: cookiesFrom(response) };
}

if (!AVAILABLE) {
  test('integración de revocación omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('02-auth: revocación e integridad administrativa', () => {
    let connected = false;

    before(async () => {
      connected = await connectTestDb(DB_NAME);
      assert.ok(connected);
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetAuthData();
    });

    test('desactivar un usuario revoca todas sus sesiones vigentes', async () => {
      await createTestUser({ email: 'admin@rev.test', role: 'admin' });
      const target = await createTestUser({ email: 'seller@rev.test' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const first = await login(app, 'seller@rev.test');
      const second = await login(app, 'seller@rev.test');
      const admin = await loginAgent(app, 'admin@rev.test');

      const response = await admin.agent
        .patch(`/api/users/${target.id}/status`)
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({ isActive: false });
      assert.equal(response.status, 200);
      assert.equal(response.body.isActive, false);

      for (const cookies of [first, second]) {
        const replay = await request(app)
          .get('/api/auth/me')
          .set('Cookie', `minimarket_session=${cookies.minimarket_session}`);
        assert.equal(replay.status, 401);
      }

      const sessions = await SessionModel.find({ userId: target.id });
      assert.equal(sessions.length, 2);
      assert.ok(sessions.every((session) => session.revokedAt instanceof Date));
      assert.equal((await admin.agent.get('/api/auth/me')).status, 200);
    });

    test('cambiar el rol revoca todas las sesiones y se usa el rol persistido', async () => {
      await createTestUser({ email: 'admin@rev.test', role: 'admin' });
      const target = await createTestUser({ email: 'seller@rev.test', role: 'seller' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const oldSession = await login(app, 'seller@rev.test');
      const admin = await loginAgent(app, 'admin@rev.test');

      const response = await admin.agent
        .patch(`/api/users/${target.id}`)
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({ role: 'admin' });
      assert.equal(response.status, 200);
      assert.equal(response.body.role, 'admin');

      const replay = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${oldSession.minimarket_session}`);
      assert.equal(replay.status, 401);
      assert.ok((await SessionModel.findOne({ userId: target.id })).revokedAt);
    });

    test('un cambio de rol directo en la base invalida el token anterior', async () => {
      await createTestUser({ email: 'directo@rev.test', role: 'admin' });
      const app = buildAuthApp();
      const cookies = await login(app, 'directo@rev.test');

      await UserModel.updateOne({ email: 'directo@rev.test' }, { $set: { role: 'seller' } });

      const response = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${cookies.minimarket_session}`);
      assert.equal(response.status, 401);
    });

    test('restablecer contraseña revoca sesiones y no devuelve la nueva contraseña', async () => {
      await createTestUser({ email: 'admin@rev.test', role: 'admin' });
      const target = await createTestUser({ email: 'seller@rev.test' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const first = await login(app, 'seller@rev.test');
      const second = await login(app, 'seller@rev.test');
      const admin = await loginAgent(app, 'admin@rev.test');
      const newPassword = 'nueva1234';

      const response = await admin.agent
        .patch(`/api/users/${target.id}/password`)
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({ newPassword });
      assert.equal(response.status, 200);
      assert.equal(JSON.stringify(response.body).includes(newPassword), false);
      assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);

      for (const cookies of [first, second]) {
        const replay = await request(app)
          .get('/api/auth/me')
          .set('Cookie', `minimarket_session=${cookies.minimarket_session}`);
        assert.equal(replay.status, 401);
      }

      const relogin = await request(app)
        .post('/api/auth/login')
        .send({ email: 'seller@rev.test', password: newPassword });
      assert.equal(relogin.status, 200);
    });

    test('cambio de contraseña propio revoca todas las sesiones, incluida la actual', async () => {
      const target = await createTestUser({ email: 'propia@rev.test' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const first = await login(app, 'propia@rev.test');
      const second = await login(app, 'propia@rev.test');
      const newPassword = 'cambio1234';

      const response = await request(app)
        .patch('/api/auth/change-password')
        .set('Cookie', cookieHeaders(first))
        .set('X-CSRF-Token', first['XSRF-TOKEN'])
        .send({ currentPassword: TEST_PASSWORD, newPassword });
      assert.equal(response.status, 200);
      assert.ok((response.headers['set-cookie'] ?? []).some((h) => h.startsWith('minimarket_session=;')));

      for (const cookies of [first, second]) {
        const replay = await request(app)
          .get('/api/auth/me')
          .set('Cookie', `minimarket_session=${cookies.minimarket_session}`);
        assert.equal(replay.status, 401);
      }

      const stored = await UserModel.findById(target.id).select('+passwordHash');
      assert.equal(await comparePassword(newPassword, stored.passwordHash), true);
      const relogin = await request(app)
        .post('/api/auth/login')
        .send({ email: 'propia@rev.test', password: newPassword });
      assert.equal(relogin.status, 200);
    });

    test('contraseña actual errónea responde 401 sin revocar ni cambiar el hash', async () => {
      const target = await createTestUser({ email: 'errada@rev.test' });
      const app = buildAuthApp();
      const cookies = await login(app, 'errada@rev.test');
      const before = (await UserModel.findById(target.id).select('+passwordHash')).passwordHash;

      const response = await request(app)
        .patch('/api/auth/change-password')
        .set('Cookie', cookieHeaders(cookies))
        .set('X-CSRF-Token', cookies['XSRF-TOKEN'])
        .send({ currentPassword: 'errada1234', newPassword: 'nueva1234' });
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'UNAUTHORIZED');

      const after = (await UserModel.findById(target.id).select('+passwordHash')).passwordHash;
      assert.equal(after, before);
      assert.equal((await SessionModel.findOne({ userId: target.id })).revokedAt, null);
      assert.equal((await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${cookies.minimarket_session}`)).status, 200);
    });

    test('el último administrador activo no puede desactivarse ni degradarse', async () => {
      const admin = await createTestUser({ email: 'unico@rev.test', role: 'admin' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const session = await loginAgent(app, 'unico@rev.test');

      const deactivate = await session.agent
        .patch(`/api/users/${admin.id}/status`)
        .set('X-CSRF-Token', session.cookies['XSRF-TOKEN'])
        .send({ isActive: false });
      assert.equal(deactivate.status, 409);
      assert.equal(deactivate.body.error.code, 'CONFLICT');

      const degrade = await session.agent
        .patch(`/api/users/${admin.id}`)
        .set('X-CSRF-Token', session.cookies['XSRF-TOKEN'])
        .send({ role: 'seller' });
      assert.equal(degrade.status, 409);

      const stored = await UserModel.findById(admin.id);
      assert.equal(stored.role, 'admin');
      assert.equal(stored.isActive, true);
      assert.equal((await session.agent.get('/api/auth/me')).status, 200);

      const integrity = await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID);
      assert.equal(integrity.revision, 0, 'las transacciones abortadas no incrementan la revisión');
    });

    test('AdminIntegrity se inicializa de forma idempotente y solo cambia en reductoras válidas', async () => {
      await ensureAdminIntegrity();
      await ensureAdminIntegrity();
      assert.equal(await AdminIntegrityModel.countDocuments(), 1);
      assert.equal((await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID)).revision, 0);

      await createTestUser({ email: 'admin1@rev.test', role: 'admin' });
      const target = await createTestUser({ email: 'admin2@rev.test', role: 'admin' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const admin = await loginAgent(app, 'admin1@rev.test');

      const response = await admin.agent
        .patch(`/api/users/${target.id}/status`)
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({ isActive: false });
      assert.equal(response.status, 200);
      assert.equal((await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID)).revision, 1);
      assert.equal(await UserModel.countDocuments({ role: 'admin', isActive: true }), 1);
    });
  });
}
