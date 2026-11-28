import test from 'node:test';
import assert from 'node:assert/strict';

import { withTransaction } from '../../src/utils/transaction.js';
import { validationError } from '../../src/utils/httpError.js';
import {
  PRODUCT_ID,
  createConnection,
  defaultCategories,
  guardWrites,
  makeProductService,
  transientWriteConflict,
  validProduct
} from '../helpers/productServiceDoubles.js';

function transientInfrastructureError() {
  return Object.assign(new Error('TransientTransactionError de infraestructura'), {
    code: 7,
    errorLabels: ['TransientTransactionError']
  });
}

test('reintento relee versión y versión obsoleta aborta sin segundo write', async () => {
  let firstCommit = true;
  const { service, ProductModel, state, setProduct } = makeProductService({
    hasPendingOrders: async () => false,
    onCommit: () => {
      if (firstCommit) {
        firstCommit = false;
        setProduct(validProduct({ version: 2 }));
        throw transientWriteConflict();
      }
    }
  });

  await assert.rejects(
    () => service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'CONFLICT');
      return true;
    }
  );

  assert.equal(ProductModel.calls.updates.length, 1);
  assert.equal(state.commits, 1, 'el segundo intento aborta antes de confirmar');
});

test('D7 #126: puerto false y validación posterior abortan sin escrituras parciales', async () => {
  const original = validProduct({ version: 1, pendingOrderGuardRevision: 3 });
  const before = {
    isActive: original.isActive,
    version: original.version,
    updatedAt: original.updatedAt.toISOString(),
    guard: original.pendingOrderGuardRevision
  };
  let portCalls = 0;
  const { service, ProductModel, state } = makeProductService({
    product: original,
    hasPendingOrders: async () => {
      portCalls += 1;
      return false;
    },
    onCommit: () => {
      throw validationError([{ field: 'isActive', message: 'validación simulada posterior al puerto' }]);
    }
  });

  await assert.rejects(
    () => service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    (error) => error.status === 400 && error.code === 'VALIDATION_ERROR'
  );

  assert.equal(portCalls, 1, 'el puerto devolvió false antes de la validación fallida');
  assert.equal(state.commits, 1, 'se intentó confirmar una sola vez, sin reintentos');
  assert.equal(state.aborts, 1, 'el error de validación abortó la transacción');
  assert.equal(ProductModel.calls.updates.length, 1, 'la escritura se intentó dentro de la transacción');
  const [update] = ProductModel.calls.updates.map((call) => call.update);
  assert.equal(update.$set.isActive, false);
  assert.equal(update.$inc.version, 1);
  assert.equal(update.$set.pendingOrderGuardRevision, undefined);
  assert.equal(update.$inc.pendingOrderGuardRevision, undefined);

  const persisted = await ProductModel.findById(PRODUCT_ID);
  assert.equal(persisted.isActive, before.isActive);
  assert.equal(persisted.version, before.version);
  assert.equal(persisted.updatedAt.toISOString(), before.updatedAt);
  assert.equal(persisted.pendingOrderGuardRevision, before.guard);
});

test('reintento vuelve a consultar el puerto y bloquea si aparece un pedido pendiente', async () => {
  let firstCommit = true;
  let pending = false;
  let portCalls = 0;
  const { service, ProductModel, state } = makeProductService({
    hasPendingOrders: async () => {
      portCalls += 1;
      return pending;
    },
    onCommit: () => {
      if (firstCommit) {
        firstCommit = false;
        pending = true;
        throw transientWriteConflict();
      }
    }
  });

  await assert.rejects(
    () => service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    (error) => error.status === 409 && error.code === 'CONFLICT'
  );

  assert.equal(portCalls, 2, 'el puerto se consulta de nuevo en cada reintento');
  assert.equal(ProductModel.calls.updates.length, 1);
  assert.equal(state.commits, 1);
});


test('WriteConflict agotado se traduce a 409; la opción por defecto conserva el error original', async () => {
  const translated = makeProductService({
    hasPendingOrders: async () => false,
    onCommit: () => {
      throw transientWriteConflict();
    }
  });
  await assert.rejects(
    () => translated.service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    (error) => error.status === 409 && error.code === 'CONFLICT'
  );

  const { connection } = createConnection({
    onCommit: () => {
      throw transientWriteConflict();
    }
  });
  await assert.rejects(
    () => withTransaction(connection, async () => 'sin traducción'),
    (error) => error.code === 112 && error.status === undefined
  );
});

test('error transitorio no identificable como WriteConflict conserva 500 del manejo global', async () => {
  const { service, ProductModel } = makeProductService({
    hasPendingOrders: async () => false,
    onCommit: () => {
      throw transientInfrastructureError();
    }
  });

  await assert.rejects(
    () => service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: false }),
    (error) => error.code === 7 && error.status === undefined
  );

  assert.equal(ProductModel.calls.updates[0].update.$inc.version, 1);
});

test('creación respeta el orden transaccional Category → Product', async () => {
  const events = [];
  const { service, CategoryModel, ProductModel } = makeProductService();
  const categoryUpdateOne = CategoryModel.updateOne;
  CategoryModel.updateOne = (...args) => {
    events.push('category');
    return categoryUpdateOne(...args);
  };
  const productSave = ProductModel.prototype.save;
  ProductModel.prototype.save = async function save(...args) {
    events.push('product');
    return productSave.apply(this, args);
  };

  await service.create({
    name: 'Pan',
    barcode: 'PAN1',
    categoryId: [...defaultCategories().keys()][0],
    suppliers: [],
    primarySupplier: null,
    pricingMode: 'MANUAL',
    salePriceCents: 1000
  });

  assert.deepEqual(events, ['category', 'product']);
  assert.equal(guardWrites(CategoryModel).length, 1);
});
