import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { createReportRouter } from '../../src/routes/report.routes.js';
import { createReportController } from '../../src/controllers/report.controller.js';
import { createAuthenticate } from '../../src/middlewares/authenticate.js';
import { authorize as authorizeRoles } from '../../src/middlewares/authorize.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createTokenService } from '../../src/services/token.service.js';
import { createLogger } from '../../src/config/logger.js';
import { HttpError } from '../../src/utils/httpError.js';
import { buildApp } from '../helpers/buildApp.js';

const USER_ID = '507f1f77bcf86cd799439001';
const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-25T00:00:00Z';

const REPORT = {
  summary: {
    from: '2026-11-23T00:00:00.000Z',
    to: '2026-11-25T00:00:00.000Z',
    salesCount: 3,
    revenueCents: 37500
  },
  items: [{ date: '2026-11-23', salesCount: 3, revenueCents: 37500 }],
  page: 1,
  limit: 20,
  total: 1,
  totalPages: 1
};

const TOP_REPORT = {
  items: [{
    productId: '507f1f77bcf86cd799439011',
    name: 'Café',
    barcode: 'CAFE',
    unitsSold: 12,
    grossLineAmountCents: 155000
  }],
  page: 1,
  limit: 10,
  total: 1,
  totalPages: 1
};

const LOW_REPORT = {
  items: [{
    productId: '507f1f77bcf86cd799439012',
    name: 'Leche',
    barcode: 'LECHE',
    stock: -5,
    minStock: 10,
    shortage: 15,
    pendingInOrder: 6
  }],
  page: 1,
  limit: 20,
  total: 1,
  totalPages: 1
};

function buildReportApp({ role = 'admin', isActive = true, sessionActive = true } = {}) {
  const jwtSecret = 'secreto-de-prueba-para-reportes-con-32-caracteres';
  const tokenService = createTokenService({ jwtSecret });
  const { token } = tokenService.issueToken({ userId: USER_ID, role });
  const sessionService = {
    findByJti: async (jti) =>
      sessionActive ? { jti, expiresAt: new Date(Date.now() + 60 * 60 * 1000) } : null
  };
  const UserModel = {
    findById: async () => ({ id: USER_ID, role, isActive })
  };
  const authenticate = createAuthenticate({ tokenService, sessionService, UserModel });
  const authorize = (...roles) => authorizeRoles(...roles);
  const calls = [];
  const topCalls = [];
  const lowCalls = [];
  const reportSalesService = {
    getSalesReport: async (query) => {
      calls.push(query);
      return REPORT;
    }
  };
  const reportTopProductsService = {
    getTopProductsReport: async (query) => {
      topCalls.push(query);
      return TOP_REPORT;
    }
  };
  const reportLowStockService = {
    getLowStockReport: async (query) => {
      lowCalls.push(query);
      return LOW_REPORT;
    }
  };
  const reportController = createReportController({
    reportSalesService,
    reportTopProductsService,
    reportLowStockService
  });

  const app = express();
  app.use(cookieParser());
  app.use('/api/reports', createReportRouter({ reportController, authenticate, authorize }));
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  return { app, token, calls, topCalls, lowCalls };
}

function getReport(app, { token, query = `from=${FROM}&to=${TO}` } = {}) {
  const agent = request(app).get(`/api/reports/sales${query ? `?${query}` : ''}`);
  return token ? agent.set('Cookie', `minimarket_session=${token}`) : agent;
}

function getTopReport(app, { token, query = '' } = {}) {
  const agent = request(app).get(`/api/reports/top-products${query ? `?${query}` : ''}`);
  return token ? agent.set('Cookie', `minimarket_session=${token}`) : agent;
}

function getLowReport(app, { token, query = '' } = {}) {
  const agent = request(app).get(`/api/reports/low-stock${query ? `?${query}` : ''}`);
  return token ? agent.set('Cookie', `minimarket_session=${token}`) : agent;
}

function assertAdr008(response, status, code) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.body), ['error']);
  assert.deepEqual(Object.keys(response.body.error), ['code', 'message', 'details']);
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
}

