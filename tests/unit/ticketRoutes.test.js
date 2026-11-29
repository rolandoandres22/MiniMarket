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

const TICKET_ID = '507f1f77bcf86cd799439099';

function buildRouterApp({ role = 'seller', authenticated = true } = {}) {
  const app = express();
  const seen = [];

  const saleController = {
    list(req, res) { seen.push('list'); res.status(200).json({ items: [] }); },
    // ADR-038: el router nueva exige el handler estático /mine antes de /:id.
    mine(req, res) { seen.push('mine'); res.status(200).json({ route: 'mine' }); },
    preview(req, res) { seen.push('preview'); res.status(200).json({ route: 'preview' }); },
    confirm(req, res) { seen.push('confirm'); res.status(201).json({ route: 'confirm' }); },
    getById(req, res) { seen.push('detail'); res.status(200).json({ route: 'detail' }); },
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
    req.user = { id: 'user-1', role };
    req.auth = { jti: 'jti-de-prueba' };
    next();
  };
  const csrf = (req, res, next) => {
    seen.push('csrf');
    res.setHeader('X-CSRF-Seen', '1');
    next();
  };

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

test('GET /:id/ticket tiene precedencia sobre /:id y no pasa por CSRF', async () => {
  const { app, seen } = buildRouterApp();

  const response = await request(app).get(`/api/sales/${TICKET_ID}/ticket`);

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { route: 'ticket', id: TICKET_ID });
  assert.equal(response.headers['x-csrf-seen'], undefined);
  assert.deepEqual(seen, ['ticket']);
});

test('la consulta de detalle y las mutaciones conservan su comportamiento', async () => {
  const { app, seen } = buildRouterApp();

  const detail = await request(app).get(`/api/sales/${TICKET_ID}`);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body, { route: 'detail' });
  assert.equal(detail.headers['x-csrf-seen'], undefined);

  const preview = await request(app).post('/api/sales/preview').send({});
  assert.equal(preview.status, 200);
  assert.equal(preview.headers['x-csrf-seen'], '1');

  const confirm = await request(app).post('/api/sales').send({});
  assert.equal(confirm.status, 201);
  assert.equal(confirm.headers['x-csrf-seen'], '1');

  const cancel = await request(app).patch(`/api/sales/${TICKET_ID}/cancel`).send({});
  assert.equal(cancel.status, 200);
  assert.equal(cancel.headers['x-csrf-seen'], '1');

  assert.deepEqual(seen, ['detail', 'csrf', 'preview', 'csrf', 'confirm', 'csrf', 'cancel']);
});

test('el ticket exige sesión válida y rol admin o seller', async () => {
  const anonymous = buildRouterApp({ authenticated: false });
  const unauthenticated = await request(anonymous.app).get(`/api/sales/${TICKET_ID}/ticket`);
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHORIZED');
  assert.deepEqual(anonymous.seen, []);

  for (const role of ['admin', 'seller']) {
    const allowed = buildRouterApp({ role });
    const response = await request(allowed.app).get(`/api/sales/${TICKET_ID}/ticket`);
    assert.equal(response.status, 200, `${role} debe poder consultar el ticket`);
    assert.deepEqual(allowed.seen, ['ticket']);
  }

  const denied = buildRouterApp({ role: 'viewer' });
  const forbidden = await request(denied.app).get(`/api/sales/${TICKET_ID}/ticket`);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error.code, 'FORBIDDEN');
  assert.deepEqual(forbidden.body.error.details, []);
  assert.deepEqual(denied.seen, []);
});
