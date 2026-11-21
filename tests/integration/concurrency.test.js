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

const DB_NAME = 'minimarket_test_02_auth_concurrency';
const AVAILABLE = Boolean(testMongoUri(DB_NAME));

async function loginCookies(app, email) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password: TEST_PASSWORD });
  assert.equal(response.status, 200);
  return cookiesFrom(response);
}

if (!AVAILABLE) {
  test('integración de concurrencia omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('02-auth: concurrencia del último administrador', () => {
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

    test('dos reducciones simultáneas terminan en 200 y 409 con un solo admin activo', async () => {
      const adminA = await createTestUser({ email: 'a@concurrency.test', role: 'admin' });
      const adminB = await createTestUser({ email: 'b@concurrency.test', role: 'admin' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const cookiesA = await loginCookies(app, 'a@concurrency.test');
      const cookiesB = await loginCookies(app, 'b@concurrency.test');

      const [responseA, responseB] = await Promise.all([
        request(app)
          .patch(`/api/users/${adminA.id}/status`)
          .set('Cookie', cookieHeaders(cookiesA))
          .set('X-CSRF-Token', cookiesA['XSRF-TOKEN'])
          .send({ isActive: false }),
        request(app)
          .patch(`/api/users/${adminB.id}/status`)
          .set('Cookie', cookieHeaders(cookiesB))
          .set('X-CSRF-Token', cookiesB['XSRF-TOKEN'])
          .send({ isActive: false })
      ]);

      assert.deepEqual([responseA.status, responseB.status].sort(), [200, 409]);
      const conflict = responseA.status === 409 ? responseA : responseB;
      assert.equal(conflict.body.error.code, 'CONFLICT');

      const winner = responseA.status === 200 ? adminA : adminB;
      const loser = responseA.status === 200 ? adminB : adminA;
      const winnerCookies = responseA.status === 200 ? cookiesA : cookiesB;
      const loserCookies = responseA.status === 200 ? cookiesB : cookiesA;

      const activeAdmins = await UserModel.countDocuments({ role: 'admin', isActive: true });
      assert.equal(activeAdmins, 1);
      assert.equal((await UserModel.findById(winner.id)).isActive, false);
      assert.equal((await UserModel.findById(loser.id)).isActive, true);

      const winnerSessions = await SessionModel.find({ userId: winner.id });
      assert.equal(winnerSessions.length, 1);
      assert.ok(winnerSessions[0].revokedAt instanceof Date);
      assert.equal((await SessionModel.findOne({ userId: loser.id })).revokedAt, null);

      const replayWinner = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${winnerCookies.minimarket_session}`);
      const replayLoser = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${loserCookies.minimarket_session}`);
      assert.equal(replayWinner.status, 401);
      assert.equal(replayLoser.status, 200);
    });

    test('dos degradaciones simultáneas también conservan un administrador', async () => {
      const adminA = await createTestUser({ email: 'a2@concurrency.test', role: 'admin' });
      const adminB = await createTestUser({ email: 'b2@concurrency.test', role: 'admin' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const cookiesA = await loginCookies(app, 'a2@concurrency.test');
      const cookiesB = await loginCookies(app, 'b2@concurrency.test');

      const [responseA, responseB] = await Promise.all([
        request(app)
          .patch(`/api/users/${adminA.id}`)
          .set('Cookie', cookieHeaders(cookiesA))
          .set('X-CSRF-Token', cookiesA['XSRF-TOKEN'])
          .send({ role: 'seller' }),
        request(app)
          .patch(`/api/users/${adminB.id}`)
          .set('Cookie', cookieHeaders(cookiesB))
          .set('X-CSRF-Token', cookiesB['XSRF-TOKEN'])
          .send({ role: 'seller' })
      ]);

      assert.deepEqual([responseA.status, responseB.status].sort(), [200, 409]);
      assert.equal(await UserModel.countDocuments({ role: 'admin', isActive: true }), 1);
      const integrity = await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID);
      assert.equal(integrity.revision, 1, 'solo se confirma la escritura de control de la transacción ganadora');
    });

    test('inicialización concurrente del documento de control no crea duplicados', async () => {
      await Promise.all(Array.from({ length: 8 }, () => ensureAdminIntegrity()));

      assert.equal(await AdminIntegrityModel.countDocuments(), 1);
      assert.equal((await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID)).revision, 0);
    });
  });
}
