import test from 'node:test';
import assert from 'node:assert/strict';

import { createPendingOrderQuery } from '../../src/services/pendingOrderAdapter.js';
import { createServices } from '../../src/services/index.js';
import {
  createConnection,
  makeProductService,
  thenable
} from '../helpers/productServiceDoubles.js';

const PRODUCT_ID = '507f1f77bcf86cd799439201';
const SERVICE_PRODUCT_ID = '507f1f77bcf86cd799439011';
const SESSION = { id: 'session' };
const UNAVAILABLE = 'unavailable';

function queryResult(value, options = {}) {
  const {
    fail = false,
    sessionThrows = false,
    sessionReturnsUndefined = false,
    withoutSession = false,
    withoutLimit = false,
    withoutLean = false
  } = options;

  const query = {
    sessions: [],
    limitCalls: [],
    leanCalls: 0,
    session(session) {
      query.sessions.push(session);
      if (sessionThrows) throw new Error('fallo al aplicar sesión');
      if (sessionReturnsUndefined) return undefined;
      return query;
    },
    limit(count) {
      query.limitCalls.push(count);
      return query;
    },
    lean() {
      query.leanCalls += 1;
      if (fail) return Promise.reject(new Error('fallo de base de datos'));
      return Promise.resolve(value);
    }
  };

  if (withoutSession) delete query.session;
  if (withoutLimit) delete query.limit;
  if (withoutLean) delete query.lean;
  return query;
}

test('P4-23: el adaptador consulta solo pending por productId con sesión y limit(1)', async () => {
  const query = queryResult([{ _id: 'order' }]);
  const calls = [];
  const model = {
    find(filter) {
      calls.push(filter);
      return query;
    }
  };
  const hasPendingOrders = createPendingOrderQuery(model);

  assert.equal(await hasPendingOrders(PRODUCT_ID, { session: SESSION }), true);
  assert.deepEqual(calls, [{ status: 'pending', 'items.productId': PRODUCT_ID }]);
  assert.deepEqual(query.limitCalls, [1]);
  assert.deepEqual(query.sessions, [SESSION]);
});

test('P4-23: una consulta válida sin resultados devuelve false', async () => {
  const model = { find: () => queryResult([]) };
  assert.equal(await createPendingOrderQuery(model)(PRODUCT_ID), false);
});

test('P4-24/25: un fallo de consulta conserva unavailable, nunca false', async () => {
  const model = { find: () => queryResult(null, { fail: true }) };
  assert.equal(await createPendingOrderQuery(model)(PRODUCT_ID), UNAVAILABLE);
});

test('P4-24: un resultado inesperado conserva unavailable', async () => {
  const model = { find: () => queryResult('inesperado') };
  assert.equal(await createPendingOrderQuery(model)(PRODUCT_ID), UNAVAILABLE);
});

test('P4-25: un identificador inválido no consulta y conserva unavailable', async () => {
  let called = false;
  const model = {
    find() {
      called = true;
      return queryResult([]);
    }
  };
  assert.equal(await createPendingOrderQuery(model)('no-es-object-id'), UNAVAILABLE);
  assert.equal(called, false);
});

test('P4-AUD-01: arreglo vacío de una consulta concluida devuelve false', async () => {
  const query = queryResult([]);
  const result = await createPendingOrderQuery({ find: () => query })(PRODUCT_ID);
  assert.equal(result, false);
  assert.equal(query.leanCalls, 1);
});

test('P4-AUD-02: un pedido pendiente devuelve true', async () => {
  const result = await createPendingOrderQuery({
    find: () => queryResult([{ _id: 'order' }])
  })(PRODUCT_ID);
  assert.equal(result, true);
});

test('P4-AUD-03: varios pedidos devuelven true y respetan limit(1)', async () => {
  const query = queryResult([{ _id: 'a' }, { _id: 'b' }]);
  const result = await createPendingOrderQuery({ find: () => query })(PRODUCT_ID);
  assert.equal(result, true);
  assert.deepEqual(query.limitCalls, [1]);
});

