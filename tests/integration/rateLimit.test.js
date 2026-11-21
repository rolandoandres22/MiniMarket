import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('responde 429 con el sobre de error al superar el límite', async () => {
  const app = buildApp({ rateLimitMax: 2, rateLimitWindowMs: 60000 });

  const first = await request(app).get('/api/health');
  const second = await request(app).get('/api/health');
  const third = await request(app).get('/api/health');

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 429);
  assert.equal(third.body.error.code, 'RATE_LIMITED');
  assert.ok(third.headers['retry-after']);
});
