import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { createPurchaseOrderRouter } from '../../src/routes/purchaseOrder.routes.js';
import { createPurchaseOrderController } from '../../src/controllers/purchaseOrder.controller.js';
import { authorize } from '../../src/middlewares/authorize.js';
import { createCsrfMiddleware } from '../../src/middlewares/csrf.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';
import {
  conflict,
  notFound,
  unauthorized,
  validationError,
  fieldError
} from '../../src/utils/httpError.js';

const USER = '507f1f77bcf86cd799439001';
const SUPPLIER = '507f1f77bcf86cd799439101';
const ALT = '507f1f77bcf86cd799439102';
const P1 = '507f1f77bcf86cd799439201';
const P2 = '507f1f77bcf86cd799439202';
const ORDER_ID = '507f1f77bcf86cd799439301';
const CSRF = 'csrf-valido';

const ORDER = {
  id: ORDER_ID,
  orderNumber: 1,
  supplierId: SUPPLIER,
  status: 'draft',
  version: 1,
  items: [{ productId: P1, ordered: 3, received: 0, pending: 3 }]
};

function makeServices(overrides = {}) {
  const calls = [];
  const record = (name, payload) => {
    calls.push({ name, payload });
    const error = overrides.errors?.[name];
    if (error) throw error;
    if (Object.hasOwn(overrides.results ?? {}, name)) {
      return overrides.results[name];
    }
    if (name === 'create' || name === 'update' || name === 'confirm' || name === 'receive') {
      return ORDER;
    }
    if (name === 'list') return [ORDER];
    if (name === 'getById') return ORDER;
    return [];
  };

  return {
    calls,
    purchaseOrderService: {
      create: async (payload) => record('create', payload),
      list: async (payload) => record('list', payload),
      getById: async (payload) => record('getById', payload),
      update: async (payload) => record('update', payload),
      confirm: async (payload) => record('confirm', payload),
      receive: async (payload) => record('receive', payload)
    },
    purchaseOrderSuggestionService: {
      getSuggestions: async () => record('getSuggestions')
    }
  };
}

function buildApp({
  role = 'admin',
  authenticated = true,
  revoked = false,
  services = makeServices()
} = {}) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  const authenticate = (req, res, next) => {
    if (!authenticated || revoked) {
      next(unauthorized());
      return;
    }
    req.user = { id: USER, role };
    req.auth = { jti: 'jti-prueba' };
    next();
  };
  const csrfService = {
    verify(token, jti) {
      return token === CSRF && jti === 'jti-prueba';
    }
  };
  const csrf = createCsrfMiddleware({ csrfService });
  const controller = createPurchaseOrderController(services);

  app.use('/api/purchase-orders', createPurchaseOrderRouter({
    purchaseOrderController: controller,
    authenticate,
    authorize,
    csrf
  }));
  app.use(createErrorHandler(createLogger({ level: 'silent' })));
  return app;
}

const BASE = '/api/purchase-orders';
const CSRF_COOKIE = `XSRF-TOKEN=${CSRF}`;

function withCsrf(req) {
  return req.set('Cookie', CSRF_COOKIE).set('X-CSRF-Token', CSRF);
}

function validBody(overrides = {}) {
  return {
    supplierId: SUPPLIER,
    items: [{ productId: P1, quantity: 3 }],
    ...overrides
  };
}

function assertEnvelope(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error.code, code);
  assert.ok(Array.isArray(response.body.error.details));
}

test('P3-01/31/32/33/34/36: admin obtiene sugerencias y el GET solo llama a lectura', async () => {
  const suggestions = [{
    supplierId: SUPPLIER,
    items: [{
      productId: P1,
      stock: -3,
      minStock: 10,
      faltante: 13,
      pendingInOrder: 5,
      primarySupplierInactive: true,
      warning: 'Proveedor principal inactivo'
    }]
  }];
  const services = makeServices({ results: { getSuggestions: suggestions } });
  const response = await request(buildApp({ services }))
    .get(`${BASE}/suggestions`)
    .expect(200);

  assert.deepEqual(response.body, suggestions);
  assert.deepEqual(services.calls.map((call) => call.name), ['getSuggestions']);
});

