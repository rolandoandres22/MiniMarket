import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { createProductRouter } from '../../src/routes/product.routes.js';
import { authorize } from '../../src/middlewares/authorize.js';
import { notFound } from '../../src/middlewares/notFound.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';

function buildRouterApp({ role = 'seller', csrfAllows = true } = {}) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  const seen = [];
  const productController = {
    create(req, res) { seen.push('create'); res.status(201).json({ route: 'create' }); },
    list(req, res) { seen.push('list'); res.status(200).json({ route: 'list' }); },
    search(req, res) { seen.push('search'); res.status(200).json({ route: 'search' }); },
    searchByBarcode(req, res) { seen.push('barcodeSearch'); res.status(200).json({ route: 'barcodeSearch' }); },
    getByBarcode(req, res) { seen.push('barcode'); res.status(200).json({ route: 'barcode' }); },
    getById(req, res) { seen.push('detail'); res.status(200).json({ route: 'detail' }); },
    update(req, res) { seen.push('update'); res.status(200).json({ route: 'update' }); },
    setStatus(req, res) { seen.push('status'); res.status(200).json({ route: 'status' }); }
  };

  const authenticate = (req, res, next) => {
    req.user = { role };
    req.auth = { jti: 'jti-de-prueba' };
    next();
  };
  const csrf = (req, res, next) => {
    seen.push('csrf');
    if (!csrfAllows) {
      next(new Error('CSRF'));
      return;
    }
    res.setHeader('X-CSRF-Seen', '1');
    next();
  };

  app.use('/api/products', createProductRouter({
    productController,
    authenticate,
    authorize,
    csrf
  }));
  app.use(notFound);
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  return { app, seen };
}

test('search, search/barcode y barcode tienen precedencia sobre /:id', async () => {
  const { app, seen } = buildRouterApp();

  const search = await request(app).get('/api/products/search?q=abc');
  assert.equal(search.status, 200);
  assert.equal(search.body.route, 'search');

  const partial = await request(app).get('/api/products/search/barcode?barcode=ab-1');
  assert.equal(partial.status, 200);
  assert.equal(partial.body.route, 'barcodeSearch');

  const barcode = await request(app).get('/api/products/barcode/ABC-123');
  assert.equal(barcode.status, 200);
  assert.equal(barcode.body.route, 'barcode');

  const detail = await request(app).get('/api/products/507f1f77bcf86cd799439011');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.route, 'detail');

  assert.deepEqual(seen, ['search', 'barcodeSearch', 'barcode', 'detail']);
});

test('CSRF se aplica a POST y PATCH, no a GET; DELETE no existe', async () => {
  const { app } = buildRouterApp();

  const post = await request(app).post('/api/products').send({});
  assert.equal(post.status, 201);
  assert.equal(post.headers['x-csrf-seen'], '1');

  const patch = await request(app).patch('/api/products/507f1f77bcf86cd799439011').send({});
  assert.equal(patch.status, 200);
  assert.equal(patch.headers['x-csrf-seen'], '1');

  const status = await request(app).patch('/api/products/507f1f77bcf86cd799439011/status').send({});
  assert.equal(status.status, 200);
  assert.equal(status.headers['x-csrf-seen'], '1');

  const get = await request(app).get('/api/products');
  assert.equal(get.status, 200);
  assert.equal(get.headers['x-csrf-seen'], undefined);

  const del = await request(app).delete('/api/products/507f1f77bcf86cd799439011');
  assert.equal(del.status, 404);
  assert.deepEqual(del.body, {
    error: { code: 'NOT_FOUND', message: 'Recurso no encontrado', details: [] }
  });
});

test('un rol fuera de admin/seller recibe 403 con sobre de ADR-008', async () => {
  const { app } = buildRouterApp({ role: 'viewer' });

  for (const path of [
    '/api/products',
    '/api/products/search?q=a',
    '/api/products/search/barcode?barcode=AB',
    '/api/products/barcode/ABC'
  ]) {
    const response = await request(app).get(path);
    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, 'FORBIDDEN');
    assert.deepEqual(response.body.error.details, []);
  }

  const mutation = await request(app).post('/api/products').send({});
  assert.equal(mutation.status, 403);
  assert.equal(mutation.body.error.code, 'FORBIDDEN');
});
