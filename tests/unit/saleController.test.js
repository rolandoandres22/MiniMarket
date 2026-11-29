import test from 'node:test';
import assert from 'node:assert/strict';

import { createSaleController } from '../../src/controllers/sale.controller.js';

const SELLER = '507f1f77bcf86cd799439088';

function response() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

function buildController(listingCalls, mineCalls = []) {
  return createSaleController({
    salePreviewService: {},
    saleConfirmationService: {},
    saleCancellationService: {},
    saleListingService: {
      async list(options) {
        listingCalls.push(options);
        return { items: [], page: options.page, limit: options.limit, total: 0, totalPages: 0 };
      }
    },
    sellerDashboardService: {
      async mine(options) {
        mineCalls.push(options);
        return { summary: { salesCount: 0, revenueCents: 0 }, items: [] };
      }
    }
  });
}

test('ADR-038: el controlador toma la identidad del listado de la sesión', async () => {
  const calls = [];
  const controller = buildController(calls);
  const req = {
    query: { page: '2', limit: '5', sellerId: '507f1f77bcf86cd799439089' },
    user: { id: SELLER, role: 'seller' }
  };
  const res = response();

  await assert.rejects(() => controller.list(req, res), (error) => error.code === 'VALIDATION_ERROR');
  assert.equal(calls.length, 0, 'un parámetro ajeno se rechaza antes de consultar');

  req.query = { page: '2', limit: '5' };
  await controller.list(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [{
    page: 2,
    limit: 5,
    viewer: { id: SELLER, role: 'seller' }
  }]);
  assert.equal(JSON.stringify(calls).includes('507f1f77bcf86cd799439089'), false);
});

test('ADR-038: el admin conserva el alcance general al listar', async () => {
  const calls = [];
  const controller = buildController(calls);
  const res = response();

  await controller.list({ query: { page: '1', limit: '20' }, user: { id: 'admin-1', role: 'admin' } }, res);

  assert.deepEqual(calls[0].viewer, { id: 'admin-1', role: 'admin' });
  assert.equal(res.body.total, 0);
});

test('ADR-038: mine valida la query antes de consultar y usa solo la sesión', async () => {
  const mineCalls = [];
  const controller = buildController([], mineCalls);
  const req = {
    query: { sellerId: '507f1f77bcf86cd799439089' },
    user: { id: SELLER, role: 'seller' }
  };
  const res = response();

  await assert.rejects(() => controller.mine(req, res), (error) => error.code === 'VALIDATION_ERROR');
  assert.deepEqual(mineCalls, [], 'una query manipulada no llega al servicio');

  req.query = {};
  await controller.mine(req, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(mineCalls, [{ userId: SELLER }]);
  assert.equal(JSON.stringify(mineCalls).includes('page'), false);
  assert.deepEqual(res.body, { summary: { salesCount: 0, revenueCents: 0 }, items: [] });
});