test('P3-02/05: seller recibe 403 en sugerencias, listado y detalle', async () => {
  const app = buildApp({ role: 'seller' });
  for (const path of ['/suggestions', '/', `/${ORDER_ID}`]) {
    const response = await request(app).get(`${BASE}${path}`);
    assertEnvelope(response, 403, 'FORBIDDEN');
    assert.equal(JSON.stringify(response.body).includes('faltante'), false);
    assert.equal(JSON.stringify(response.body).includes('orderNumber'), false);
  }
});

test('P3-03/P4-04/P5-04: usuario sin autenticación recibe 401 en los siete endpoints', async () => {
  const app = buildApp({ authenticated: false });
  const paths = [
    ['get', '/suggestions'],
    ['post', '/'],
    ['get', '/'],
    ['get', `/${ORDER_ID}`],
    ['patch', `/${ORDER_ID}`],
    ['patch', `/${ORDER_ID}/confirm`],
    ['post', `/${ORDER_ID}/receipts`]
  ];
  for (const [method, path] of paths) {
    const response = await request(app)[method](`${BASE}${path}`).send(validBody());
    assertEnvelope(response, 401, 'UNAUTHORIZED');
  }
});

test('P3-04: sesión revocada recibe 401', async () => {
  const response = await request(buildApp({ revoked: true }))
    .get(`${BASE}/suggestions`);
  assertEnvelope(response, 401, 'UNAUTHORIZED');
});

test('P3-05: los GET no exigen CSRF', async () => {
  const app = buildApp();
  for (const path of ['/suggestions', '/', `/${ORDER_ID}`]) {
    const response = await request(app).get(`${BASE}${path}`);
    assert.equal(response.status, 200);
  }
});

test('P3-06/07: POST y PATCH sin CSRF reciben 403', async () => {
  const app = buildApp();
  const post = await request(app)
    .post(`${BASE}/`)
    .set('Cookie', CSRF_COOKIE)
    .send(validBody());
  const patch = await request(app)
    .patch(`${BASE}/${ORDER_ID}`)
    .set('Cookie', CSRF_COOKIE)
    .send({ version: 1, ...validBody() });

  assertEnvelope(post, 403, 'FORBIDDEN');
  assertEnvelope(patch, 403, 'FORBIDDEN');
});

test('P3-06/07: CSRF de otra sesión o alterado recibe 403', async () => {
  const app = buildApp();
  const response = await withCsrf(request(app).post(`${BASE}/`))
    .set('X-CSRF-Token', 'otro-token')
    .send(validBody());
  assertEnvelope(response, 403, 'FORBIDDEN');
});

test('P3-08: creación válida de draft', async () => {
  const services = makeServices();
  const response = await withCsrf(request(buildApp({ services })).post(`${BASE}/`))
    .send(validBody());

  assert.equal(response.status, 201);
  assert.equal(response.body.status, 'draft');
  assert.deepEqual(services.calls[0], {
    name: 'create',
    payload: {
      dto: { supplierId: SUPPLIER, items: [{ productId: P1, quantity: 3 }] },
      userId: USER
    }
  });
});

test('P3-09/10/12/13/14: errores de catálogo conservan el sobre ADR-008', async () => {
  const cases = [
    ['proveedor inexistente', notFound('Proveedor no encontrado'), 404, 'NOT_FOUND'],
    ['proveedor inactivo', validationError([fieldError('supplierId', 'El proveedor está inactivo')]), 400, 'VALIDATION_ERROR'],
    ['alternativo no asociado', validationError([fieldError('items[0].productId', 'El producto no está asociado al proveedor elegido')]), 400, 'VALIDATION_ERROR'],
    ['producto inexistente', notFound('Producto no encontrado'), 404, 'NOT_FOUND'],
    ['producto inactivo', validationError([fieldError('items[0].productId', 'El producto está inactivo')]), 400, 'VALIDATION_ERROR']
  ];

  for (const [name, error, status, code] of cases) {
    const app = buildApp({ services: makeServices({ errors: { create: error } }) });
    const response = await withCsrf(request(app).post(`${BASE}/`)).send(validBody());
    assertEnvelope(response, status, code);
    assert.equal(response.body.error.details.length > 0 || status !== 400 || name.includes('inactivo'), true);
  }
});