test('P4-AUD-04/05: null y undefined son unavailable, no ausencia de pedidos', async () => {
  for (const value of [null, undefined]) {
    const query = queryResult(value);
    assert.equal(
      await createPendingOrderQuery({ find: () => query })(PRODUCT_ID),
      UNAVAILABLE
    );
    assert.equal(query.leanCalls, 1);
  }
});

test('P4-AUD-06: una cadena inesperada es unavailable', async () => {
  assert.equal(
    await createPendingOrderQuery({ find: () => queryResult('pendiente') })(PRODUCT_ID),
    UNAVAILABLE
  );
});

test('P4-AUD-07: un objeto inesperado es unavailable', async () => {
  assert.equal(
    await createPendingOrderQuery({
      find: () => queryResult({ length: 1, status: 'pending' })
    })(PRODUCT_ID),
    UNAVAILABLE
  );
});

test('P4-AUD-08: un rechazo de Promise es unavailable', async () => {
  assert.equal(
    await createPendingOrderQuery({ find: () => queryResult([], { fail: true }) })(PRODUCT_ID),
    UNAVAILABLE
  );
});

test('P4-AUD-09: una excepción sincrónica es unavailable', async () => {
  const model = {
    find() {
      throw new Error('fallo sincrónico de MongoDB');
    }
  };
  assert.equal(await createPendingOrderQuery(model)(PRODUCT_ID), UNAVAILABLE);
});

test('P4-AUD-10: un ObjectId inválido es unavailable sin consultar', async () => {
  let called = false;
  const model = {
    find() {
      called = true;
      return queryResult([]);
    }
  };
  assert.equal(await createPendingOrderQuery(model)('id-invalido'), UNAVAILABLE);
  assert.equal(called, false);
});

test('P4-AUD-11: modelo, find, limit o lean ausentes son unavailable', async () => {
  assert.equal(await createPendingOrderQuery()(PRODUCT_ID), UNAVAILABLE);
  assert.equal(await createPendingOrderQuery({})(PRODUCT_ID), UNAVAILABLE);
  assert.equal(
    await createPendingOrderQuery({ find: () => queryResult([], { withoutLimit: true }) })(PRODUCT_ID),
    UNAVAILABLE
  );

  const withoutLean = queryResult([], { withoutLean: true });
  assert.equal(
    await createPendingOrderQuery({ find: () => withoutLean })(PRODUCT_ID),
    UNAVAILABLE
  );
  assert.equal(withoutLean.limitCalls.length, 1);
});

test('P4-AUD-12: consulta válida con sesión asocia esa misma sesión', async () => {
  const query = queryResult([]);
  const result = await createPendingOrderQuery({ find: () => query })(
    PRODUCT_ID,
    { session: SESSION }
  );
  assert.equal(result, false);
  assert.deepEqual(query.sessions, [SESSION]);
  assert.deepEqual(query.limitCalls, [1]);
  assert.equal(query.leanCalls, 1);
});

test('P4-AUD-13: consulta válida sin sesión no intenta asociar ninguna', async () => {
  const query = queryResult([{ _id: 'order' }]);
  const result = await createPendingOrderQuery({ find: () => query })(PRODUCT_ID);
  assert.equal(result, true);
  assert.deepEqual(query.sessions, []);
  assert.deepEqual(query.limitCalls, [1]);
});

test('P4-AUD-14: sesión proporcionada sin método session es unavailable sin ejecutar', async () => {
  const query = queryResult([], { withoutSession: true });
  assert.equal(
    await createPendingOrderQuery({ find: () => query })(PRODUCT_ID, { session: SESSION }),
    UNAVAILABLE
  );
  assert.equal(query.leanCalls, 0);
});

