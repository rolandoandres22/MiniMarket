import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('un error inesperado responde 500 sin trazas ni mensaje interno', async () => {
  const response = await request(buildApp()).get('/api/__test__/error');

  assert.equal(response.status, 500);
  assert.deepEqual(response.body, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Error interno del servidor',
      details: []
    }
  });

  const serialized = JSON.stringify(response.body);
  assert.ok(!serialized.includes('Fallo interno de prueba'));
  assert.ok(!serialized.includes('stack'));
  assert.ok(!serialized.includes('at '));
});

test('un JSON malformado responde 400 con details', async () => {
  const response = await request(buildApp())
    .post('/api/health')
    .set('Content-Type', 'application/json')
    .send('{"incompleto":');

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(response.body.error.details));
  assert.equal(response.body.error.details.length, 1);
  assert.equal(response.body.error.details[0].field, 'body');
});

test('un error 4xx controlado conserva su estado y código', async () => {
  const response = await request(buildApp()).get('/api/__test__/conflict');

  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'CONFLICT');
  assert.equal(response.body.error.message, 'Conflicto de prueba');
  assert.deepEqual(response.body.error.details, []);
});