test('P3-11: alternativo activo asociado elegido manualmente', async () => {
  const order = { ...ORDER, supplierId: ALT, warnings: ['Proveedor alternativo seleccionado manualmente'] };
  const services = makeServices({ results: { create: order } });
  const response = await withCsrf(request(buildApp({ services })).post(`${BASE}/`))
    .send(validBody({ supplierId: ALT }));

  assert.equal(response.status, 201);
  assert.equal(response.body.supplierId, ALT);
  assert.deepEqual(response.body.warnings, ['Proveedor alternativo seleccionado manualmente']);
});

test('P3-15/16/17: cantidades inválidas, duplicados y campos técnicos → 400', async () => {
  const bodies = [
    validBody({ items: [{ productId: P1, quantity: 0 }] }),
    validBody({ items: [{ productId: P1, quantity: 2 }, { productId: P1, quantity: 3 }] }),
    validBody({ orderNumber: 99, status: 'pending', version: 9, idempotencyKey: 'x', originRef: 'y' })
  ];

  for (const body of bodies) {
    const response = await withCsrf(request(buildApp()).post(`${BASE}/`)).send(body);
    assertEnvelope(response, 400, 'VALIDATION_ERROR');
  }
});

test('P3-18: dos creaciones obtienen números distintos (doble HTTP)', async () => {
  let sequence = 0;
  const services = makeServices();
  services.purchaseOrderService.create = async () => {
    sequence += 1;
    return { ...ORDER, orderNumber: sequence };
  };
  const app = buildApp({ services });

  const first = await withCsrf(request(app).post(`${BASE}/`)).send(validBody());
  const second = await withCsrf(request(app).post(`${BASE}/`)).send(validBody());

  assert.equal(first.body.orderNumber, 1);
  assert.equal(second.body.orderNumber, 2);
  assert.notEqual(first.body.orderNumber, second.body.orderNumber);
});

test('P3-22/23: listado con filtros y detalle', async () => {
  const services = makeServices();
  const app = buildApp({ services });
  const list = await request(app).get(`${BASE}/?status=draft&supplierId=${SUPPLIER}&page=1&limit=5`);
  const detail = await request(app).get(`${BASE}/${ORDER_ID}`);

  assert.equal(list.status, 200);
  assert.equal(list.body[0].id, ORDER_ID);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.orderNumber, 1);
  assert.deepEqual(services.calls[0].payload, {
    supplierId: SUPPLIER,
    status: 'draft',
    page: 1,
    limit: 5,
    skip: 0
  });
});

test('P3-24/25: pedido inexistente e ID malformado', async () => {
  const missing = buildApp({ services: makeServices({ errors: { getById: notFound('Pedido no encontrado') } }) });
  const notFoundResponse = await request(missing).get(`${BASE}/${ORDER_ID}`);
  assertEnvelope(notFoundResponse, 404, 'NOT_FOUND');

  const malformed = await request(buildApp()).get(`${BASE}/no-es-un-id`);
  assertEnvelope(malformed, 400, 'VALIDATION_ERROR');
});

test('P3-26/28: edición válida y no-op conservan la versión correcta', async () => {
  const edited = { ...ORDER, version: 2, items: [{ productId: P1, ordered: 8, received: 0, pending: 8 }] };
  const services = makeServices({ results: { update: edited } });
  const response = await withCsrf(request(buildApp({ services })).patch(`${BASE}/${ORDER_ID}`))
    .send({ ...validBody(), items: [{ productId: P1, quantity: 8 }], version: 1 });

  assert.equal(response.status, 200);
  assert.equal(response.body.version, 2);
  assert.equal(services.calls[0].payload.dto.version, 1);
});

