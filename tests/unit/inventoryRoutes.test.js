import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';

import { createInventoryRouter } from '../../src/routes/inventory.routes.js';
import { authorize as authorizeRoles } from '../../src/middlewares/authorize.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';

const ROUTES = [
  ['post', '/api/inventory/entries'],
  ['post', '/api/inventory/adjustments'],
  ['get', '/api/inventory/stock'],
  ['get', '/api/inventory/movements']
];

function buildRouterApp({ role = 'admin', authenticated = true } = {}) {
  const rolesSeen = [];
  const csrfSeen = [];
  const handlerSeen = [];
  const authorize = (...roles) => {
    rolesSeen.push(roles);
    return authorizeRoles(...roles);
  };
  const csrf = (req, res, next) => {
    csrfSeen.push(req.path);
    next();
  };
  const controller = Object.fromEntries(
    ['registerEntry', 'registerAdjustment', 'getStock', 'listMovements'].map((name) => [
      name,
      (req, res) => {
        handlerSeen.push(name);
        res.status(200).json({ ok: true, role: req.user?.role });
      }
    ])
  );

  const app = express();
  app.use((req, res, next) => {
    if (authenticated) req.user = { id: '507f1f77bcf86cd799439011', role };
    next();
  });
  app.use('/api/inventory', createInventoryRouter({
    inventoryController: controller,
    authenticate: (req, res, next) => next(),
    authorize,
    csrf
  }));
  app.use(createErrorHandler(createLogger({ level: 'silent' })));

  return { app, rolesSeen, csrfSeen, handlerSeen };
}

test('inventario: el router exige admin o seller en las cuatro rutas', () => {
  const { rolesSeen } = buildRouterApp();
  assert.deepEqual(rolesSeen, [['admin', 'seller']]);
});

test('inventario: admin y seller acceden a las cuatro rutas; CSRF solo en POST', async () => {
  for (const role of ['admin', 'seller']) {
    const { app, csrfSeen, handlerSeen } = buildRouterApp({ role });
    for (const [method, path] of ROUTES) {
      const response = await request(app)[method](path);
      assert.equal(response.status, 200, `${method.toUpperCase()} ${path} con ${role}`);
      assert.equal(response.body.role, role);
    }
    assert.deepEqual(csrfSeen.sort(), ['/entries', '/adjustments'].sort());
    assert.equal(handlerSeen.length, 4);
  }
});

test('inventario: rol no permitido recibe 403 FORBIDDEN antes del controlador', async () => {
  const { app, handlerSeen, csrfSeen } = buildRouterApp({ role: 'viewer' });
  for (const [method, path] of ROUTES) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 403, `${method.toUpperCase()} ${path}`);
    assert.equal(response.body.error.code, 'FORBIDDEN');
    assert.ok(Array.isArray(response.body.error.details));
  }
  assert.deepEqual(handlerSeen, []);
  assert.deepEqual(csrfSeen, [], 'la autorización ocurre antes del CSRF');
});

test('inventario: sin sesión válida el router responde 401 en las cuatro rutas', async () => {
  const { app, handlerSeen } = buildRouterApp({ authenticated: false });
  for (const [method, path] of ROUTES) {
    const response = await request(app)[method](path);
    assert.equal(response.status, 401, `${method.toUpperCase()} ${path}`);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
  }
  assert.deepEqual(handlerSeen, []);
});
