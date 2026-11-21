import test from 'node:test';
import assert from 'node:assert/strict';

import { createCategoryService } from '../../src/services/category.service.js';
import { PRODUCT_QUERY_UNAVAILABLE } from '../../src/services/activeProductQuery.js';

const ID = '507f1f77bcf86cd799439011';

function thenable(value) {
  return {
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function fakeModel({ doc = { _id: ID, name: 'Bebidas', isActive: true }, total = 0, items = [] } = {}) {
  const calls = {
    creates: [],
    byId: [],
    updates: [],
    countFilters: [],
    findFilters: [],
    sorts: [],
    skips: [],
    limits: []
  };
  let queryItems = items;

  const query = {
    sort(value) {
      calls.sorts.push(value);
      return this;
    },
    skip(value) {
      calls.skips.push(value);
      return this;
    },
    limit(value) {
      calls.limits.push(value);
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(queryItems).then(resolve, reject);
    }
  };

  const model = {
    calls,
    setItems(value) {
      queryItems = value;
    },
    create(data) {
      calls.creates.push(data);
      if (data.forceDuplicate) {
        const error = new Error('duplicate');
        error.code = 11000;
        throw error;
      }
      return Promise.resolve(data);
    },
    findById(id) {
      calls.byId.push(id);
      return thenable(doc);
    },
    findByIdAndUpdate(id, changes, options) {
      calls.updates.push({ id, changes, options });
      return thenable(doc === null ? null : { ...doc, ...changes });
    },
    countDocuments(filter) {
      calls.countFilters.push(filter);
      return thenable(total);
    },
    find(filter) {
      calls.findFilters.push(filter);
      return query;
    }
  };

  return model;
}

function assertError(promise, status, code, field) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    if (field) {
      assert.equal(error.details[0].field, field);
    }
    return true;
  });
}

test('traduce el duplicado de categoría a 409 con detalle de name', async () => {
  const model = fakeModel();
  const service = createCategoryService({ CategoryModel: model });

  await assertError(service.create({ name: 'Bebidas', forceDuplicate: true }), 409, 'CONFLICT', 'name');
});

test('valida el formato del id y distingue 400 de 404', async () => {
  const missingModel = fakeModel({ doc: null });
  const service = createCategoryService({ CategoryModel: missingModel });

  await assertError(service.getById('no-es-objectid'), 400, 'VALIDATION_ERROR', 'id');
  assert.equal(missingModel.calls.byId.length, 0);
  await assertError(service.getById(ID), 404, 'NOT_FOUND');
  await assertError(service.update(ID, { name: 'Bebidas' }), 404, 'NOT_FOUND');
});

test('el doble true impide la desactivación sin escribir', async () => {
  const model = fakeModel();
  let queries = 0;
  const service = createCategoryService({
    CategoryModel: model,
    hasActiveProducts: async () => {
      queries += 1;
      return true;
    }
  });

  await assertError(service.setStatus(ID, false), 409, 'CONFLICT', 'isActive');
  assert.equal(queries, 1);
  assert.equal(model.calls.updates.length, 0);
});

test('el doble false permite la desactivación y la reactivación', async () => {
  const model = fakeModel();
  const service = createCategoryService({ CategoryModel: model, hasActiveProducts: async () => false });

  const deactivated = await service.setStatus(ID, false);
  assert.equal(deactivated.isActive, false);
  assert.deepEqual(model.calls.updates[0].changes, { isActive: false });

  const reactivated = await service.setStatus(ID, true);
  assert.equal(reactivated.isActive, true);
  assert.equal(model.calls.updates.length, 2);
});

test('sin adaptador o con resultado unavailable la desactivación se rechaza sin escribir', async () => {
  for (const candidate of [undefined, async () => PRODUCT_QUERY_UNAVAILABLE, async () => 'otro', async () => {
    throw new Error('adapter caído');
  }]) {
    const model = fakeModel();
    const service = createCategoryService({ CategoryModel: model, hasActiveProducts: candidate });

    await assert.rejects(service.setStatus(ID, false), (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'CONFLICT');
      assert.equal(error.message, 'Verificación de productos activos no disponible');
      assert.deepEqual(error.details, [
        { field: 'isActive', message: 'Verificación de productos activos no disponible' }
      ]);
      return true;
    });
    assert.equal(model.calls.updates.length, 0);
  }
});

test('el listado aplica filtros, búsqueda escapada, orden estable y paginación', async () => {
  const model = fakeModel({ total: 7 });
  model.setItems([{ _id: ID, name: 'Bebidas' }]);
  const service = createCategoryService({ CategoryModel: model });

  const result = await service.list({});
  assert.deepEqual(result, {
    items: [{ _id: ID, name: 'Bebidas' }],
    page: 1,
    limit: 20,
    total: 7,
    totalPages: 1
  });
  assert.deepEqual(model.calls.countFilters.at(-1), {});
  assert.deepEqual(model.calls.sorts.at(-1), { createdAt: -1, _id: 1 });
  assert.deepEqual(model.calls.skips.at(-1), 0);
  assert.deepEqual(model.calls.limits.at(-1), 20);

  await service.list({ page: 3, limit: 2, isActive: true, q: 'a.b' });
  assert.deepEqual(model.calls.countFilters.at(-1), {
    isActive: true,
    name: { $regex: 'a\\.b', $options: 'i' }
  });
  assert.deepEqual(model.calls.skips.at(-1), 4);
  assert.deepEqual(model.calls.limits.at(-1), 2);

  const emptyModel = fakeModel({ total: 0 });
  const emptyService = createCategoryService({ CategoryModel: emptyModel });
  assert.equal((await emptyService.list({})).totalPages, 0);
});