test('P4-AUD-15: fallo al aplicar la sesión es unavailable sin ejecutar', async () => {
  for (const options of [{ sessionThrows: true }, { sessionReturnsUndefined: true }]) {
    const query = queryResult([], options);
    assert.equal(
      await createPendingOrderQuery({ find: () => query })(PRODUCT_ID, { session: SESSION }),
      UNAVAILABLE
    );
    assert.equal(query.leanCalls, 0);
  }
});

test('P4-AUD-16: la comprobación no escribe ni gestiona la transacción', async () => {
  const writes = [];
  const session = {
    startTransaction: () => writes.push('session.startTransaction'),
    commitTransaction: () => writes.push('session.commitTransaction'),
    abortTransaction: () => writes.push('session.abortTransaction')
  };
  const query = queryResult([]);
  for (const name of ['save', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'bulkWrite']) {
    query[name] = () => {
      writes.push(`query.${name}`);
      return query;
    };
  }
  const model = {
    find: () => query,
    create: () => writes.push('model.create'),
    updateOne: () => writes.push('model.updateOne'),
    findOneAndUpdate: () => writes.push('model.findOneAndUpdate'),
    deleteOne: () => writes.push('model.deleteOne'),
    bulkWrite: () => writes.push('model.bulkWrite')
  };

  assert.equal(await createPendingOrderQuery(model)(PRODUCT_ID, { session }), false);
  assert.deepEqual(writes, []);
  assert.deepEqual(query.sessions, [session]);
});

test('P4-AUD-17: unavailable del adaptador real produce fail-closed en productService', async () => {
  const invalidModels = [
    { find: () => queryResult(null) },
    { find: () => queryResult([], { fail: true }) }
  ];

  for (const PurchaseOrderModel of invalidModels) {
    const { service, ProductModel } = makeProductService({
      hasPendingOrders: createPendingOrderQuery(PurchaseOrderModel)
    });

    await assert.rejects(
      () => service.setStatus(SERVICE_PRODUCT_ID, { expectedVersion: 1, isActive: false }),
      (error) =>
        error.status === 409 &&
        error.code === 'CONFLICT' &&
        /no disponible/i.test(error.message)
    );
    assert.equal(ProductModel.calls.updates.length, 0);
  }
});

test('P4-AUD-18: un adaptador explícito conserva prioridad sobre el adaptador real', async () => {
  let realFindCalls = 0;
  const explicitCalls = [];
  const explicitPending = async (productId, context) => {
    explicitCalls.push({ productId, context });
    return false;
  };
  const { connection } = createConnection();

  const services = createServices({
    connection,
    jwtSecret: 'secreto-de-prueba',
    hasPendingOrders: explicitPending,
    models: {
      ProductModel: { countDocuments: () => thenable(0) },
      CategoryModel: { updateOne() {} },
      SupplierModel: { findById() {} },
      UserModel: {},
      SessionModel: {},
      AdminIntegrityModel: {},
      StockMovementModel: {
        create: async () => [],
        find: () => ({
          sort() { return this; },
          skip() { return this; },
          limit() { return this; },
          then(resolve) { resolve([]); }
        }),
        countDocuments: async () => 0
      },
      IdempotencyRecordModel: {
        create: async () => [],
        updateOne: async () => ({ matchedCount: 1 }),
        findOne: () => ({
          session() { return this; },
          then(resolve) { resolve(null); }
        })
      },
      PurchaseOrderModel: {
        find() {
          realFindCalls += 1;
          throw new Error('el adaptador real no debe consultarse');
        }
      }
    }
  });

  assert.equal(services.hasPendingOrders, explicitPending);
  assert.equal(
    await services.hasPendingOrders(PRODUCT_ID, { session: SESSION }),
    false
  );
  assert.deepEqual(explicitCalls, [{ productId: PRODUCT_ID, context: { session: SESSION } }]);
  assert.equal(realFindCalls, 0);
});
