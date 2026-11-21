import test from 'node:test';
import assert from 'node:assert/strict';

import { createSupplierService } from '../../src/services/supplier.service.js';

const ID = '507f1f77bcf86cd799439011';

function thenable(value) {
  return {
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function fakeModel({ doc = { _id: ID, businessName: 'Norte', isActive: true }, total = 0, items = [] } = {}) {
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
      return Promise.resolve(items).then(resolve, reject);
    }
  };

  return {
    calls,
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

test('traduce el duplicado de CUIT a 409 con detalle de cuit', async () => {
  const model = fakeModel();
  const service = createSupplierService({ SupplierModel: model });

  await assertError(service.create({ businessName: 'Norte', forceDuplicate: true }), 409, 'CONFLICT', 'cuit');
});

test('valida id, distinguish 400 y 404 y conserva el objeto en baja/reactivación', async () => {
  const service = createSupplierService({ SupplierModel: fakeModel() });

  await assertError(service.getById('invalido'), 400, 'VALIDATION_ERROR', 'id');

  const missing = createSupplierService({ SupplierModel: fakeModel({ doc: null }) });
  await assertError(missing.getById(ID), 404, 'NOT_FOUND');
  await assertError(missing.setStatus(ID, false), 404, 'NOT_FOUND');

  const model = fakeModel();
  const present = createSupplierService({ SupplierModel: model });
  const deactivated = await present.setStatus(ID, false);
  assert.equal(deactivated.isActive, false);
  assert.equal(deactivated._id, ID);
  assert.equal(model.calls.updates[0].changes.isActive, false);
});

test('limpiar el CUIT usa $unset en lugar de escribir undefined', async () => {
  const model = fakeModel();
  const service = createSupplierService({ SupplierModel: model });

  await service.update(ID, { cuit: undefined });
  assert.deepEqual(model.calls.updates[0].changes, { $unset: { cuit: '' } });

  await service.update(ID, { phone: '3815551234' });
  assert.deepEqual(model.calls.updates[1].changes, { phone: '3815551234' });
});

test('el listado busca por razón social y CUIT con orden estable', async () => {
  const model = fakeModel({ total: 4, items: [{ _id: ID }] });
  const service = createSupplierService({ SupplierModel: model });

  const result = await service.list({ page: 2, limit: 2, isActive: false, q: '20-12' });
  assert.equal(result.total, 4);
  assert.equal(result.totalPages, 2);
  assert.equal(result.page, 2);
  assert.deepEqual(model.calls.countFilters[0], {
    isActive: false,
    $or: [
      { businessName: { $regex: '20-12', $options: 'i' } },
      { cuit: { $regex: '20-12', $options: 'i' } }
    ]
  });
  assert.deepEqual(model.calls.sorts[0], { createdAt: -1, _id: 1 });
  assert.equal(model.calls.skips[0], 2);
});
