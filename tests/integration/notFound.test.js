import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('una ruta desconocida responde 404 con el sobre de error', async () => {
  const response = await request(buildApp()).get('/ruta-inexistente');

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'NOT_FOUND');
  assert.equal(typeof response.body.error.message, 'string');
  assert.deepEqual(response.body.error.details, []);
  assert.equal(response.body.error.stack, undefined);
});

test('una ruta desconocida bajo /api usa el mismo sobre', async () => {
  const response = await request(buildApp()).get('/api/inexistente');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, {
    error: {
      code: 'NOT_FOUND',
      message: 'Recurso no encontrado',
      details: []
    }
  });
});

test('el 404 no revela la ruta solicitada en un mensaje interno', async () => {
  const response = await request(buildApp()).get('/api/lo-que-sea');

  assert.ok(!JSON.stringify(response.body).includes('/api/lo-que-sea'));
});
