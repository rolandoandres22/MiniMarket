import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('GET /api/health responde 200 con el contrato de liveness', async () => {
  const response = await request(buildApp()).get('/api/health');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /application\/json/);
  assert.equal(response.body.status, 'ok');
  assert.equal(typeof response.body.uptime, 'number');
  assert.equal(typeof response.body.timestamp, 'string');
  assert.ok(!Number.isNaN(Date.parse(response.body.timestamp)));
  assert.equal(response.body.dbState, 'disconnected');
});

test('GET /api/health no requiere autenticación ni expone configuración', async () => {
  const response = await request(buildApp()).get('/api/health');

  assert.equal(response.status, 200);
  assert.equal(response.headers['set-cookie'], undefined);

  const serialized = JSON.stringify(response.body);
  assert.ok(!serialized.includes('MONGODB_URI'));
  assert.ok(!serialized.includes('JWT_SECRET'));
  assert.ok(!serialized.includes('mongodb'));
});

test('GET /api/health responde con X-Request-Id', async () => {
  const response = await request(buildApp()).get('/api/health');

  assert.ok(response.headers['x-request-id']);
});
