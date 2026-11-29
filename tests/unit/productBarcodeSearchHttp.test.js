import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { createProductRouter } from '../../src/routes/product.routes.js';
import { createProductController } from '../../src/controllers/product.controller.js';
import { authorize } from '../../src/middlewares/authorize.js';
import { notFound } from '../../src/middlewares/notFound.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';
import { unauthorized } from '../../src/utils/httpError.js';

const PUBLIC_PRODUCT = {
  id: '507f1f77bcf86cd799439011',
  name: 'Leche entera',
  barcode: 'AB-100',
  isActive: false,
  stock: 7,
  version: 1
};

function buildApp({ role = 'seller', authenticated = true } = {}) {
  const seen = { csrf: [], calls: [] };
  const productService = {
    async searchByBarcode(options) {
      seen.calls.push(options);
      return { items: [PUBLIC_PRODUCT], page: 2, limit: 100, total: 250, totalPages: 3 };
    }
  };
  const authenticate = (req, res, next) => {
    if (!authenticated || !req.cookies?.minimarket_session) {
      next(unauthorized());
      return;
    }
    req.user = { role };
    next();
  };
  const csrf = (req, res, next) => {
    seen.csrf.push(req.path);
    next();
  };

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/products', createProductRouter({
    productController: createProductController({ productService }),
    authenticate,
    authorize,
    csrf
  }));
  app.use(notFound);
  app.use(createErrorHandler(createLogger({ level: 'silent' })));
  return { app, seen };
}

test('seller sin CSRF consulta el prefijo normalizado con paginación completa', async () => {
  const { app, seen } = buildApp();

  const response = await request(app)
    .get('/api/products/search/barcode?barcode=%20ab-1%20&page=2&limit=100')
    .set('Cookie', 'minimarket_session=fake-session');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    items: [PUBLIC_PRODUCT],
    page: 2,
    limit: 100,
    total: 250,
    totalPages: 3
  });
  assert.deepEqual(seen.csrf, []);
  assert.deepEqual(seen.calls[0], {
    page: 2,
    limit: 100,
    categoryId: undefined,
    supplierId: undefined,
    isActive: undefined,
    q: undefined,
    barcode: 'AB-1'
  });
  assert.equal('barcodeNormalized' in response.body.items[0], false);
});

test('sin sesión responde 401 y un rol ajeno responde 403 sin consultar', async () => {
  const anonymous = buildApp({ authenticated: false });
  const unauthorizedResponse = await request(anonymous.app)
    .get('/api/products/search/barcode?barcode=AB-1');
  assert.equal(unauthorizedResponse.status, 401);
  assert.equal(unauthorizedResponse.body.error.code, 'UNAUTHORIZED');
  assert.deepEqual(anonymous.seen.calls, []);

  const forbidden = buildApp({ role: 'viewer' });
  const forbiddenResponse = await request(forbidden.app)
    .get('/api/products/search/barcode?barcode=AB-1')
    .set('Cookie', 'minimarket_session=fake-session');
  assert.equal(forbiddenResponse.status, 403);
  assert.equal(forbiddenResponse.body.error.code, 'FORBIDDEN');
  assert.deepEqual(forbidden.seen.calls, []);
});

test('barcode ausente, inválido o con q responde 400 VALIDATION_ERROR sin consultar', async () => {
  const { app, seen } = buildApp();
  const cookie = 'minimarket_session=fake-session';
  const cases = [
    ['/api/products/search/barcode', 'barcode'],
    ['/api/products/search/barcode?barcode=%20%20', 'barcode'],
    ['/api/products/search/barcode?barcode=AB%20CD', 'barcode'],
    ['/api/products/search/barcode?barcode=AB-1&q=lact', 'q']
  ];

  for (const [path, field] of cases) {
    const response = await request(app).get(path).set('Cookie', cookie);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.ok(response.body.error.details.some((detail) => detail.field === field));
  }
  assert.deepEqual(seen.calls, []);
});