test('I1-HTTP-01: admin autenticado recibe 200 con la estructura congelada', async () => {
  const { app, token, calls } = buildReportApp();
  const response = await getReport(app, { token });

  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body), ['summary', 'items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(response.body, REPORT);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].from.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(calls[0].limit, 20);
});

test('I1-HTTP-02: seller recibe 403 con sobre ADR-008', async () => {
  const { app, token, calls } = buildReportApp({ role: 'seller' });
  const response = await getReport(app, { token });
  assertAdr008(response, 403, 'FORBIDDEN');
  assert.equal(calls.length, 0);
});

test('I1-HTTP-03: anónimo recibe 401', async () => {
  const { app, calls } = buildReportApp();
  const response = await getReport(app);
  assertAdr008(response, 401, 'UNAUTHORIZED');
  assert.equal(calls.length, 0);
});

test('I1-HTTP-04: sesión revocada/inactiva recibe 401', async () => {
  const { app, token, calls } = buildReportApp({ sessionActive: false });
  const response = await getReport(app, { token });
  assertAdr008(response, 401, 'UNAUTHORIZED');
  assert.equal(calls.length, 0);
});

test('I1-HTTP-05: usuario inactivo recibe 401', async () => {
  const { app, token, calls } = buildReportApp({ isActive: false });
  const response = await getReport(app, { token });
  assertAdr008(response, 401, 'UNAUTHORIZED');
  assert.equal(calls.length, 0);
});

test('I1-HTTP-06: GET funciona sin cabecera CSRF ni token CSRF', async () => {
  const { app, token } = buildReportApp();
  const response = await request(app)
    .get(`/api/reports/sales?from=${FROM}&to=${TO}`)
    .set('Cookie', `minimarket_session=${token}`);

  assert.equal(response.status, 200);
  assert.equal(response.headers['x-csrf-token'], undefined);
});

test('I1-HTTP-07: query inválida, rango largo y from/to ausentes responden 400', async () => {
  const { app, token, calls } = buildReportApp();

  for (const query of [
    `from=${FROM}&to=${TO}&sellerId=507f1f77bcf86cd799439011`,
    `from=${FROM}&to=2027-11-25T00:00:00Z`,
    `to=${TO}`,
    `from=${FROM}`,
    '',
    `from=2026-11-23T00:00:00&to=${TO}`,
    `from=${FROM}&to=${TO}&limit=101`
  ]) {
    const response = await getReport(app, { token, query });
    assertAdr008(response, 400, 'VALIDATION_ERROR');
  }
  assert.equal(calls.length, 0);
});

test('I1-HTTP-08: errores no exponen datos técnicos', async () => {
  const { app, token } = buildReportApp();
  const response = await getReport(app, { token, query: `from=${FROM}&to=${TO}&limit=101` });
  const text = JSON.stringify(response.body);
  for (const forbidden of ['stack', 'MONGODB_URI', 'jwtSecret', 'confirmation', 'sellerId', 'paymentMethod']) {
    assert.ok(!text.includes(forbidden), `La respuesta expone ${forbidden}`);
  }
});

test('I1-HTTP-09: el rate limit global también alcanza al router de reportes', async () => {
  const app = buildApp({ rateLimitMax: 2, rateLimitWindowMs: 60000 });

  const first = await request(app).get(`/api/reports/sales?from=${FROM}&to=${TO}`);
  const second = await request(app).get(`/api/reports/sales?from=${FROM}&to=${TO}`);
  const third = await request(app).get(`/api/reports/sales?from=${FROM}&to=${TO}`);

  assert.equal(first.status, 401);
  assert.equal(second.status, 401);
  assertAdr008(third, 429, 'RATE_LIMITED');
  assert.ok(third.headers['retry-after']);
});

