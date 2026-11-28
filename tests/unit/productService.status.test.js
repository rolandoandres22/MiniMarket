import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORY_ID,
  PRODUCT_ID,
  SUPPLIER_ID,
  defaultCategories,
  defaultSuppliers,
  guardWrites,
  makeProductService,
  transientWriteConflict,
  validProduct
} from '../helpers/productServiceDoubles.js';

function assertHttpError(promise, status, code, field, forbiddenText) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    if (field) {
      assert.ok(error.details.some((detail) => detail.field === field));
    }
    if (forbiddenText) {
      assert.equal(
        JSON.stringify({ message: error.message, details: error.details, stack: error.stack }).includes(
          forbiddenText
        ),
        false,
        'el error interno del adaptador no debe filtrarse'
      );
    }
    return true;
  });
}

test('desactivación efectiva consulta el puerto con la sesión y transición sin guard de categoría', async () => {
  const portCalls = [];
  const { service, ProductModel, CategoryModel } = makeProductService({
    hasPendingOrders: async (productId, context) => {
      portCalls.push({ productId, context });
      return false;
    }
  });

  await service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false });

  assert.equal(portCalls.length, 1);
  assert.equal(portCalls[0].productId, PRODUCT_ID);
  assert.ok(portCalls[0].context.session);
  assert.equal(ProductModel.calls.updates.length, 1);
  const write = ProductModel.calls.updates[0].update;
  assert.equal(write.$set.isActive, false);
  assert.equal(write.$inc.version, 1);
  assert.deepEqual(Object.keys(write.$inc), ['version']);
  assert.equal('pendingOrderGuardRevision' in write.$set, false);
  assert.equal('pendingOrderGuardRevision' in write.$inc, false);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('true, unavailable, excepción y resultado inesperado bloquean sin escribir', async () => {
  const internalText = 'ERROR_INTERNO_ADAPTADOR_110';
  const blockers = [
    { query: async () => true },
    { query: async () => 'unavailable' },
    {
      query: async () => {
        throw new Error(internalText);
      },
      forbiddenText: internalText
    },
    { query: async () => 'otro' }
  ];

  for (const { query, forbiddenText } of blockers) {
    const { service, ProductModel, CategoryModel } = makeProductService({ hasPendingOrders: query });
    await assertHttpError(
      service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
      409,
      'CONFLICT',
      'isActive',
      forbiddenText
    );
    assert.equal(ProductModel.calls.updates.length, 0);
    assert.equal(guardWrites(CategoryModel).length, 0);
  }
});

test('sin adaptador explícito el puerto por defecto bloquea la desactivación', async () => {
  const { service, ProductModel } = makeProductService();

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    409,
    'CONFLICT',
    'isActive'
  );
  assert.equal(ProductModel.calls.updates.length, 0);
});

test('no-op sobre producto activo no consulta pedidos ni escribe versión o timestamp', async () => {
  let portCalls = 0;
  const { service, ProductModel, CategoryModel } = makeProductService({
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    }
  });

  await service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true });

  assert.equal(portCalls, 0);
  assert.equal(ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('no-op sobre producto inactivo tampoco consulta pedidos ni escribe', async () => {
  let portCalls = 0;
  const { service, ProductModel, CategoryModel } = makeProductService({
    product: validProduct({ isActive: false }),
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    }
  });

  await service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false });

  assert.equal(portCalls, 0);
  assert.equal(ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('reactivación con principal inactivo se permite sin reemplazo automático', async () => {
  const suppliers = defaultSuppliers();
  suppliers.get(SUPPLIER_ID).isActive = false;
  let portCalls = 0;
  const { service, ProductModel } = makeProductService({
    product: validProduct({ isActive: false }),
    suppliers,
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    }
  });

  await service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true });

  assert.equal(portCalls, 0);
  assert.equal(ProductModel.calls.updates[0].update.$set.primarySupplier, undefined);
  assert.equal(ProductModel.calls.updates[0].update.$set.isActive, true);
});

test('activación válida escribe Category antes que Product y no consulta pedidos', async () => {
  let portCalls = 0;
  const { service, ProductModel, CategoryModel } = makeProductService({
    product: validProduct({ isActive: false }),
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    }
  });

  await service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true });

  assert.equal(portCalls, 0);
  const guard = guardWrites(CategoryModel)[0];
  assert.deepEqual(guard.filter, { _id: CATEGORY_ID });
  assert.equal(guard.options.timestamps, false);
  assert.equal(ProductModel.calls.updates[0].update.$set.isActive, true);
  assert.equal(ProductModel.calls.updates[0].update.$inc.version, 1);
});

test('reactivación con categoría inactiva devuelve 409 con detalle categoryId', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({
    categories,
    product: validProduct({ isActive: false })
  });

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true }),
    409,
    'CONFLICT',
    'categoryId'
  );
  assert.equal(ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('/status rechaza stock, minStock, versión ausente y versión obsoleta sin consultar el puerto', async () => {
  let portCalls = 0;
  const { service, ProductModel } = makeProductService({
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    }
  });

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false, stock: 5 }),
    400,
    'VALIDATION_ERROR',
    'stock'
  );
  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false, minStock: 1 }),
    400,
    'VALIDATION_ERROR',
    'minStock'
  );
  await assertHttpError(
    service.setStatus(PRODUCT_ID, { isActive: false }),
    400,
    'VALIDATION_ERROR',
    'expectedVersion'
  );
  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 2, isActive: false }),
    409,
    'CONFLICT',
    'expectedVersion'
  );
  assert.equal(portCalls, 0);
  assert.equal(ProductModel.calls.updates.length, 0);
});

test('WriteConflict confirmado agotado se traduce a 409', async () => {
  const { service, state } = makeProductService({
    hasPendingOrders: async () => false,
    onCommit: () => {
      throw transientWriteConflict();
    }
  });

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    409,
    'CONFLICT'
  );
  assert.ok(state.commits >= 1);
});
