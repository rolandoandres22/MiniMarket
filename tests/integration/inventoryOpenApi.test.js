import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

const response = await request(buildApp()).get('/api/docs.json');
assert.equal(response.status, 200);
const spec = response.body;
const schemas = spec.components.schemas;

const GET_SECURITY = [{ sessionCookie: [] }];
const POST_SECURITY = [{ sessionCookie: [], csrfToken: [] }];

function op(method, path) {
  const o = spec.paths[path]?.[method];
  assert.ok(o, `Falta ${method.toUpperCase()} ${path}`);
  return o;
}

function paramNames(method, path) {
  return (op(method, path).parameters ?? []).map((p) => p.name);
}

function codes(method, path) {
  return Object.keys(op(method, path).responses).map(Number).sort((a, b) => a - b);
}

function allProps(node, found = new Set()) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) { for (const i of node) allProps(i, found); return found; }
  for (const [k, v] of Object.entries(node)) {
    if (k === 'properties' && v && typeof v === 'object') for (const n of Object.keys(v)) found.add(n);
    if (['properties', 'items', 'allOf', 'oneOf', 'anyOf', 'not', 'additionalProperties'].includes(k)) allProps(v, found);
  }
  return found;
}

test('OpenAPI inventario: publica los 4 endpoints con seguridad y códigos esperados', () => {
  assert.ok(spec.tags.some((t) => t.name === 'Inventario'));
  const expected = [
    ['post', '/api/inventory/entries', POST_SECURITY, [201, 400, 401, 403, 404, 409, 500]],
    ['post', '/api/inventory/adjustments', POST_SECURITY, [201, 400, 401, 403, 404, 409, 500]],
    ['get', '/api/inventory/stock', GET_SECURITY, [200, 400, 401, 404, 500]],
    ['get', '/api/inventory/movements', GET_SECURITY, [200, 400, 401, 404, 500]]
  ];
  for (const [method, path, sec, expectedCodes] of expected) {
    const o = op(method, path);
    assert.deepEqual(o.tags, ['Inventario']);
    assert.deepEqual(o.security, sec);
    assert.deepEqual(codes(method, path), expectedCodes);
  }
});

test('OpenAPI inventario: no publica edición ni borrado de movimientos', () => {
  const inventoryPaths = Object.keys(spec.paths)
    .filter((path) => path.startsWith('/api/inventory'))
    .sort();
  assert.deepEqual(inventoryPaths, [
    '/api/inventory/adjustments',
    '/api/inventory/entries',
    '/api/inventory/movements',
    '/api/inventory/stock'
  ]);
  for (const path of inventoryPaths) {
    const methods = Object.keys(spec.paths[path])
      .filter((method) => ['get', 'post', 'patch', 'put', 'delete'].includes(method))
      .sort();
    assert.deepEqual(methods, path.endsWith('movements') || path.endsWith('stock') ? ['get'] : ['post']);
  }
  assert.equal(inventoryPaths.some((path) => path.includes('{')), false, 'no debe existir ruta por id de movimiento');
});

test('OpenAPI inventario: parámetros, Idempotency-Key y cuerpos', () => {
  assert.deepEqual(paramNames('post', '/api/inventory/entries'), ['Idempotency-Key']);
  assert.deepEqual(paramNames('post', '/api/inventory/adjustments'), ['Idempotency-Key']);
  assert.deepEqual(paramNames('get', '/api/inventory/stock'), ['productId']);
  assert.deepEqual(paramNames('get', '/api/inventory/movements'), ['productId', 'page', 'limit']);

  const keyParam = (op('post', '/api/inventory/entries').parameters ?? []).find((p) => p.name === 'Idempotency-Key');
  assert.equal(keyParam.in, 'header');
  assert.equal(keyParam.required, true);
  assert.equal(keyParam.schema.maxLength, 255);

  assert.equal(op('post', '/api/inventory/entries').requestBody.content['application/json'].schema.$ref, '#/components/schemas/InventoryEntryRequest');
  assert.equal(op('post', '/api/inventory/adjustments').requestBody.content['application/json'].schema.$ref, '#/components/schemas/InventoryAdjustmentRequest');

  for (const path of ['/api/inventory/entries', '/api/inventory/adjustments']) {
    const description = op('post', path).description;
    assert.match(description, /replay|Replay/i);
    assert.match(description, /misma clave/i);
    assert.match(description, /commit[^.]{0,30}ambiguo/i);
    assert.equal(description.includes('requestFingerprint'), false);
  }
});

test('OpenAPI inventario: esquemas y respuestas coherentes', () => {
  for (const name of ['StockMovement', 'InventoryEntryRequest', 'InventoryAdjustmentRequest', 'InventoryMutationResponse', 'InventoryStockResponse', 'InventoryMovementsResponse']) {
    assert.ok(schemas[name], `Falta schema ${name}`);
  }
  assert.equal(schemas.StockMovement.properties.previousStock.description.includes('negativo'), true);
  assert.equal(schemas.StockMovement.properties.newStock.description.includes('negativo'), true);
  assert.equal(schemas.InventoryStockResponse.properties.stock.description.includes('negativo'), true);
  assert.deepEqual(schemas.InventoryMovementsResponse.required, ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.equal(op('get', '/api/inventory/stock').responses[200].content['application/json'].schema.$ref, '#/components/schemas/InventoryStockResponse');
  assert.equal(op('get', '/api/inventory/movements').responses[200].content['application/json'].schema.$ref, '#/components/schemas/InventoryMovementsResponse');
  assert.equal(op('post', '/api/inventory/entries').responses[201].content['application/json'].schema.$ref, '#/components/schemas/InventoryMutationResponse');
});

test('OpenAPI inventario: no expone stockRevision ni campos internos de idempotencia', () => {
  const names = allProps({ schemas: { StockMovement: schemas.StockMovement, InventoryEntryRequest: schemas.InventoryEntryRequest, InventoryAdjustmentRequest: schemas.InventoryAdjustmentRequest, InventoryMutationResponse: schemas.InventoryMutationResponse, InventoryStockResponse: schemas.InventoryStockResponse, InventoryMovementsResponse: schemas.InventoryMovementsResponse } });
  for (const hidden of ['stockRevision', 'requestFingerprint', 'fingerprintVersion', 'scope', 'key', 'resultStatus', 'resultBody']) {
    assert.equal(names.has(hidden), false, `Expone ${hidden}`);
  }
  assert.equal(JSON.stringify(spec.paths['/api/inventory/entries']).includes('stockRevision'), false);
  assert.equal(JSON.stringify(spec.paths['/api/inventory/movements']).includes('requestFingerprint'), false);
});
