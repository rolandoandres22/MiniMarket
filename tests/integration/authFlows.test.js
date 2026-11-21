import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createHmac } from 'node:crypto';

import {
  buildAuthApp,
  connectTestDb,
  cookieHeaders,
  cookiesFrom,
  createTestUser,
  disconnectTestDb,
  publicFields,
  resetAuthData,
  testMongoUri,
  TEST_JWT_SECRET,
  TEST_PASSWORD
} from '../helpers/buildAuthApp.js';
import { SessionModel } from '../../src/models/session.model.js';
import { UserModel } from '../../src/models/user.model.js';
import { createCsrfService } from '../../src/services/csrf.service.js';
import { createLogger } from '../../src/config/logger.js';

const DB_NAME = 'minimarket_test_02_auth_flows';
const AVAILABLE = Boolean(testMongoUri(DB_NAME));

function sortedKeys(value) {
  return Object.keys(value).sort();
}

function tokenFromCookie(response) {
  return cookiesFrom(response).minimarket_session;
}

async function loginAgent(app, email, password = TEST_PASSWORD) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password });
  assert.equal(response.status, 200);
  return { agent, cookies: cookiesFrom(response), response };
}

if (!AVAILABLE) {
  test('integración de autenticación omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('02-auth: flujos HTTP con MongoDB de prueba aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectTestDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetAuthData();
    });

    test('login emite cookies correctas, claims HS256 y sesión persistida sin secretos', async () => {
      const user = await createTestUser({
        email: 'admin@flows.test',
        role: 'admin',
        firstName: 'Ana',
        lastName: 'Admin'
      });
      const app = buildAuthApp();

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: ' ADMIN@FLOWS.TEST ', password: TEST_PASSWORD });

      assert.equal(response.status, 200);
      assert.deepEqual(sortedKeys(response.body), publicFields());
      assert.equal(response.body.email, 'admin@flows.test');
      assert.equal(JSON.stringify(response.body).includes(TEST_PASSWORD), false);
      assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
      assert.equal(JSON.stringify(response.body).includes('jti'), false);
      assert.equal(JSON.stringify(response.body).includes('minimarket_session'), false);

      const raw = response.headers['set-cookie'] ?? [];
      const sessionHeader = raw.find((header) => header.startsWith('minimarket_session='));
      const csrfHeader = raw.find((header) => header.startsWith('XSRF-TOKEN='));
      assert.ok(sessionHeader);
      assert.ok(csrfHeader);
      assert.match(sessionHeader, /HttpOnly/);
      assert.match(sessionHeader, /Path=\/api/);
      assert.match(sessionHeader, /SameSite=Lax/);
      assert.match(sessionHeader, /Max-Age=28800/);
      assert.doesNotMatch(sessionHeader, /Secure/);
      assert.doesNotMatch(csrfHeader, /HttpOnly/);
      assert.match(csrfHeader, /Path=\//);
      assert.match(csrfHeader, /SameSite=Lax/);
      assert.match(csrfHeader, /Max-Age=28800/);

      const cookies = cookiesFrom(response);
      const decoded = jwt.decode(cookies.minimarket_session, { complete: true });
      assert.equal(decoded.header.alg, 'HS256');
      assert.equal(decoded.payload.sub, String(user.id));
      assert.equal(decoded.payload.role, 'admin');
      assert.ok(decoded.payload.jti);
      assert.equal(decoded.payload.exp - decoded.payload.iat, 28800);

      const session = await SessionModel.findOne({ jti: decoded.payload.jti });
      assert.ok(session);
      assert.equal(session.expiresAt.getTime(), decoded.payload.exp * 1000);
      assert.equal(session.revokedAt, null);

      const csrfParts = cookies['XSRF-TOKEN'].split('.');
      assert.equal(csrfParts.length, 3);
      assert.equal(cookies['XSRF-TOKEN'].includes(decoded.payload.jti), false);

      const stored = await UserModel.findById(user.id).select('+passwordHash');
      assert.match(stored.passwordHash, /^\$2[aby]\$10\$/);
      assert.notEqual(stored.passwordHash, TEST_PASSWORD);
    });

    test('en producción ambas cookies incluyen Secure', async () => {
      await createTestUser({ email: 'prod@flows.test' });
      const app = buildAuthApp({ nodeEnv: 'production' });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'prod@flows.test', password: TEST_PASSWORD });

      assert.equal(response.status, 200);
      const raw = response.headers['set-cookie'] ?? [];
      assert.match(raw.find((header) => header.startsWith('minimarket_session=')), /Secure/);
      assert.match(raw.find((header) => header.startsWith('XSRF-TOKEN=')), /Secure/);
    });

    test('credenciales inválidas devuelven 401 genérico y no crean sesión', async () => {
      await createTestUser({ email: 'activo@flows.test' });
      await createTestUser({ email: 'inactivo@flows.test', isActive: false });
      const app = buildAuthApp({ loginRateLimitMax: 20 });

      const wrong = await request(app)
        .post('/api/auth/login')
        .send({ email: 'activo@flows.test', password: 'incorrecta1' });
      const missing = await request(app)
        .post('/api/auth/login')
        .send({ email: 'noexiste@flows.test', password: 'incorrecta1' });
      const inactive = await request(app)
        .post('/api/auth/login')
        .send({ email: 'inactivo@flows.test', password: TEST_PASSWORD });

      for (const response of [wrong, missing, inactive]) {
        assert.equal(response.status, 401);
        assert.deepEqual(response.body, {
          error: {
            code: 'UNAUTHORIZED',
            message: 'Credenciales inválidas',
            details: []
          }
        });
        assert.equal((response.headers['set-cookie'] ?? []).some((h) => h.startsWith('minimarket_session=')), false);
      }

      assert.equal(await SessionModel.countDocuments(), 0);
    });

    test('rutas protegidas rechazan cookie ausente, JWT alterado, sesión revocada y usuario inactivo', async () => {
      const user = await createTestUser({ email: 'rutas@flows.test' });
      const app = buildAuthApp();

      const login = await request(app)
        .post('/api/auth/login')
        .send({ email: 'rutas@flows.test', password: TEST_PASSWORD });
      assert.equal(login.status, 200);
      const validCookie = tokenFromCookie(login);

      const noCookie = await request(app).get('/api/auth/me');
      assert.equal(noCookie.status, 401);
      assert.equal(noCookie.body.error.code, 'UNAUTHORIZED');

      const tampered = `${validCookie.slice(0, -2)}xx`;
      const badJwt = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${tampered}`);
      assert.equal(badJwt.status, 401);

      await SessionModel.updateOne({ jti: jwt.decode(validCookie).jti }, { $set: { revokedAt: new Date() } });
      const revoked = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${validCookie}`);
      assert.equal(revoked.status, 401);

      await SessionModel.updateOne({ jti: jwt.decode(validCookie).jti }, { $set: { revokedAt: null } });
      await UserModel.updateOne({ _id: user.id }, { $set: { isActive: false } });
      const inactive = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${validCookie}`);
      assert.equal(inactive.status, 401);

      const publicHealth = await request(app)
        .get('/api/health')
        .set('Cookie', 'minimarket_session=token-invalido');
      const publicDocs = await request(app)
        .get('/api/docs.json')
        .set('Cookie', 'minimarket_session=token-invalido');
      assert.equal(publicHealth.status, 200);
      assert.equal(publicDocs.status, 200);
    });

    test('admin crea empleados; seller no; email duplicado y register público se rechazan', async () => {
      await createTestUser({ email: 'admin@flows.test', role: 'admin' });
      await createTestUser({ email: 'seller@flows.test', role: 'seller' });
      const app = buildAuthApp({ loginRateLimitMax: 20 });
      const admin = await loginAgent(app, 'admin@flows.test');
      const seller = await loginAgent(app, 'seller@flows.test');

      const created = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Nuevo',
          lastName: 'Empleado',
          email: 'NUEVO@flows.test',
          password: 'empleado123',
          role: 'seller'
        });
      assert.equal(created.status, 201);
      assert.equal(created.body.email, 'nuevo@flows.test');
      assert.deepEqual(sortedKeys(created.body), publicFields());

      const duplicate = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Otro',
          lastName: 'Empleado',
          email: 'nuevo@FLOWS.test',
          password: 'empleado123'
        });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.error.code, 'CONFLICT');
      assert.equal(await UserModel.countDocuments(), 3);

      const forbidden = await seller.agent
        .post('/api/users')
        .set('X-CSRF-Token', seller.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Prohibido',
          lastName: 'Empleado',
          email: 'prohibido@flows.test',
          password: 'empleado123'
        });
      assert.equal(forbidden.status, 403);
      assert.equal(forbidden.body.error.code, 'FORBIDDEN');

      const anonymous = await request(app).post('/api/users').send({});
      assert.equal(anonymous.status, 401);
    });

    test('listado pagina, valida query y devuelve 404 para ids inexistentes', async () => {
      await createTestUser({ email: 'admin@flows.test', role: 'admin' });
      await createTestUser({ email: 'u1@flows.test' });
      await createTestUser({ email: 'u2@flows.test' });
      const app = buildAuthApp();
      const admin = await loginAgent(app, 'admin@flows.test');

      const page = await admin.agent.get('/api/users?page=2&limit=1');
      assert.equal(page.status, 200);
      assert.equal(page.body.page, 2);
      assert.equal(page.body.limit, 1);
      assert.equal(page.body.total, 3);
      assert.equal(page.body.totalPages, 3);
      assert.equal(page.body.items.length, 1);

      const invalid = await admin.agent.get('/api/users?page=0');
      assert.equal(invalid.status, 400);
      assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
      assert.equal(invalid.body.error.details[0].field, 'page');

      const missing = await admin.agent.get(`/api/users/${new mongoose.Types.ObjectId()}`);
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'NOT_FOUND');
    });

    test('perfil propio consulta y edita solo nombre y apellido', async () => {
      const user = await createTestUser({ email: 'perfil@flows.test', role: 'seller' });
      const app = buildAuthApp();
      const session = await loginAgent(app, 'perfil@flows.test');

      const me = await session.agent.get('/api/auth/me');
      assert.equal(me.status, 200);
      assert.equal(me.body.id, String(user.id));

      const updated = await session.agent
        .patch('/api/auth/me')
        .set('X-CSRF-Token', session.cookies['XSRF-TOKEN'])
        .send({ firstName: 'Cambió', lastName: 'Apellido' });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.firstName, 'Cambió');
      assert.equal(updated.body.email, 'perfil@flows.test');
      assert.equal(updated.body.role, 'seller');
      assert.equal(updated.body.isActive, true);

      const rejected = await session.agent
        .patch('/api/auth/me')
        .set('X-CSRF-Token', session.cookies['XSRF-TOKEN'])
        .send({ role: 'admin' });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.error.details[0].field, 'role');
    });

    test('logout revoca el jti actual, expira la cookie y bloquea su reutilización', async () => {
      await createTestUser({ email: 'logout@flows.test' });
      const app = buildAuthApp();
      const session = await loginAgent(app, 'logout@flows.test');
      const oldCookie = tokenFromCookie(session.response);

      const logout = await session.agent
        .post('/api/auth/logout')
        .set('X-CSRF-Token', session.cookies['XSRF-TOKEN']);
      assert.equal(logout.status, 200);
      const cleared = (logout.headers['set-cookie'] ?? []).find((h) => h.startsWith('minimarket_session='));
      assert.ok(cleared);
      assert.match(cleared, /Max-Age=0|Expires=/);

      const stored = await SessionModel.findOne({ jti: jwt.decode(oldCookie).jti });
      assert.ok(stored.revokedAt);

      const reuse = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `minimarket_session=${oldCookie}`);
      assert.equal(reuse.status, 401);
    });

    test('CSRF: falta de cabecera, token alterado y token expirado devuelven 403 sin mutar', async () => {
      await createTestUser({ email: 'admin@flows.test', role: 'admin' });
      const app = buildAuthApp();
      const admin = await loginAgent(app, 'admin@flows.test');
      const payload = {
        firstName: 'Sin',
        lastName: 'Crear',
        email: 'csrf@flows.test',
        password: 'empleado123'
      };

      const missing = await admin.agent.post('/api/users').send(payload);
      assert.equal(missing.status, 403);
      assert.equal(missing.body.error.code, 'FORBIDDEN');

      const altered = `${admin.cookies['XSRF-TOKEN'].slice(0, -1)}x`;
      const changed = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', altered)
        .send(payload);
      assert.equal(changed.status, 403);

      const jti = jwt.decode(admin.cookies.minimarket_session).jti;
      const expired = createCsrfService({ jwtSecret: TEST_JWT_SECRET, ttlMs: -1000 }).issue(jti);
      const expiredResponse = await request(app)
        .post('/api/users')
        .set('Cookie', cookieHeaders({
          minimarket_session: admin.cookies.minimarket_session,
          'XSRF-TOKEN': expired
        }))
        .set('X-CSRF-Token', expired)
        .send(payload);
      assert.equal(expiredResponse.status, 403);
      assert.equal(await UserModel.countDocuments(), 1);
    });

    test('CSRF: token de otra sesión del mismo usuario se rechaza', async () => {
      await createTestUser({ email: 'admin@flows.test', role: 'admin' });
      const app = buildAuthApp();
      const sessionA = await loginAgent(app, 'admin@flows.test');
      const sessionB = await loginAgent(app, 'admin@flows.test');
      const jtiA = jwt.decode(sessionA.cookies.minimarket_session).jti;
      const jtiB = jwt.decode(sessionB.cookies.minimarket_session).jti;
      assert.notEqual(jtiA, jtiB);

      const response = await request(app)
        .patch('/api/auth/me')
        .set('Cookie', cookieHeaders({
          minimarket_session: sessionB.cookies.minimarket_session,
          'XSRF-TOKEN': sessionA.cookies['XSRF-TOKEN']
        }))
        .set('X-CSRF-Token', sessionA.cookies['XSRF-TOKEN'])
        .send({ firstName: 'No debería' });

      assert.equal(response.status, 403);
      const stored = await UserModel.findOne({ email: 'admin@flows.test' });
      assert.equal(stored.firstName, 'Usuario');
    });

    test('CORS autoriza X-CSRF-Token con credenciales sin exponer cookies de otro host', async () => {
      const app = buildAuthApp();
      const preflight = await request(app)
        .options('/api/auth/login')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'X-CSRF-Token');

      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:5173');
      assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
      assert.match(preflight.headers['access-control-allow-headers'] ?? '', /X-CSRF-Token/i);

      const otherOrigin = await request(app)
        .get('/api/health')
        .set('Origin', 'https://otro-dominio.example');
      assert.notEqual(otherOrigin.headers['access-control-allow-origin'], 'https://otro-dominio.example');
    });

    test('login no exige CSRF y emite un token nuevo por sesión', async () => {
      await createTestUser({ email: 'csrf-login@flows.test' });
      const app = buildAuthApp();

      const first = await request(app)
        .post('/api/auth/login')
        .send({ email: 'csrf-login@flows.test', password: TEST_PASSWORD });
      const second = await request(app)
        .post('/api/auth/login')
        .send({ email: 'csrf-login@flows.test', password: TEST_PASSWORD });

      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.notEqual(cookiesFrom(first)['XSRF-TOKEN'], cookiesFrom(second)['XSRF-TOKEN']);
    });

    test('limitador de login responde 429 en el sexto fallo y con Retry-After', async () => {
      await createTestUser({ email: 'limite@flows.test' });
      const app = buildAuthApp({ loginRateLimitMax: 5 });

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const response = await request(app)
          .post('/api/auth/login')
          .send({ email: 'limite@flows.test', password: 'incorrecta1' });
        assert.equal(response.status, 401);
      }

      const blocked = await request(app)
        .post('/api/auth/login')
        .send({ email: 'limite@flows.test', password: TEST_PASSWORD });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.body.error.code, 'RATE_LIMITED');
      assert.ok(blocked.headers['retry-after']);
    });

    test('un login correcto no incrementa el contador de fallos', async () => {
      await createTestUser({ email: 'limite-ok@flows.test' });
      const app = buildAuthApp({ loginRateLimitMax: 3 });

      const failed = await request(app)
        .post('/api/auth/login')
        .send({ email: 'limite-ok@flows.test', password: 'incorrecta1' });
      const success = await request(app)
        .post('/api/auth/login')
        .send({ email: 'limite-ok@flows.test', password: TEST_PASSWORD });
      const failedAgain = await request(app)
        .post('/api/auth/login')
        .send({ email: 'limite-ok@flows.test', password: 'incorrecta1' });
      const successAgain = await request(app)
        .post('/api/auth/login')
        .send({ email: 'limite-ok@flows.test', password: TEST_PASSWORD });

      assert.equal(failed.status, 401);
      assert.equal(success.status, 200);
      assert.equal(failedAgain.status, 401);
      assert.equal(successAgain.status, 200);
    });

    test('validaciones devuelven 400 con detalles por campo', async () => {
      await createTestUser({ email: 'admin@flows.test', role: 'admin' });
      const app = buildAuthApp();
      const admin = await loginAgent(app, 'admin@flows.test');

      const badEmail = await request(app)
        .post('/api/auth/login')
        .send({ email: 'sin-formato', password: TEST_PASSWORD });
      assert.equal(badEmail.status, 400);
      assert.equal(badEmail.body.error.details[0].field, 'email');

      const badPassword = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Ana',
          lastName: 'Pérez',
          email: 'ana@flows.test',
          password: 'solo-letras'
        });
      assert.equal(badPassword.status, 400);
      assert.equal(badPassword.body.error.details[0].field, 'password');

      const badRole = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Ana',
          lastName: 'Pérez',
          email: 'ana@flows.test',
          password: 'empleado123',
          role: 'root'
        });
      assert.equal(badRole.status, 400);
      assert.equal(badRole.body.error.details[0].field, 'role');

      const badName = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: '  ',
          lastName: 'Pérez',
          email: 'ana@flows.test',
          password: 'empleado123'
        });
      assert.equal(badName.status, 400);

      const badStatus = await admin.agent
        .post('/api/users')
        .set('X-CSRF-Token', admin.cookies['XSRF-TOKEN'])
        .send({
          firstName: 'Ana',
          lastName: 'Pérez',
          email: 'ana@flows.test',
          password: 'empleado123',
          isActive: 'true'
        });
      assert.equal(badStatus.status, 400);
      assert.equal(badStatus.body.error.details[0].field, 'isActive');
    });

    test('respuestas y logs no contienen contraseñas, hashes, JWT, jti ni secretos', async () => {
      const password = 'secreto123';
      const chunks = [];
      const logger = createLogger({
        level: 'info',
        destination: { write(message) { chunks.push(String(message)); } }
      });
      const user = await createTestUser({ email: 'secretos@flows.test', password });
      const app = buildAuthApp({ logger });

      const failed = await request(app)
        .post('/api/auth/login')
        .send({ email: 'secretos@flows.test', password: 'incorrecta1' });
      const login = await request(app)
        .post('/api/auth/login')
        .send({ email: 'secretos@flows.test', password });
      const cookies = cookiesFrom(login);
      const csrf = cookies['XSRF-TOKEN'];
      const changed = await request(app)
        .patch('/api/auth/change-password')
        .set('Cookie', cookieHeaders(cookies))
        .set('X-CSRF-Token', csrf)
        .send({ currentPassword: password, newPassword: 'nuevo1234' });

      assert.equal(failed.status, 401);
      assert.equal(login.status, 200);
      assert.equal(changed.status, 200);

      const stored = await UserModel.findById(user.id).select('+passwordHash');
      const jti = jwt.decode(cookies.minimarket_session).jti;
      const combined = chunks.join('\n');
      const bodies = [failed.text, login.text, changed.text].join('\n');

      for (const needle of [password, 'incorrecta1', 'nuevo1234', stored.passwordHash, cookies.minimarket_session, jti, TEST_JWT_SECRET]) {
        assert.equal(bodies.includes(needle), false, `el cuerpo no debe contener ${needle.slice(0, 8)}`);
        assert.equal(combined.includes(needle), false, `el log no debe contener ${needle.slice(0, 8)}`);
      }
      assert.equal(combined.includes('cookie'), false);
      assert.equal(combined.includes('set-cookie'), false);
    });

    test('la clave CSRF depende del jti y no puede reconstruirse sin el secreto', () => {
      const service = createCsrfService({ jwtSecret: TEST_JWT_SECRET });
      const derived = service.deriveKey('jti-a');
      const expected = createHmac('sha256', TEST_JWT_SECRET)
        .update('csrf-session|jti-a')
        .digest();

      assert.deepEqual(derived, expected);
      assert.notDeepEqual(derived, service.deriveKey('jti-b'));
    });
  });
}
