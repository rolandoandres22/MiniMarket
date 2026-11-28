import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';
import { loadEnv, MIN_JWT_SECRET_LENGTH } from '../../src/config/env.js';
import { createLoginLimiter } from '../../src/middlewares/loginLimiter.js';

const CLIENT_A = '203.0.113.10';
const CLIENT_B = '203.0.113.11';
const CLIENT_C = '203.0.113.12';

function loginApp({ trustProxy, max }) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(createLoginLimiter({ max, windowMs: 60000 }));
  app.post('/login', (_req, res) => {
    res.status(401).json({ error: 'credenciales inválidas' });
  });
  return app;
}

test('sin proxy, X-Forwarded-For falsificado no crea identidades distintas', async () => {
  const app = buildApp({ trustProxy: false, rateLimitMax: 2, rateLimitWindowMs: 60000 });

  const first = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_A);
  const second = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_B);
  const third = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_C);

  assert.deepEqual([first.status, second.status, third.status], [200, 200, 429]);
  assert.equal(third.body.error.code, 'RATE_LIMITED');
});

test('sin proxy, el limitador de login ignora X-Forwarded-For', async () => {
  const app = loginApp({ trustProxy: false, max: 2 });

  const first = await request(app).post('/login').set('X-Forwarded-For', CLIENT_A);
  const second = await request(app).post('/login').set('X-Forwarded-For', CLIENT_B);
  const third = await request(app).post('/login').set('X-Forwarded-For', CLIENT_C);

  assert.deepEqual([first.status, second.status, third.status], [401, 401, 429]);
  assert.equal(third.body.error.code, 'RATE_LIMITED');
});

test('con proxy confiable simulado, clientes distintos tienen contadores distintos', async () => {
  const app = buildApp({
    trustProxy: ['127.0.0.1/32'],
    rateLimitMax: 1,
    rateLimitWindowMs: 60000
  });

  const first = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_A);
  const replay = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_A);
  const other = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_B);

  assert.deepEqual([first.status, replay.status, other.status], [200, 429, 200]);
});

test('con proxy confiable simulado, el limitador de login distingue clientes', async () => {
  const app = loginApp({ trustProxy: ['127.0.0.1/32'], max: 1 });

  const first = await request(app).post('/login').set('X-Forwarded-For', CLIENT_A);
  const replay = await request(app).post('/login').set('X-Forwarded-For', CLIENT_A);
  const other = await request(app).post('/login').set('X-Forwarded-For', CLIENT_B);

  assert.deepEqual([first.status, replay.status, other.status], [401, 429, 401]);
});

test('la configuración de entorno se aplica al proxy de Express sin admitir true', () => {
  const config = loadEnv({
    MONGODB_URI: 'mongodb://localhost:27017/minimarket',
    JWT_SECRET: 'a'.repeat(MIN_JWT_SECRET_LENGTH),
    TRUST_PROXY: '127.0.0.1/32'
  });
  const app = buildApp({ trustProxy: config.trustProxy });

  assert.deepEqual(app.get('trust proxy'), ['127.0.0.1/32']);
  assert.notEqual(app.get('trust proxy'), true);
});

test('la configuración de entorno se propaga a los rate limits', async () => {
  const config = loadEnv({
    MONGODB_URI: 'mongodb://localhost:27017/minimarket',
    JWT_SECRET: 'a'.repeat(MIN_JWT_SECRET_LENGTH),
    TRUST_PROXY: '127.0.0.1/32'
  });
  const app = buildApp({
    trustProxy: config.trustProxy,
    rateLimitMax: 1,
    rateLimitWindowMs: 60000
  });

  const first = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_A);
  const replay = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_A);
  const other = await request(app).get('/api/health').set('X-Forwarded-For', CLIENT_B);

  assert.deepEqual([first.status, replay.status, other.status], [200, 429, 200]);
});

test('la fábrica rechaza trust proxy permisivo o inválido', () => {
  for (const value of [true, 1, 'true', 'loopback', []]) {
    assert.throws(() => buildApp({ trustProxy: value }), /trust proxy debe ser false/);
  }
});
