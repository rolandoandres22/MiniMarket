import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';

import { createInventoryController } from '../../src/controllers/inventory.controller.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';

const PRODUCT_ID = '507f1f77bcf86cd799439011';

function makeResponse() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function makeService() {
  const calls = [];
  return {
    calls,
    registerEntry: async (input) => { calls.push(['registerEntry', input]); return { status: 201, body: { ok: 'entry' } }; },
    registerAdjustment: async (input) => { calls.push(['registerAdjustment', input]); return { status: 201, body: { ok: 'adjustment' } }; },
    getStock: async (input) => { calls.push(['getStock', input]); return { productId: PRODUCT_ID, stock: -5 }; },
    listMovements: async (input) => { calls.push(['listMovements', input]); return { items: [], page: 1, limit: 20, total: 0, totalPages: 0 }; }
  };
}

function fakeRequest({ headers = {}, body = {}, query = {} } = {}) {
  return {
    body,
    query,
    user: { id: '507f1f77bcf86cd799439012' },
    get(name) { return headers[name]; }
  };
}

test('controlador de inventario: delega las cuatro operaciones y responde el resultado del servicio', async () => {
  const service = makeService();
  const controller = createInventoryController({ inventoryService: service });

  const entryRes = makeResponse();
  await controller.registerEntry(
    fakeRequest({
      headers: { 'Idempotency-Key': 'key-1' },
      body: { productId: PRODUCT_ID, quantity: 3 }
    }),
    entryRes
  );
  assert.equal(entryRes.statusCode, 201);
  assert.deepEqual(entryRes.body, { ok: 'entry' });
  assert.deepEqual(service.calls[0], ['registerEntry', {
    productId: PRODUCT_ID,
    quantity: 3,
    userId: '507f1f77bcf86cd799439012',
    idempotencyKey: 'key-1'
  }]);

  const adjustmentRes = makeResponse();
  await controller.registerAdjustment(
    fakeRequest({
      headers: { 'Idempotency-Key': 'key-2' },
      body: { productId: PRODUCT_ID, quantityChange: -2, reason: '  Rotura  ' }
    }),
    adjustmentRes
  );
  assert.equal(adjustmentRes.statusCode, 201);
  assert.deepEqual(adjustmentRes.body, { ok: 'adjustment' });
  assert.equal(service.calls[1][1].reason, 'Rotura');

  const stockRes = makeResponse();
  await controller.getStock(fakeRequest({ query: { productId: PRODUCT_ID } }), stockRes);
  assert.equal(stockRes.statusCode, 200);
  assert.deepEqual(stockRes.body, { productId: PRODUCT_ID, stock: -5 });

  const movementsRes = makeResponse();
  await controller.listMovements(
    fakeRequest({ query: { productId: PRODUCT_ID, page: 2, limit: 10 } }),
    movementsRes
  );
  assert.equal(movementsRes.statusCode, 200);
  assert.deepEqual(service.calls[3], ['listMovements', { productId: PRODUCT_ID, page: 2, limit: 10 }]);
});

test('controlador de inventario: errores de validación y fallos internos usan el sobre ADR-008', async () => {
  const controller = createInventoryController({ inventoryService: makeService() });
  const app = express();
  app.use(express.json());
  app.post('/entries', (req, res, next) => {
    req.user = { id: '507f1f77bcf86cd799439012' };
    controller.registerEntry(req, res).catch(next);
  });
  app.get('/stock', (req, res, next) => {
    controller.getStock(req, res).catch(next);
  });
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  const invalid = await request(app)
    .post('/entries')
    .set('Idempotency-Key', 'key-1')
    .send({ productId: 'no-valido', quantity: 0 });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(invalid.body.error.details));

  const failing = createErrorHandler(createLogger({ level: 'silent' }));
  const failingController = createInventoryController({
    inventoryService: { getStock: async () => { throw new Error('boom-interno'); } }
  });
  const failingApp = express();
  failingApp.get('/stock', (req, res, next) => {
    failingController.getStock(req, res).catch(next);
  });
  failingApp.use(failing);
  const internal = await request(failingApp).get('/stock').query({ productId: PRODUCT_ID });
  assert.equal(internal.status, 500);
  assert.equal(internal.body.error.code, 'INTERNAL_ERROR');
  assert.ok(Array.isArray(internal.body.error.details));
  assert.equal(JSON.stringify(internal.body).includes('boom-interno'), false);
});

test('controlador de inventario: solo expone las cuatro operaciones aprobadas', () => {
  const controller = createInventoryController({ inventoryService: makeService() });
  assert.deepEqual(Object.keys(controller).sort(), ['getStock', 'listMovements', 'registerAdjustment', 'registerEntry']);
  for (const name of Object.keys(controller)) {
    assert.equal(/delete|remove|edit|update|overwrite/i.test(name), false, name);
  }
});
