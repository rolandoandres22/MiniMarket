import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express from 'express';
import { describe, it } from 'node:test';

import { createCsrfMiddleware } from '../../src/middlewares/csrf.js';
import { validateLogin } from '../../src/validators/user.validator.js';
import { handleWebRequest } from '../../src/vercelHandler.js';

const BASE_URL = 'https://mini-market-livid.vercel.app';

/**
 * Manejador de errores mínimo: reproduce el sobre uniforme sin exponer el error
 * original ni el cuerpo que pudo provocar el fallo.
 * @param {*} err Error de Express o de `body-parser`.
 * @param {*} _req Solicitud sin uso.
 * @param {*} res Respuesta de Express.
 * @param {*} _next Función sin uso.
 * @returns {void}
 */
function errorEnvelope(err, _req, res, _next) {
  const expected = Number.isInteger(err.status) && err.status >= 400 && err.status < 500;
  const status = expected ? err.status : 400;
  const known = err.name === 'HttpError';

  res.status(status).json({
    error: {
      code: known ? err.code : 'VALIDATION_ERROR',
      message: known ? err.message : 'Datos inválidos',
      details: known && Array.isArray(err.details) ? err.details : []
    }
  });
}

/**
 * App Express con el mismo middleware de JSON que usa la API real.
 * @returns {import('express').Express} App de prueba.
 */
function echoJsonApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.all('/api/echo', (req, res) => {
    res.json({
      method: req.method,
      body: req.body ?? null,
      contentType: req.headers['content-type'] ?? null,
      contentLength: req.headers['content-length'] ?? null,
      transferEncoding: req.headers['transfer-encoding'] ?? null,
      cookie: req.headers.cookie ?? null,
      csrfHeader: req.get('x-csrf-token') ?? null
    });
  });

  app.use(errorEnvelope);
  return app;
}

/**
 * Invoca la app a través del adaptador y devuelve la respuesta Web ya leída.
 * @param {Function} app App Express de prueba.
 * @param {string} path Ruta absoluta dentro de la API.
 * @param {Object} [options] Opciones de la Web Request.
 * @returns {Promise<{status: number, headers: Headers, json: Object}>} Respuesta leída.
 */
async function call(app, path, options = {}) {
  const response = await handleWebRequest(app, new Request(`${BASE_URL}${path}`, options));
  return { status: response.status, headers: response.headers, json: await response.json() };
}

describe('adaptador Vercel con express.json()', () => {
  it('POST entrega el objeto JSON completo al middleware', async () => {
    const raw = JSON.stringify({ email: 'user@example.com', password: 'ClaveSegura123' });

    const result = await call(echoJsonApp(), '/api/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.json.body, { email: 'user@example.com', password: 'ClaveSegura123' });
    assert.equal(result.json.contentLength, String(Buffer.byteLength(raw)));
    assert.equal(result.json.contentType, 'application/json');
    assert.equal(result.json.transferEncoding, null);
  });

  it('PATCH entrega el objeto JSON completo al middleware', async () => {
    const raw = JSON.stringify({ firstName: 'Ana', lastName: 'Pérez' });

    const result = await call(echoJsonApp(), '/api/echo', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: raw
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.json.body, { firstName: 'Ana', lastName: 'Pérez' });
    assert.equal(result.json.contentLength, String(Buffer.byteLength(raw)));
  });

  it('PUT entrega el objeto JSON completo al middleware', async () => {
    const raw = JSON.stringify({ activo: true, cantidad: 3 });

    const result = await call(echoJsonApp(), '/api/echo', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: raw
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.json.body, { activo: true, cantidad: 3 });
  });

  it('POST sin cuerpo no inventa un objeto', async () => {
    const result = await call(echoJsonApp(), '/api/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' }
    });

    assert.equal(result.status, 200);
    assert.equal(result.json.body, null);
    assert.equal(result.json.contentLength, null);
  });

  it('JSON malformado devuelve el sobre uniforme sin el cuerpo', async () => {
    const raw = '{"email":';

    const result = await call(echoJsonApp(), '/api/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw
    });

    assert.equal(result.status, 400);
    assert.equal(result.json.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(result.json.error.details));
    assert.ok(!JSON.stringify(result.json).includes(raw));
  });

  it('GET sin cuerpo conserva método, ruta y respuesta', async () => {
    const result = await call(echoJsonApp(), '/api/echo?origen=vercel');

    assert.equal(result.status, 200);
    assert.equal(result.json.method, 'GET');
    assert.equal(result.json.body, null);
    assert.equal(result.json.contentLength, null);
  });
});

