import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';

import { createSaleRouter } from '../../src/routes/sale.routes.js';
import { authorize } from '../../src/middlewares/authorize.js';
import { notFound } from '../../src/middlewares/notFound.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';
import { unauthorized } from '../../src/utils/httpError.js';

const SALE_ID = '507f1f77bcf86cd799439099';
const USER = '507f1f77bcf86cd799439088';
const EMPTY_LIST = { items: [], page: 1, limit: 20, total: 0, totalPages: 0 };

function buildRouterApp({ role = 'seller', authenticated = true } = {}) {
  const app = express();
  const seen = [];

  const saleController = {
    list(req, res) {
      seen.push({ event: 'list', query: { ...req.query }, role: req.user?.role, user: req.user?.id });
      res.status(200).json(EMPTY_LIST);
    },
    preview(req, res) { seen.push('preview'); res.status(200).json({ route: 'preview' }); },
    confirm(req, res) { seen.push('confirm'); res.status(201).json({ route: 'confirm' }); },
    getById(req, res) { seen.push('detail'); res.status(200).json({ route: 'detail', id: req.params.id }); },
    cancel(req, res) { seen.push('cancel'); res.status(200).json({ route: 'cancel' }); }
  };
  const ticketController = {
    getTicket(req, res) {
      seen.push('ticket');
      res.status(200).json({ route: 'ticket', id: req.params.id });
    }
  };
  const authenticate = (req, res, next) => {
    if (!authenticated) {
      next(unauthorized());
      return;
    }
    req.user = { id: USER, role };
    req.auth = { jti: 'jti-de-prueba' };
    next();
  };
  const csrf = (req, res, next) => {
    seen.push('csrf');
    res.setHeader('X-CSRF-Seen', '1');
    next();
  };

  app.use(express.json());
  app.use('/api/sales', createSaleRouter({
    saleController,
    ticketController,
    authenticate,
    authorize,
    csrf
  }));
  app.use(notFound);
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  return { app, seen };
}

test('D32-08: GET /api/sales exige sesión y admite admin y seller', async () => {
  const anonymous = buildRouterApp({ authenticated: false });
  const unauthenticated = await request(anonymous.app).get('/api/sales');
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHORIZED');
  assert.deepEqual(anonymous.seen, []);

  const denied = buildRouterApp({ role: 'viewer' });
  const forbidden = await request(denied.app).get('/api/sales');
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, 'FORBIDDEN');
  assert.deepEqual(denied.seen, []);

  for (const role of ['admin', 'seller']) {
    const allowed = buildRouterApp({ role });
    const response = await request(allowed.app).get('/api/sales?page=2&limit=5');
    assert.equal(response.status, 200, `${role} debe poder listar ventas`);
    assert.deepEqual(response.body, EMPTY_LIST);
    assert.deepEqual(allowed.seen, [{
      event: 'list',
      query: { page: '2', limit: '5' },
      role,
      user: USER
    }]);
  }
});

test('D32-08: el listado es lectura sin CSRF y no desplaza detalle, ticket ni mutaciones', async () => {
  const { app, seen } = buildRouterApp();

  const list = await request(app).get('/api/sales');
  assert.equal(list.headers['x-csrf-seen'], undefined);

  const detail = await request(app).get(`/api/sales/${SALE_ID}`);
  const ticket = await request(app).get(`/api/sales/${SALE_ID}/ticket`);
  const preview = await request(app).post('/api/sales/preview').send({});
  const confirm = await request(app).post('/api/sales').send({});
  const cancel = await request(app).patch(`/api/sales/${SALE_ID}/cancel`).send({});

  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body, { route: 'detail', id: SALE_ID });
  assert.equal(ticket.status, 200);
  assert.deepEqual(ticket.body, { route: 'ticket', id: SALE_ID });
  assert.equal(preview.headers['x-csrf-seen'], '1');
  assert.equal(confirm.headers['x-csrf-seen'], '1');
  assert.equal(cancel.headers['x-csrf-seen'], '1');
  assert.equal(list.headers['x-csrf-seen'], undefined);
  assert.equal(detail.headers['x-csrf-seen'], undefined);
  assert.equal(ticket.headers['x-csrf-seen'], undefined);

  assert.deepEqual(
    seen.map((entry) => (typeof entry === 'string' ? entry : entry.event)),
    ['list', 'detail', 'ticket', 'csrf', 'preview', 'csrf', 'confirm', 'csrf', 'cancel']
  );
});