test('P3-27: versión obsoleta recibe 409', async () => {
  const services = makeServices({ errors: { update: conflict('La versión indicada no coincide') } });
  const response = await withCsrf(request(buildApp({ services })).patch(`${BASE}/${ORDER_ID}`))
    .send({ ...validBody(), version: 1 });
  assertEnvelope(response, 409, 'CONFLICT');
});

test('P4-30: pending con recepción previa recibe 409 al editar', async () => {
  const services = makeServices({
    errors: {
      update: conflict('El pedido pending ya tiene recepciones y no puede editarse')
    }
  });
  const response = await withCsrf(request(buildApp({ services })).patch(`${BASE}/${ORDER_ID}`))
    .send({ ...validBody(), version: 1 });
  assertEnvelope(response, 409, 'CONFLICT');
  assert.match(response.body.error.message, /recepciones/i);
});

test('P3-30: estados terminales reciben 409', async () => {
  for (const message of ['El pedido está en un estado terminal y no puede editarse']) {
    const services = makeServices({ errors: { update: conflict(message) } });
    const response = await withCsrf(request(buildApp({ services })).patch(`${BASE}/${ORDER_ID}`))
      .send({ ...validBody(), version: 1 });
    assertEnvelope(response, 409, 'CONFLICT');
  }
});

test('P3-33/34: ausencia o inactividad del principal se informa sin 400', async () => {
  const suggestions = [{
    supplierId: null,
    warning: 'Falta la asignación de proveedor principal; seleccione manualmente',
    items: [{
      productId: P1,
      faltante: 4,
      pendingInOrder: 2,
      primarySupplierId: null,
      primarySupplierInactive: true,
      warning: 'Proveedor principal inactivo; seleccione manualmente un alternativo activo'
    }]
  }];
  const services = makeServices({ results: { getSuggestions: suggestions } });
  const response = await request(buildApp({ services })).get(`${BASE}/suggestions`);

  assert.equal(response.status, 200);
  assert.equal(response.body[0].supplierId, null);
  assert.equal(response.body[0].items[0].primarySupplierInactive, true);
  assert.match(response.body[0].items[0].warning, /inactivo/i);
});

test('P3-35: datos internos inválidos en sugerencias → 500 sin details del cliente', async () => {
  const services = makeServices({
    errors: {
      getSuggestions: new (class extends Error {
        constructor() {
          super('Datos internos de reposición inválidos');
          this.name = 'HttpError';
          this.status = 500;
          this.code = 'INTERNAL_ERROR';
        }
      })()
    }
  });
  const response = await request(buildApp({ services })).get(`${BASE}/suggestions`);

  assert.equal(response.status, 500);
  assert.equal(response.body.error.code, 'INTERNAL_ERROR');
  assert.deepEqual(response.body.error.details, []);
  assert.equal(JSON.stringify(response.body).includes('stock'), false);
});

test('P3-25: filtros y paginación rechazan campos técnicos con 400', async () => {
  const response = await request(buildApp()).get(`${BASE}/?pendingOrderGuardRevision=1`);
  assertEnvelope(response, 400, 'VALIDATION_ERROR');
});

test('P4-01/02: confirmación válida delega en el servicio con ID y usuario', async () => {
  const services = makeServices({ results: { confirm: { ...ORDER, status: 'pending', version: 2 } } });
  const response = await withCsrf(request(buildApp({ services })).patch(`${BASE}/${ORDER_ID}/confirm`));

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.status, 'pending');
  assert.equal(response.body.version, 2);
  assert.deepEqual(services.calls[0], { name: 'confirm', payload: { id: ORDER_ID, userId: USER } });
});

