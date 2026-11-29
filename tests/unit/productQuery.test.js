import test from 'node:test';
import assert from 'node:assert/strict';

import { buildProductFilter, createProductService } from '../../src/services/productService.js';

const PRODUCT_ID = '507f1f77bcf86cd799439011';
const CATEGORY_ID = '507f1f77bcf86cd799439021';
const SUPPLIER_ID = '507f1f77bcf86cd799439031';

function publicProduct(overrides = {}) {
  const data = {
    _id: PRODUCT_ID,
    name: 'Leche entera',
    barcode: 'ABC-123',
    barcodeNormalized: 'ABC-123',
    isActive: true,
    version: 3,
    pendingOrderGuardRevision: 2,
    ...overrides
  };
  return {
    ...data,
    toJSON() {
      const { _id, barcodeNormalized, pendingOrderGuardRevision, ...visible } = data;
      return { ...visible, id: _id };
    }
  };
}

function chainable(value, log, key) {
  const query = {
    sort(value_) {
      log.push({ key, method: 'sort', value: value_ });
      return query;
    },
    skip(value_) {
      log.push({ key, method: 'skip', value: value_ });
      return query;
    },
    limit(value_) {
      log.push({ key, method: 'limit', value: value_ });
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
  return query;
}

function makeQueryService({ byId = null, byBarcode = null, items = [], total = 0 } = {}) {
  const calls = { byId: [], byBarcode: [], count: [], find: [], writes: [] };
  const queryCalls = [];
  const ProductModel = {
    findById(id) {
      calls.byId.push(id);
      let query = {
        then(resolve, reject) {
          return Promise.resolve(byId).then(resolve, reject);
        }
      };
      query = Object.assign(query, {
        session() {
          calls.writes.push('session');
          return query;
        }
      });
      return query;
    },
    findOne(filter) {
      calls.byBarcode.push(filter);
      return {
        then(resolve, reject) {
          return Promise.resolve(byBarcode).then(resolve, reject);
        }
      };
    },
    countDocuments(filter) {
      calls.count.push(filter);
      return {
        then(resolve, reject) {
          return Promise.resolve(total).then(resolve, reject);
        }
      };
    },
    find(filter) {
      calls.find.push(filter);
      return chainable(items, queryCalls, 'find');
    },
    updateOne() {
      calls.writes.push('updateOne');
    }
  };

  const service = createProductService({
    ProductModel,
    CategoryModel: { updateOne: () => { calls.writes.push('categoryUpdate'); } },
    SupplierModel: {},
    connection: { startSession: () => { throw new Error('no se esperaba transacción'); } }
  });

  return { service, calls, queryCalls };
}

test('getById valida ObjectId, devuelve JSON público y responde 404 si falta', async () => {
  const product = publicProduct();
  const { service, calls } = makeQueryService({ byId: product });

  assert.deepEqual(await service.getById(PRODUCT_ID), {
    name: 'Leche entera',
    barcode: 'ABC-123',
    isActive: true,
    version: 3,
    id: PRODUCT_ID
  });
  assert.deepEqual(calls.byId, [PRODUCT_ID]);
  assert.equal('barcodeNormalized' in (await service.getById(PRODUCT_ID)), false);

  await assert.rejects(service.getById('no-valido'), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.details[0].field, 'id');
    return true;
  });

  const missing = makeQueryService();
  await assert.rejects(missing.service.getById(PRODUCT_ID), (error) => {
    assert.equal(error.status, 404);
    return true;
  });
});

test('getByBarcode normaliza, busca en activos e inactivos y rechaza formato inválido', async () => {
  const inactive = publicProduct({ isActive: false });
  const { service, calls } = makeQueryService({ byBarcode: inactive });

  assert.equal((await service.getByBarcode('  abc-123  ')).isActive, false);
  assert.deepEqual(calls.byBarcode, [{ barcodeNormalized: 'ABC-123' }]);

  await assert.rejects(service.getByBarcode('AB CD'), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.details[0].field, 'barcode');
    return true;
  });

  const missing = makeQueryService();
  await assert.rejects(missing.service.getByBarcode('NO-EXISTE'), (error) => {
    assert.equal(error.status, 404);
    return true;
  });
});