test('I1-HTTP-10: un error interno del servicio se publica como 500 INTERNAL_ERROR', async () => {
  const jwtSecret = 'secreto-de-prueba-para-reportes-con-32-caracteres';
  const tokenService = createTokenService({ jwtSecret });
  const { token } = tokenService.issueToken({ userId: USER_ID, role: 'admin' });
  const app = express();
  app.use(cookieParser());
  app.use(
    '/api/reports',
    createReportRouter({
      reportController: createReportController({
        reportSalesService: {
          getSalesReport: async () => {
            throw new HttpError(500, 'INTERNAL_ERROR', 'Dato agregado inválido: summary.revenueCents');
          }
        },
        reportTopProductsService: { getTopProductsReport: async () => TOP_REPORT },
        reportLowStockService: { getLowStockReport: async () => LOW_REPORT }
      }),
      authenticate: createAuthenticate({
        tokenService,
        sessionService: { findByJti: async (jti) => ({ jti, expiresAt: new Date(Date.now() + 60000) }) },
        UserModel: { findById: async () => ({ id: USER_ID, role: 'admin', isActive: true }) }
      }),
      authorize: (...roles) => authorizeRoles(...roles)
    })
  );
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  const response = await getReport(app, { token });
  assertAdr008(response, 500, 'INTERNAL_ERROR');
  assert.equal(response.body.error.message, 'Error interno del servidor');
});

// ── I2: /api/reports/top-products hereda la seguridad del router ──
test('I2-HTTP-01: admin recibe el envelope del ranking y la query se normaliza', async () => {
  const { app, token, topCalls, calls } = buildReportApp();
  const response = await getTopReport(app, {
    token,
    query: `from=${FROM}&to=${TO}&page=2&limit=5`
  });

  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body), ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(response.body, TOP_REPORT);
  assert.equal(topCalls.length, 1);
  assert.equal(topCalls[0].from.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(topCalls[0].to.toISOString(), '2026-11-25T00:00:00.000Z');
  assert.equal(topCalls[0].page, 2);
  assert.equal(topCalls[0].limit, 5);
  assert.equal(calls.length, 0, 'La nueva ruta no invoca al servicio de /sales');
});

test('I2-HTTP-02: sin fechas se solicita el ranking histórico con limit 10', async () => {
  const { app, token, topCalls } = buildReportApp();
  const response = await getTopReport(app, { token });
  assert.equal(response.status, 200);
  assert.equal(topCalls[0].from, null);
  assert.equal(topCalls[0].to, null);
  assert.equal(topCalls[0].limit, 10);
});

test('I2-HTTP-03: seller 403; anónimo, revocada e inactivo 401', async () => {
  for (const [options, status, code] of [
    [{ role: 'seller' }, 403, 'FORBIDDEN'],
    [{ anonymous: true }, 401, 'UNAUTHORIZED'],
    [{ sessionActive: false }, 401, 'UNAUTHORIZED'],
    [{ isActive: false }, 401, 'UNAUTHORIZED']
  ]) {
    const { app, token, topCalls } = buildReportApp(options);
    const response = await getTopReport(app, {
      token: options.anonymous ? undefined : token
    });
    assertAdr008(response, status, code);
    assert.equal(topCalls.length, 0);
  }
});