test('P4-03/04/05: seller, anónimo y sesión revocada no confirman', async () => {
  const services = makeServices();
  const seller = await withCsrf(request(buildApp({ role: 'seller', services }))
    .patch(`${BASE}/${ORDER_ID}/confirm`));
  const anonymous = await withCsrf(request(buildApp({ authenticated: false, services }))
    .patch(`${BASE}/${ORDER_ID}/confirm`));
  const revoked = await withCsrf(request(buildApp({ revoked: true, services }))
    .patch(`${BASE}/${ORDER_ID}/confirm`));

  assertEnvelope(seller, 403, 'FORBIDDEN');
  assertEnvelope(anonymous, 401, 'UNAUTHORIZED');
  assertEnvelope(revoked, 401, 'UNAUTHORIZED');
  assert.deepEqual(services.calls, []);
});

test('P4-06/07/08: CSRF ausente o alterado e ID malformado rechazan confirmación', async () => {
  const services = makeServices();
  const app = buildApp({ services });
  const noCsrf = await request(app)
    .patch(`${BASE}/${ORDER_ID}/confirm`)
    .set('Cookie', CSRF_COOKIE);
  const altered = await withCsrf(request(app).patch(`${BASE}/${ORDER_ID}/confirm`))
    .set('X-CSRF-Token', 'token-alterado');
  const malformed = await withCsrf(request(app).patch(`${BASE}/no-es-un-id/confirm`));

  assertEnvelope(noCsrf, 403, 'FORBIDDEN');
  assertEnvelope(altered, 403, 'FORBIDDEN');
  assertEnvelope(malformed, 400, 'VALIDATION_ERROR');
  assert.deepEqual(services.calls, []);
});

test('P4-09/10/11: 404 y 409 de confirmación conservan el sobre ADR-008', async () => {
  const cases = [
    [notFound('Pedido no encontrado'), 404, 'NOT_FOUND'],
    [conflict('El pedido ya fue confirmado'), 409, 'CONFLICT'],
    [conflict('El pedido está en un estado terminal y no puede confirmarse'), 409, 'CONFLICT']
  ];
  for (const [error, status, code] of cases) {
    const services = makeServices({ errors: { confirm: error } });
    const response = await withCsrf(request(buildApp({ services }))
      .patch(`${BASE}/${ORDER_ID}/confirm`));
    assertEnvelope(response, status, code);
  }
});

const RECEIPT_KEY = 'receipt-unit-001';
const RECEIPT_BODY = { items: [{ productId: P1, quantity: 4 }], note: '  remito  ' };

function receiveRequest(app, overrides = {}) {
  let req = withCsrf(request(app).post(`${BASE}/${overrides.id ?? ORDER_ID}/receipts`));
  if (overrides.key !== null) req = req.set('Idempotency-Key', overrides.key ?? RECEIPT_KEY);
  return req.send(overrides.body ?? RECEIPT_BODY);
}

test('P5-01: recepción válida delega ID, DTO, cabecera y usuario, y responde 201', async () => {
  const received = {
    ...ORDER,
    status: 'pending',
    version: 2,
    items: [{ productId: P1, ordered: 10, received: 4, pending: 6 }],
    receipts: [{ originRef: `purchaseOrders.receipt:${ORDER_ID}:507f1f77bcf86cd799439399` }]
  };
  const services = makeServices({ results: { receive: received } });
  const response = await receiveRequest(buildApp({ services }));

  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.items[0].received, 4);
  assert.equal(response.body.receipts.length, 1);
  assert.deepEqual(services.calls[0], {
    name: 'receive',
    payload: {
      id: ORDER_ID,
      dto: { items: RECEIPT_BODY.items, note: 'remito' },
      idempotencyKey: RECEIPT_KEY,
      userId: USER
    }
  });
});

