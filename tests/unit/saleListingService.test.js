import test from 'node:test';
import assert from 'node:assert/strict';

import { createSaleListingService } from '../../src/services/saleListingService.js';
import { createSaleCancellationService } from '../../src/services/saleCancellationService.js';
import { createTicketController } from '../../src/controllers/ticket.controller.js';

const ID = '507f1f77bcf86cd799439099';
const SELLER = '507f1f77bcf86cd799439088';
const OTHER_SELLER = '507f1f77bcf86cd799439089';
const ADMIN_VIEWER = { role: 'admin' };
const SELLER_VIEWER = { id: SELLER, role: 'seller' };
const OTHER_VIEWER = { id: OTHER_SELLER, role: 'seller' };
const PRODUCT = '507f1f77bcf86cd799439011';
const AT = new Date('2026-11-27T10:00:00.000Z');
const ISO = AT.toISOString();

function saleDoc(overrides = {}) {
  return {
    _id: ID,
    saleNumber: 'S-000000000001',
    sellerId: SELLER,
    items: [{
      productId: PRODUCT,
      name: 'Leche entera',
      barcode: '7790000000011',
      quantity: 2,
      unitPriceCents: 1000,
      subtotalCents: 2000,
      internalHint: 'no publicar'
    }],
    discount: { type: 'fixed', value: 100, amountCents: 100, hidden: 'no publicar' },
    totalCents: 1900,
    paymentMethod: 'cash',
    status: 'confirmed',
    businessSnapshot: {
      name: 'MiniMarket',
      address: 'Calle 1',
      phone: '123456',
      footer: 'Gracias',
      secret: 'no publicar'
    },
    createdAt: AT,
    updatedAt: AT,
    confirmation: { previewFingerprint: 'fp', priceRevisions: { [PRODUCT]: 1 } },
    __v: 3,
    idempotencyKey: 'no publicar',
    ...overrides
  };
}

function makeModel(documents, { total } = {}) {
  const calls = { count: [], find: [], queries: [] };
  const model = {
    calls,
    countDocuments(filter) {
      calls.count.push(filter);
      return Promise.resolve(total ?? documents.length);
    },
    find(filter, projection) {
      const state = { filter, projection };
      const query = {
        sort(value) { state.sort = value; return this; },
        skip(value) { state.skip = value; return this; },
        limit(value) { state.limit = value; return this; },
        lean() { return Promise.resolve(documents); },
        then(resolve, reject) { return Promise.resolve(documents).then(resolve, reject); }
      };
      calls.find.push(state);
      calls.queries.push(query);
      return query;
    }
  };
  return model;
}

function forbiddenFailure(error) {
  return error?.status === 403 && error?.code === 'FORBIDDEN';
}

test('D32-04: la proyección es allowlist y la respuesta solo publica campos públicos', async () => {
  const model = makeModel([saleDoc()]);
  const service = createSaleListingService({ SaleModel: model });

  const result = await service.list({ page: 1, limit: 20, viewer: ADMIN_VIEWER });

  assert.deepEqual(Object.keys(result).sort(), ['items', 'limit', 'page', 'total', 'totalPages']);
  assert.deepEqual(result, {
    items: [{
      id: ID,
      saleNumber: 'S-000000000001',
      sellerId: SELLER,
      items: [{
        productId: PRODUCT,
        name: 'Leche entera',
        barcode: '7790000000011',
        quantity: 2,
        unitPriceCents: 1000,
        subtotalCents: 2000
      }],
      discount: { type: 'fixed', value: 100, amountCents: 100 },
      totalCents: 1900,
      paymentMethod: 'cash',
      status: 'confirmed',
      businessSnapshot: {
        name: 'MiniMarket',
        address: 'Calle 1',
        phone: '123456',
        footer: 'Gracias'
      },
      createdAt: ISO,
      updatedAt: ISO
    }],
    page: 1,
    limit: 20,
    total: 1,
    totalPages: 1
  });

  assert.deepEqual(model.calls.count, [{}]);
  assert.equal(model.calls.find.length, 1);
  assert.deepEqual(model.calls.find[0].filter, {});
  assert.deepEqual(model.calls.find[0].sort, { createdAt: -1, _id: -1 });
  assert.equal(model.calls.find[0].skip, 0);
  assert.equal(model.calls.find[0].limit, 20);

  const projection = model.calls.find[0].projection;
  assert.equal(projection._id, 1);
  for (const hidden of ['confirmation', '__v', 'idempotencyKey', 'resultBody', 'token', 'secret']) {
    assert.equal(projection[hidden], undefined, `La proyección pide ${hidden}`);
  }

  const json = JSON.stringify(result);
  for (const hidden of ['_id', '__v', 'confirmation', 'previewFingerprint', 'idempotencyKey', 'internalHint', 'secret']) {
    assert.equal(json.includes(hidden), false, `La respuesta filtra ${hidden}`);
  }
});

