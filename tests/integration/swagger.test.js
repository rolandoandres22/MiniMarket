import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('GET /api/docs.json publica OpenAPI 3.0.3 con salud y ErrorResponse', async () => {
  const response = await request(buildApp()).get('/api/docs.json');

  assert.equal(response.status, 200);
  assert.equal(response.body.openapi, '3.0.3');
  assert.ok(response.body.paths['/api/health']);
  assert.equal(response.body.paths['/api/health'].get.responses[200].description, 'Servicio operativo');
  assert.ok(response.body.components.schemas.ErrorResponse);
});

test('GET /api/docs sirve la interfaz de Swagger UI', async () => {
  const response = await request(buildApp()).get('/api/docs/');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
});