test('P5-02/03/04: seller, anónimo y sesión revocada no reciben', async () => {
  const services = makeServices();
  for (const options of [{ role: 'seller' }, { authenticated: false }, { revoked: true }]) {
    const response = await receiveRequest(buildApp({ ...options, services }));
    assertEnvelope(response, options.role === 'seller' ? 403 : 401,
      options.role === 'seller' ? 'FORBIDDEN' : 'UNAUTHORIZED');
  }
  assert.deepEqual(services.calls, []);
});

test('P5-05/06: recepción sin CSRF o con token alterado se rechaza sin llamar al servicio', async () => {
  const services = makeServices();
  const app = buildApp({ services });
  const missing = await request(app)
    .post(`${BASE}/${ORDER_ID}/receipts`)
    .set('Cookie', CSRF_COOKIE)
    .set('Idempotency-Key', RECEIPT_KEY)
    .send(RECEIPT_BODY);
  const altered = await request(app)
    .post(`${BASE}/${ORDER_ID}/receipts`)
    .set('Cookie', CSRF_COOKIE)
    .set('X-CSRF-Token', 'token-alterado')
    .set('Idempotency-Key', RECEIPT_KEY)
    .send(RECEIPT_BODY);

  assertEnvelope(missing, 403, 'FORBIDDEN');
  assertEnvelope(altered, 403, 'FORBIDDEN');
  assert.deepEqual(services.calls, []);
});

test('P5-07/08/09: cabecera ausente, inválida o repetida responde 400 sin escrituras', async () => {
  const services = makeServices();
  const app = buildApp({ services });
  const cases = [
    await receiveRequest(app, { key: null }),
    await receiveRequest(app, { key: '' }),
    await receiveRequest(app, { key: 'x'.repeat(256) }),
    await receiveRequest(app, { key: 'clave,duplicada' })
  ];
  for (const response of cases) {
    assertEnvelope(response, 400, 'VALIDATION_ERROR');
    assert.ok(response.body.error.details.some((detail) => detail.field === 'Idempotency-Key'));
  }
  assert.deepEqual(services.calls, []);
});

test('P5-10/11: DTO estricto rechaza cantidades, duplicados y campos técnicos', async () => {
  const services = makeServices();
  const app = buildApp({ services });
  const bodies = [
    { items: [{ productId: P1, quantity: 0 }] },
    { items: [{ productId: P1, quantity: 1.5 }] },
    { items: [{ productId: P1, quantity: 2 }, { productId: P1, quantity: 3 }] },
    { items: [{ productId: P1, quantity: 1 }], idempotencyKey: RECEIPT_KEY },
    { items: [{ productId: P1, quantity: 1 }], originRef: 'forjado' },
    { items: [{ productId: P1, quantity: 1, received: 9 }] },
    { items: [{ productId: P1, quantity: 1 }], invented: true }
  ];
  for (const body of bodies) {
    const response = await receiveRequest(app, { body });
    assertEnvelope(response, 400, 'VALIDATION_ERROR');
  }
  assert.deepEqual(services.calls, []);
});

test('P5-12: ID malformado en la ruta responde 400 antes del servicio', async () => {
  const services = makeServices();
  const response = await receiveRequest(buildApp({ services }), { id: 'no-es-un-id' });
  assertEnvelope(response, 400, 'VALIDATION_ERROR');
  assert.deepEqual(services.calls, []);
});

test('P5-13/14/15: 404, 409 y errores internos del servicio conservan ADR-008 sin 422', async () => {
  const cases = [
    [notFound('Pedido no encontrado'), 404, 'NOT_FOUND'],
    [conflict('El pedido no admite recepciones en su estado actual'), 409, 'CONFLICT'],
    [conflict('La Idempotency-Key ya fue usada con una carga distinta'), 409, 'CONFLICT'],
    [validationError([fieldError('items[0].productId', 'El producto no pertenece al pedido')]), 400, 'VALIDATION_ERROR']
  ];
  for (const [error, status, code] of cases) {
    const services = makeServices({ errors: { receive: error } });
    const response = await receiveRequest(buildApp({ services }));
    assertEnvelope(response, status, code);
    assert.notEqual(status, 422);
  }
});