test('I2-HTTP-04: GET sin CSRF, query inválida 400 y sin datos técnicos', async () => {
  const { app, token, topCalls } = buildReportApp();
  const ok = await request(app)
    .get('/api/reports/top-products')
    .set('Cookie', `minimarket_session=${token}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['x-csrf-token'], undefined);

  for (const query of [
    'from=2026-11-23T00:00:00Z',
    'to=2026-11-25T00:00:00Z',
    'from=2026-11-23T00:00:00Z&to=2026-11-25T00:00:00Z&limit=101',
    'from=2026-11-23T00:00:00Z&to=2026-11-25T00:00:00Z&page=1e2',
    'from=2026-11-23T00:00:00Z&to=2026-11-25T00:00:00Z&unknown=1',
    'limit=10&limit=20'
  ]) {
    const response = await getTopReport(app, { token, query });
    assertAdr008(response, 400, 'VALIDATION_ERROR');
    assert.equal(response.body.error.details.length > 0, true);
    assert.equal(JSON.stringify(response.body).includes('422'), false);
    assert.equal(JSON.stringify(response.body).includes('MONGODB_URI'), false);
  }
  assert.equal(topCalls.length, 1);
});

test('I2-HTTP-05: rate limit global alcanza a /top-products', async () => {
  const app = buildApp({ rateLimitMax: 2, rateLimitWindowMs: 60000 });
  const first = await request(app).get('/api/reports/top-products');
  const second = await request(app).get('/api/reports/top-products');
  const third = await request(app).get('/api/reports/top-products');
  assert.equal(first.status, 401);
  assert.equal(second.status, 401);
  assertAdr008(third, 429, 'RATE_LIMITED');
  assert.ok(third.headers['retry-after']);
});

test('I2-HTTP-06: error agregado se publica como 500 INTERNAL_ERROR sin trazas', async () => {
  const jwtSecret = 'secreto-de-prueba-para-reportes-con-32-caracteres';
  const tokenService = createTokenService({ jwtSecret });
  const { token } = tokenService.issueToken({ userId: USER_ID, role: 'admin' });
  const app = express();
  app.use(cookieParser());
  app.use(
    '/api/reports',
    createReportRouter({
      reportController: createReportController({
        reportSalesService: { getSalesReport: async () => REPORT },
        reportTopProductsService: {
          getTopProductsReport: async () => {
            throw new HttpError(500, 'INTERNAL_ERROR', 'Dato agregado inválido: item.unitsSold');
          }
        },
        reportLowStockService: { getLowStockReport: async () => LOW_REPORT }
      }),
      authenticate: createAuthenticate({
        tokenService,
        sessionService: { findByJti: async (jti) => ({ jti, expiresAt: new Date(Date.now() + 60000) }) },
        UserModel: { findById: async () => ({ id: USER_ID, role: 'admin', isActive: true }) }
      }),
      authorize: (...roles) => authorizeRoles(...roles)
    })
  );
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  const response = await getTopReport(app, { token });
  assertAdr008(response, 500, 'INTERNAL_ERROR');
  assert.equal(response.body.error.message, 'Error interno del servidor');
  assert.equal(JSON.stringify(response.body).includes('stack'), false);
});

// ── I3: /api/reports/low-stock hereda la seguridad del router ──
test('I3-HTTP-01: admin recibe el envelope sin campos internos', async () => {
  const { app, token, lowCalls, calls, topCalls } = buildReportApp();
  const response = await getLowReport(app, { token, query: 'page=2&limit=5' });

  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body), ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(response.body, LOW_REPORT);
  assert.equal(lowCalls.length, 1);
  assert.equal(lowCalls[0].page, 2);
  assert.equal(lowCalls[0].limit, 5);
  assert.equal(lowCalls[0].from, null);
  assert.equal(lowCalls[0].to, null);
  assert.equal(calls.length, 0);
  assert.equal(topCalls.length, 0);

  const text = JSON.stringify(response.body);
  for (const internal of [
    'primarySupplier', 'suppliers', 'version', 'pendingOrderGuardRevision', 'stockRevision', 'passwordHash'
  ]) {
    assert.equal(text.includes(internal), false, `El reporte expone ${internal}`);
  }
});

test('I3-HTTP-02: seller 403; anónimo, revocada e inactivo 401', async () => {
  for (const [options, status, code] of [
    [{ role: 'seller' }, 403, 'FORBIDDEN'],
    [{ anonymous: true }, 401, 'UNAUTHORIZED'],
    [{ sessionActive: false }, 401, 'UNAUTHORIZED'],
    [{ isActive: false }, 401, 'UNAUTHORIZED']
  ]) {
    const { app, token, lowCalls } = buildReportApp(options);
    const response = await getLowReport(app, {
      token: options.anonymous ? undefined : token
    });
    assertAdr008(response, status, code);
    assert.equal(lowCalls.length, 0);
  }
});

test('I3-HTTP-03: GET sin CSRF y query estricta con errores ADR-008', async () => {
  const { app, token, lowCalls } = buildReportApp();
  const ok = await request(app)
    .get('/api/reports/low-stock')
    .set('Cookie', `minimarket_session=${token}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['x-csrf-token'], undefined);

  for (const query of [
    'from=2026-11-23T00:00:00Z',
    'to=2026-11-24T00:00:00Z',
    'from=2026-11-23T00:00:00Z&to=2026-11-24T00:00:00Z',
    'categoryId=507f1f77bcf86cd799439011',
    'supplierId=507f1f77bcf86cd799439011',
    'status=pending',
    'page=0',
    'page=-1',
    'page=1.5',
    'page=1e2',
    'page=9007199254740993',
    'limit=0',
    'limit=101',
    'limit=2.5',
    'limit=1e2',
    'limit=9007199254740993',
    'page=1&page=2',
    'limit=10&limit=20'
  ]) {
    const response = await getLowReport(app, { token, query });
    assertAdr008(response, 400, 'VALIDATION_ERROR');
    assert.ok(response.body.error.details.length > 0);
    assert.equal(JSON.stringify(response.body).includes('422'), false);
    assert.equal(JSON.stringify(response.body).includes('MONGODB_URI'), false);
  }
  assert.equal(lowCalls.length, 1);
});