test('D32-04: se reutiliza toJSON cuando el documento lo expone', async () => {
  const document = saleDoc();
  const withToJSON = {
    ...document,
    toJSON() {
      const { _id, __v, confirmation, idempotencyKey, ...rest } = document;
      return { ...rest, id: String(_id) };
    }
  };
  const service = createSaleListingService({ SaleModel: makeModel([withToJSON]) });

  const result = await service.list({ page: 1, limit: 20, viewer: ADMIN_VIEWER });

  assert.equal(result.items[0].id, ID);
  assert.equal(result.items[0].saleNumber, 'S-000000000001');
  assert.equal(JSON.stringify(result).includes('confirmation'), false);
});

test('D32-04: la auditoría de cancelación se publica sin campos internos', async () => {
  const document = saleDoc({
    status: 'cancelled',
    cancellation: {
      userId: OTHER_SELLER,
      at: AT,
      reason: 'Producto defectuoso',
      deltas: [{ productId: PRODUCT, quantity: 2, internalHint: 'no publicar' }],
      requestId: 'req-01JXYZ',
      token: 'no publicar'
    }
  });
  const service = createSaleListingService({ SaleModel: makeModel([document]) });

  const result = await service.list({ page: 1, limit: 20, viewer: ADMIN_VIEWER });

  assert.deepEqual(result.items[0].cancellation, {
    userId: OTHER_SELLER,
    at: ISO,
    reason: 'Producto defectuoso',
    deltas: [{ productId: PRODUCT, quantity: 2 }],
    requestId: 'req-01JXYZ'
  });
  assert.equal(JSON.stringify(result).includes('token'), false);
});

test('D32-05: paginación, orden descendente y página posterior a la última', async () => {
  const model = makeModel([saleDoc(), saleDoc()], { total: 5 });
  const service = createSaleListingService({ SaleModel: model });

  const second = await service.list({ page: 2, limit: 2, viewer: ADMIN_VIEWER });
  assert.equal(second.items.length, 2);
  assert.ok(second.items.every((item) => item.id === ID && item.saleNumber === 'S-000000000001'));
  assert.equal(second.page, 2);
  assert.equal(second.limit, 2);
  assert.equal(second.total, 5);
  assert.equal(second.totalPages, 3);
  assert.equal(model.calls.find[0].skip, 2);
  assert.equal(model.calls.find[0].limit, 2);

  const beyond = await service.list({ page: 4, limit: 2, viewer: ADMIN_VIEWER });
  assert.deepEqual(beyond, { items: [], page: 4, limit: 2, total: 5, totalPages: 3 });
  assert.equal(model.calls.find.length, 1, 'una página posterior no consulta documentos');
});

test('D32-05: total cero produce envelope vacío sin consultar documentos', async () => {
  const model = makeModel([], { total: 0 });
  const service = createSaleListingService({ SaleModel: model });

  assert.deepEqual(await service.list({ page: 1, limit: 20, viewer: ADMIN_VIEWER }), {
    items: [],
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0
  });
  assert.equal(model.calls.find.length, 0);
});

test('D32-06: parámetros internos inválidos fallan con 500 sin exponer detalles', async () => {
  const service = createSaleListingService({ SaleModel: makeModel([]) });

  for (const options of [{ page: 0, limit: 20 }, { page: 1, limit: 101 }, { page: 1.5, limit: 20 }]) {
    await assert.rejects(
      () => service.list(options),
      (error) => error.status === 500 && error.code === 'INTERNAL_ERROR' && error.details.length === 0
    );
  }
});