/**
 * App de login que usa el validador real sin tocar MongoDB ni servicios.
 * @returns {import('express').Express} App de prueba.
 */
function loginJsonApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.post('/api/auth/login', (req, res, next) => {
    try {
      validateLogin(req.body);
      res.setHeader('Set-Cookie', [
        'XSRF-TOKEN=csrf-token-de-prueba; Path=/; SameSite=Lax',
        'minimarket_session=jwt-de-prueba; Path=/api; HttpOnly; SameSite=Lax'
      ]);
      res.json({
        ok: true,
        email: req.body.email,
        passwordReceived: typeof req.body.password === 'string',
        csrfCookie: req.cookies?.['XSRF-TOKEN'] ?? null
      });
    } catch (error) {
      next(error);
    }
  });

  app.use(errorEnvelope);
  return app;
}

/**
 * App con autenticación simulada y el middleware CSRF real.
 * @returns {import('express').Express} App de prueba.
 */
function csrfJsonApp() {
  const csrf = createCsrfMiddleware({
    csrfService: {
      verify: (token, jti) => token === 'csrf-token-de-prueba' && jti === 'jti-de-prueba'
    }
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.auth = { jti: 'jti-de-prueba' };
    next();
  });
  app.use(csrf);

  app.patch('/api/profile', (req, res) => {
    res.json({
      ok: true,
      body: req.body,
      csrfCookie: req.cookies?.['XSRF-TOKEN'] ?? null,
      csrfHeader: req.get('x-csrf-token') ?? null
    });
  });

  app.use(errorEnvelope);
  return app;
}

describe('autenticación y CSRF a través del adaptador Vercel', () => {
  it('login recibe email y password y conserva las cookies de respuesta', async () => {
    const captured = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...args) => captured.push(args.map(String).join(' '));
    console.error = (...args) => captured.push(args.map(String).join(' '));

    let result;
    try {
      result = await call(loginJsonApp(), '/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'XSRF-TOKEN=csrf-token-de-prueba'
        },
        body: JSON.stringify({ email: 'user@example.com', password: 'ClaveSegura123' })
      });
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }

    assert.equal(result.status, 200);
    assert.equal(result.json.ok, true);
    assert.equal(result.json.email, 'user@example.com');
    assert.equal(result.json.passwordReceived, true);
    assert.equal(result.json.csrfCookie, 'csrf-token-de-prueba');

    const cookies = result.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.match(cookies[0], /^XSRF-TOKEN=csrf-token-de-prueba; Path=\/; SameSite=Lax/);
    assert.match(cookies[1], /^minimarket_session=jwt-de-prueba; Path=\/api; HttpOnly; SameSite=Lax/);

    const logs = captured.join('\n');
    assert.ok(!logs.includes('ClaveSegura123'));
    assert.ok(!logs.includes('jwt-de-prueba'));
    assert.ok(!logs.includes('csrf-token-de-prueba'));
  });

  it('PATCH autenticado conserva cookies y cabecera CSRF con el cuerpo', async () => {
    const result = await call(csrfJsonApp(), '/api/profile', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: 'XSRF-TOKEN=csrf-token-de-prueba; minimarket_session=jwt-de-prueba',
        'x-csrf-token': 'csrf-token-de-prueba'
      },
      body: JSON.stringify({ firstName: 'Ana' })
    });

    assert.equal(result.status, 200);
    assert.equal(result.json.ok, true);
    assert.deepEqual(result.json.body, { firstName: 'Ana' });
    assert.equal(result.json.csrfCookie, 'csrf-token-de-prueba');
    assert.equal(result.json.csrfHeader, 'csrf-token-de-prueba');
  });

  it('PATCH sin cabecera CSRF se rechaza con FORBIDDEN', async () => {
    const result = await call(csrfJsonApp(), '/api/profile', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: 'XSRF-TOKEN=csrf-token-de-prueba; minimarket_session=jwt-de-prueba'
      },
      body: JSON.stringify({ firstName: 'Ana' })
    });

    assert.equal(result.status, 403);
    assert.equal(result.json.error.code, 'FORBIDDEN');
    assert.equal(result.json.ok, undefined);
  });
});