test('I3-HTTP-04: error interno del servicio se publica como 500 sin trazas', async () => {
  const jwtSecret = 'secreto-de-prueba-para-reportes-con-32-caracteres';
  const tokenService = createTokenService({ jwtSecret });
  const { token } = tokenService.issueToken({ userId: USER_ID, role: 'admin' });
  const app = express();
  app.use(cookieParser());
  app.use(
    '/api/reports',
    createReportRouter({
      reportController: createReportController({
        reportSalesService: { getSalesReport: async () => REPORT },
        reportTopProductsService: { getTopProductsReport: async () => TOP_REPORT },
        reportLowStockService: {
          getLowStockReport: async () => {
            throw new HttpError(500, 'INTERNAL_ERROR', 'No se pudo leer el catálogo activo');
          }
        }
      }),
      authenticate: createAuthenticate({
        tokenService,
        sessionService: { findByJti: async (jti) => ({ jti, expiresAt: new Date(Date.now() + 60000) }) },
        UserModel: { findById: async () => ({ id: USER_ID, role: 'admin', isActive: true }) }
      }),
      authorize: (...roles) => authorizeRoles(...roles)
    })
  );
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  const response = await getLowReport(app, { token });
  assertAdr008(response, 500, 'INTERNAL_ERROR');
  assert.equal(response.body.error.message, 'Error interno del servidor');
  assert.equal(JSON.stringify(response.body).includes('stack'), false);
  assert.equal(JSON.stringify(response.body).includes('catálogo'), false);
});

test('I3-HTTP-05: el rate limit global también alcanza a /low-stock', async () => {
  const app = buildApp({ rateLimitMax: 2, rateLimitWindowMs: 60000 });
  const first = await request(app).get('/api/reports/low-stock');
  const second = await request(app).get('/api/reports/low-stock');
  const third = await request(app).get('/api/reports/low-stock');
  assert.equal(first.status, 401);
  assert.equal(second.status, 401);
  assertAdr008(third, 429, 'RATE_LIMITED');
  assert.ok(third.headers['retry-after']);
});

test('I3-HTTP-06: /sales y /top-products conservan sus envelopes', async () => {
  const { app, token, calls, topCalls, lowCalls } = buildReportApp();
  const sales = await getReport(app, { token });
  const top = await getTopReport(app, {
    token,
    query: `from=${FROM}&to=${TO}&page=2&limit=5`
  });
  const low = await getLowReport(app, { token });

  assert.equal(sales.status, 200);
  assert.deepEqual(sales.body, REPORT);
  assert.equal(top.status, 200);
  assert.deepEqual(top.body, TOP_REPORT);
  assert.equal(low.status, 200);
  assert.deepEqual(low.body, LOW_REPORT);
  assert.equal(calls.length, 1);
  assert.equal(topCalls.length, 1);
  assert.equal(lowCalls.length, 1);
});