test('list construye filtro AND, ordena por createdAt/_id y pagina', async () => {
  const { service, calls, queryCalls } = makeQueryService({
    items: [publicProduct({ isActive: false })],
    total: 45
  });

  const result = await service.list({
    page: 2,
    limit: 20,
    categoryId: CATEGORY_ID,
    supplierId: SUPPLIER_ID,
    isActive: false,
    q: undefined
  });

  assert.deepEqual(result, {
    items: [{
      name: 'Leche entera',
      barcode: 'ABC-123',
      isActive: false,
      version: 3,
      id: PRODUCT_ID
    }],
    page: 2,
    limit: 20,
    total: 45,
    totalPages: 3
  });
  assert.deepEqual(calls.count[0], {
    categoryId: CATEGORY_ID,
    suppliers: SUPPLIER_ID,
    isActive: false
  });
  assert.deepEqual(calls.find[0], calls.count[0]);
  assert.deepEqual(calls.find, calls.count);
  assert.deepEqual(calls.find.length, 1);
  assert.deepEqual(calls.find[0], {
    categoryId: CATEGORY_ID,
    suppliers: SUPPLIER_ID,
    isActive: false
  });
  assert.equal(queryCalls.filter((call) => call.method === 'sort')[0].value.createdAt, -1);
  assert.equal(queryCalls.filter((call) => call.method === 'sort')[0].value._id, -1);
  assert.equal(queryCalls.filter((call) => call.method === 'skip')[0].value, 20);
  assert.equal(queryCalls.filter((call) => call.method === 'limit')[0].value, 20);
  assert.deepEqual(calls.writes, []);
});

test('search aplica q solo sobre name con regex escapada e insensible a mayúsculas', async () => {
  const { service, calls } = makeQueryService({ items: [], total: 0 });

  const result = await service.search({ page: 1, limit: 10, q: 'a.b*c' });

  assert.deepEqual(result, { items: [], page: 1, limit: 10, total: 0, totalPages: 0 });
  assert.deepEqual(calls.count[0], {
    name: { $regex: 'a\\.b\\*c', $options: 'i' }
  });
  assert.deepEqual(calls.writes, []);
});

test('buildProductFilter ancla y escapa el prefijo de barcode', () => {
  assert.deepEqual(buildProductFilter({ barcode: 'ab-1' }), {
    barcodeNormalized: { $regex: '^ab-1' }
  });
  assert.deepEqual(buildProductFilter({ barcode: 'a.b*c' }), {
    barcodeNormalized: { $regex: '^a\\.b\\*c' }
  });
});

test('searchByBarcode usa prefijo normalizado, envelope completo y paginación sin escrituras', async () => {
  const { service, calls, queryCalls } = makeQueryService({
    items: [publicProduct()],
    total: 250
  });

  const result = await service.searchByBarcode({
    page: 2,
    limit: 100,
    barcode: ' ab-1 ',
    isActive: false
  });

  assert.equal(result.page, 2);
  assert.equal(result.limit, 100);
  assert.equal(result.total, 250);
  assert.equal(result.totalPages, 3);
  assert.equal(result.items.length, 1);
  assert.deepEqual(calls.count[0], {
    isActive: false,
    barcodeNormalized: { $regex: '^AB-1' }
  });
  assert.deepEqual(calls.find[0], calls.count[0]);
  assert.deepEqual(queryCalls.filter((call) => call.method === 'skip').map((call) => call.value), [100]);
  assert.deepEqual(calls.writes, []);
});

test('searchByBarcode rechaza un código inválido sin consultar ni escribir', async () => {
  const { service, calls } = makeQueryService();

  await assert.rejects(service.searchByBarcode({ barcode: 'AB CD' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.details[0].field, 'barcode');
    return true;
  });
  assert.deepEqual(calls.count, []);
  assert.deepEqual(calls.find, []);
  assert.deepEqual(calls.writes, []);
});

test('página posterior y filtros sin coincidencias devuelven envelope vacío', async () => {
  const { service } = makeQueryService({ items: [], total: 0 });

  assert.deepEqual(await service.list({ page: 9, limit: 10 }), {
    items: [],
    page: 9,
    limit: 10,
    total: 0,
    totalPages: 0
  });
});

test('página dentro de rango con limit 100 calcula un skip seguro', async () => {
  const { service, queryCalls } = makeQueryService({ items: [publicProduct()], total: 250 });

  const result = await service.list({ page: 2, limit: 100 });

  assert.equal(result.items.length, 1);
  assert.equal(result.totalPages, 3);
  assert.deepEqual(
    queryCalls.filter((call) => call.method === 'skip').map((call) => call.value),
    [100]
  );
});

test('páginas válidas fuera de rango no calculan skip inseguro ni consultan documentos', async () => {
  const cases = [
    { page: 1, limit: 20, total: 0 },
    { page: 9, limit: 10, total: 0 },
    { page: 99, limit: 10, total: 4 },
    { page: Number.MAX_SAFE_INTEGER, limit: 100, total: 0 },
    { page: Number.MAX_SAFE_INTEGER, limit: 100, total: 4 },
    { page: Number.MAX_SAFE_INTEGER, limit: 1, total: 4 }
  ];

  for (const { page, limit, total } of cases) {
    const { service, calls, queryCalls } = makeQueryService({ items: [], total });
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    assert.deepEqual(await service.list({ page, limit }), {
      items: [],
      page,
      limit,
      total,
      totalPages
    });
    assert.deepEqual(calls.find, []);
    assert.deepEqual(calls.writes, []);
    assert.deepEqual(queryCalls, []);
  }
});
