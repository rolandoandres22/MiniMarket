import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

test('aplica cabeceras de seguridad de Helmet', async () => {
  const response = await request(buildApp()).get('/api/health');

  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.ok(response.headers['x-frame-options']);
  assert.ok(response.headers['content-security-policy']);
});

test('permite un origen configurado con credenciales', async () => {
  const response = await request(buildApp())
    .get('/api/health')
    .set('Origin', 'http://localhost:5173');

  assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.equal(response.headers['access-control-allow-credentials'], 'true');
});

test('no habilita un origen no configurado ni responde con comodín', async () => {
  const response = await request(buildApp())
    .get('/api/health')
    .set('Origin', 'https://malicioso.example.com');

  assert.equal(response.headers['access-control-allow-origin'], undefined);
  assert.notEqual(response.headers['access-control-allow-origin'], '*');
});

test('responde el preflight de un origen permitido sin autenticación', async () => {
  const response = await request(buildApp())
    .options('/api/health')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'GET');

  assert.equal(response.status, 204);
  assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.match(response.headers['access-control-allow-methods'], /GET/);
});

test('relaja la CSP solo en la documentación', async () => {
  const app = buildApp();

  const docsResponse = await request(app).get('/api/docs/');
  const healthResponse = await request(app).get('/api/health');

  assert.equal(docsResponse.status, 200);
  assert.equal(docsResponse.headers['content-security-policy'], undefined);
  assert.ok(healthResponse.headers['content-security-policy']);
});
