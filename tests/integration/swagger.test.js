import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

const errorExamples = {
  BadRequest: { code: 'VALIDATION_ERROR', message: 'Datos de entrada inválidos' },
  Unauthorized: { code: 'UNAUTHORIZED', message: 'No autenticado' },
  Forbidden: { code: 'FORBIDDEN', message: 'No tiene permisos para realizar esta operación' },
  NotFound: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
  Conflict: { code: 'CONFLICT', message: 'Conflicto con el estado actual del recurso' },
  RateLimited: { code: 'RATE_LIMITED', message: 'Demasiadas solicitudes' },
  InternalError: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' }
};

test('GET /api/docs.json publica OpenAPI 3.0.3 con salud y ErrorResponse', async () => {
  const response = await request(buildApp()).get('/api/docs.json');

  assert.equal(response.status, 200);
  assert.equal(response.body.openapi, '3.0.3');
  assert.ok(response.body.paths['/api/health']);
  assert.equal(response.body.paths['/api/health'].get.responses[200].description, 'Servicio operativo');
  assert.ok(response.body.components.schemas.ErrorResponse);
});

test('GET /api/docs.json documenta ejemplos de error coherentes con cada código', async () => {
  const response = await request(buildApp()).get('/api/docs.json');

  assert.equal(response.status, 200);
  const { responses } = response.body.components;

  for (const [name, expected] of Object.entries(errorExamples)) {
    const example = responses[name]?.content?.['application/json']?.example?.error;
    assert.deepEqual(example, { ...expected, details: [] }, `${name} tiene un ejemplo coherente`);
  }
});

test('GET /api/docs.json documenta Retry-After solo en la respuesta 429', async () => {
  const response = await request(buildApp()).get('/api/docs.json');

  assert.equal(response.status, 200);
  const { responses } = response.body.components;

  assert.equal(responses.Unauthorized.headers?.['Retry-After'], undefined);
  assert.equal(
    responses.RateLimited.headers?.['Retry-After']?.$ref,
    '#/components/headers/RetryAfter'
  );
});

test('GET /api/docs sirve la interfaz de Swagger UI', async () => {
  const response = await request(buildApp()).get('/api/docs/');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
});