test('D32-07: el listado es general, pero detalle, ticket y cancelación siguen siendo propietarios', async () => {
  const foreignSeed = saleDoc({ sellerId: OTHER_SELLER });
  const foreignSale = {
    ...foreignSeed,
    toJSON() {
      const { _id, __v, confirmation, idempotencyKey, ...rest } = foreignSeed;
      return { ...rest, id: String(_id) };
    }
  };
  const query = {
    session() { return this; },
    then(resolve, reject) { return Promise.resolve(foreignSale).then(resolve, reject); }
  };
  const readModel = {
    findOne(filter) {
      assert.deepEqual(filter, { _id: ID });
      return query;
    }
  };
  const connection = {
    async startSession() {
      return {
        startTransaction() {},
        async commitTransaction() {},
        async abortTransaction() {},
        async endSession() {}
      };
    }
  };
  const saleQueryService = createSaleCancellationService({
    SaleModel: readModel,
    inventoryService: {},
    connection
  });

  const listing = createSaleListingService({
    SaleModel: makeModel([foreignSale], { total: 1 })
  });
  const list = await listing.list({ page: 1, limit: 20, viewer: ADMIN_VIEWER });
  assert.equal(list.items[0].sellerId, OTHER_SELLER, 'admin conserva el listado general');

  await assert.rejects(
    () => saleQueryService.getById({ saleId: ID, userId: SELLER, role: 'seller' }),
    forbiddenFailure
  );
  const adminDetail = await saleQueryService.getById({ saleId: ID, userId: SELLER, role: 'admin' });
  assert.equal(adminDetail.id, ID);

  let rendered = false;
  const ticketController = createTicketController({
    saleQueryService,
    render: async () => { rendered = true; return Buffer.from('%PDF-1.4\n'); },
    logger: { error() {} }
  });
  const response = { status() { return this; }, set() { return this; }, send() { return this; } };
  await assert.rejects(
    () => ticketController.getTicket({
      params: { id: ID },
      user: { id: SELLER, role: 'seller' },
      id: 'req-d32'
    }, response),
    forbiddenFailure
  );
  assert.equal(rendered, false, 'un ticket ajeno no debe renderizarse');

  await assert.rejects(
    () => saleQueryService.cancel({
      saleId: ID,
      reason: 'x',
      userId: SELLER,
      role: 'seller',
      requestId: 'req-d32'
    }),
    forbiddenFailure
  );
});

test('ADR-038: seller A y seller B solo consultan sus propias ventas', async () => {
  const modelA = makeModel([saleDoc()], { total: 1 });
  const listA = await createSaleListingService({ SaleModel: modelA }).list({
    page: 1,
    limit: 20,
    viewer: SELLER_VIEWER
  });
  assert.equal(listA.total, 1);
  assert.deepEqual(modelA.calls.count, [{ sellerId: SELLER }]);
  assert.deepEqual(modelA.calls.find[0].filter, { sellerId: SELLER });

  const modelB = makeModel([saleDoc({ sellerId: OTHER_SELLER })], { total: 3 });
  const listB = await createSaleListingService({ SaleModel: modelB }).list({
    page: 1,
    limit: 20,
    viewer: OTHER_VIEWER
  });
  assert.equal(listB.total, 3);
  assert.deepEqual(modelB.calls.count, [{ sellerId: OTHER_SELLER }]);
  assert.deepEqual(modelB.calls.find[0].filter, { sellerId: OTHER_SELLER });

  const adminModel = makeModel([saleDoc()], { total: 4 });
  await createSaleListingService({ SaleModel: adminModel }).list({
    page: 1,
    limit: 20,
    viewer: ADMIN_VIEWER
  });
  assert.deepEqual(adminModel.calls.count, [{}]);
  assert.deepEqual(adminModel.calls.find[0].filter, {});
});

test('ADR-038: un seller sin identidad o con rol inválido no consulta ventas', async () => {
  const service = createSaleListingService({ SaleModel: makeModel([]) });
  for (const viewer of [undefined, {}, { role: 'seller' }, { id: SELLER, role: 'viewer' }]) {
    await assert.rejects(
      () => service.list({ page: 1, limit: 20, viewer }),
      (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
    );
  }
});
