import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPurchaseOrderService
} from '../../src/services/purchaseOrderService.js';
import {
  createPurchaseOrderSuggestionService,
  prepareSuggestionData
} from '../../src/services/purchaseOrderSuggestionService.js';
import { buildReplenishmentSuggestions } from '../../src/utils/purchaseOrderSuggestions.js';

const USER = '507f1f77bcf86cd799439001';
const SUPPLIER = '507f1f77bcf86cd799439101';
const ALT = '507f1f77bcf86cd799439102';
const INACTIVE_SUPPLIER = '507f1f77bcf86cd799439103';
const P1 = '507f1f77bcf86cd799439201';
const P2 = '507f1f77bcf86cd799439202';
const P3 = '507f1f77bcf86cd799439203';
const ORDER_ID = '507f1f77bcf86cd799439301';

function makeQuery(resolveValue, { leanValue = resolveValue } = {}) {
  const query = {
    session() {
      return query;
    },
    lean() {
      return Promise.resolve(leanValue);
    },
    select() {
      return query;
    },
    sort() {
      return query;
    },
    skip() {
      return query;
    },
    limit() {
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(resolveValue).then(resolve, reject);
    }
  };
  return query;
}

function makeConnection() {
  const calls = { sessions: 0, commits: 0, aborts: 0, ends: 0 };
  const session = {
    startTransaction() {},
    commitTransaction() {
      calls.commits += 1;
    },
    abortTransaction() {
      calls.aborts += 1;
    },
    endSession() {
      calls.ends += 1;
    }
  };
  return {
    calls,
    session,
    connection: {
      startSession: async () => {
        calls.sessions += 1;
        return session;
      }
    }
  };
}

function makeCounter({ sequence = 1, incrementError = null } = {}) {
  const calls = [];
  return {
    calls,
    updateOne: async (filter, update, options) => {
      calls.push({ method: 'updateOne', filter, update, options });
      return {};
    },
    findOne: async (filter) => {
      calls.push({ method: 'findOne', filter });
      return { key: filter.key, sequence: 0 };
    },
    findOneAndUpdate: async (filter, update, options) => {
      calls.push({ method: 'findOneAndUpdate', filter, update, options });
      if (incrementError) throw incrementError;
      return { key: filter.key, sequence };
    }
  };
}

function product(id, overrides = {}) {
  return {
    _id: id,
    name: `Producto ${id.slice(-3)}`,
    barcode: `BC-${id.slice(-3)}`,
    stock: 4,
    minStock: 3,
    isActive: true,
    suppliers: [SUPPLIER],
    primarySupplier: SUPPLIER,
    ...overrides
  };
}

function supplier(id, overrides = {}) {
  return {
    _id: id,
    businessName: `Proveedor ${id.slice(-3)}`,
    isActive: true,
    ...overrides
  };
}

function makeSupplierModel(doc = supplier(SUPPLIER)) {
  const calls = [];
  return {
    calls,
    findById: (id) => {
      calls.push(id);
      return makeQuery(doc);
    }
  };
}

function makeProductModel(docs = [product(P1)], { withGuards = false, guardError = null } = {}) {
  const calls = [];
  const model = {
    calls,
    find: (filter) => {
      calls.push(filter);
      return makeQuery(docs);
    }
  };
  if (withGuards) {
    model.updateOne = async (filter, update, options) => {
      calls.push({ method: 'updateOne', filter, update, options });
      if (guardError) throw guardError;
      return { matchedCount: 1, modifiedCount: 1 };
    };
  }
  return model;
}

function makePurchaseOrderModel({
  byId = null,
  list = [],
  saveError = null,
  orderUpdateResult = { matchedCount: 1, modifiedCount: 1 }
} = {}) {
  const calls = { findByIds: [], finds: [], saves: [], updates: [], created: [] };
  let currentById = byId;

  class FakePurchaseOrder {
    constructor(data) {
      Object.assign(this, data);
      this._id = ORDER_ID;
      calls.created.push(this);
    }

    async save(options) {
      calls.saves.push({ order: this, options });
      if (saveError) throw saveError;
    }
  }

  FakePurchaseOrder.findById = (id) => {
    calls.findByIds.push(id);
    return makeQuery(currentById);
  };
  FakePurchaseOrder.find = (filter) => {
    calls.finds.push(filter);
    return makeQuery(list);
  };
  FakePurchaseOrder.updateOne = async (filter, update, options) => {
    calls.updates.push({ filter, update, options });
    if (orderUpdateResult.matchedCount === 1 && currentById) {
      Object.assign(currentById, update.$set ?? {});
      currentById.version = (currentById.version ?? 1) + (update.$inc?.version ?? 0);
    }
    return orderUpdateResult;
  };

  return {
    Model: FakePurchaseOrder,
    calls,
    setById(value) {
      currentById = value;
    }
  };
}

function setup(overrides = {}) {
  const {
    supplierDoc = supplier(SUPPLIER),
    products = [product(P1), product(P2)],
    byId = null,
    list = [],
    sequence = 1,
    saveError = null,
    incrementError = null,
    guards = false,
    guardError = null,
    orderUpdateResult = { matchedCount: 1, modifiedCount: 1 }
  } = overrides;

  const tx = makeConnection();
  const CounterModel = makeCounter({ sequence, incrementError });
  const SupplierModel = makeSupplierModel(supplierDoc);
  const ProductModel = makeProductModel(products, { withGuards: guards, guardError });
  const Orders = makePurchaseOrderModel({ list, saveError, orderUpdateResult });
  if (byId) {
    const { save: _ignoredSave, ...data } = byId;
    Orders.setById(new Orders.Model(data));
  }
  const service = createPurchaseOrderService({
    PurchaseOrderModel: Orders.Model,
    SupplierModel,
    ProductModel,
    CounterModel,
    connection: tx.connection
  });

  return { service, tx, CounterModel, SupplierModel, ProductModel, Orders };
}

function dto(overrides = {}) {
  return {
    supplierId: SUPPLIER,
    items: [{ productId: P1, quantity: 3 }],
    ...overrides
  };
}

function assertError(promise, status, message) {
  return promise.then(
    () => assert.fail(`Se esperaba error ${status}`),
    (error) => {
      assert.equal(error.status ?? 500, status, message);
      return error;
    }
  );
}

test('P3-31/32/33/34: sugerencias preparan stock negativo, pending aparte y advertencias', async () => {
  const products = [
    product(P1, { stock: -3, minStock: 10, primarySupplier: SUPPLIER }),
    product(P2, { stock: 2, minStock: 10, primarySupplier: null, suppliers: [ALT] })
  ];
  const suppliers = [
    supplier(SUPPLIER, { isActive: false }),
    supplier(ALT)
  ];
  const orders = [
    { items: [{ productId: P1, ordered: 5, received: 0 }] },
    { items: [{ productId: P1, ordered: 4, received: 2 }] }
  ];

  const query = {
    ProductModel: { find: () => makeQuery(products) },
    SupplierModel: { find: () => makeQuery(suppliers) },
    PurchaseOrderModel: { find: () => makeQuery(orders) }
  };
  const service = createPurchaseOrderSuggestionService(query);
  const groups = await service.getSuggestions();
  const leche = groups.flatMap((group) => group.items).find((item) => item.productId === P1);
  const pan = groups.flatMap((group) => group.items).find((item) => item.productId === P2);

  assert.equal(leche.faltante, 13);
  assert.equal(leche.stock, -3);
  assert.equal(leche.pendingInOrder, 7);
  assert.equal(pan.faltante, 8);
  assert.equal(pan.pendingInOrder, 0);
  assert.equal(pan.primarySupplierId, null);
  assert.equal(pan.warning, 'Falta la asignación de proveedor principal; seleccione manualmente');
  assert.equal(leche.primarySupplierInactive, true);
  assert.match(leche.warning, /inactivo/i);
  assert.deepEqual(leche.alternativeSuppliers, []);
});

test('P3-36: la consulta de sugerencias solo ejecuta lecturas', async () => {
  const reads = [];
  const writes = ['create', 'insertOne', 'updateOne', 'deleteOne', 'save', 'findOneAndUpdate'];
  const model = (name, result) => {
    const target = { find: () => makeQuery(result) };
    for (const method of writes) {
      target[method] = () => {
        throw new Error(`Escritura inesperada: ${name}.${method}`);
      };
    }
    return new Proxy(target, {
      get(value, property) {
        if (property === 'find') reads.push(name);
        return value[property];
      }
    });
  };

  const service = createPurchaseOrderSuggestionService({
    ProductModel: model('Product', []),
    SupplierModel: model('Supplier', []),
    PurchaseOrderModel: model('PurchaseOrder', [])
  });

  assert.deepEqual(await service.getSuggestions(), []);
  assert.deepEqual(reads, ['Product', 'Supplier', 'PurchaseOrder']);
});

test('P3-35: datos internos inválidos en sugerencias producen 500 controlado', async () => {
  const service = createPurchaseOrderSuggestionService({
    ProductModel: { find: () => makeQuery([product(P1, { stock: '2' })]) },
    SupplierModel: { find: () => makeQuery([supplier(SUPPLIER)]) },
    PurchaseOrderModel: { find: () => makeQuery([]) }
  });

  const error = await assertError(service.getSuggestions(), 500, 'stock inválido');
  assert.equal(error.code, 'INTERNAL_ERROR');
  assert.equal(error.message, 'Datos internos de reposición inválidos');
});

test('P2 reutilizado: pending se acumula por producto sin descontarse del faltante', () => {
  const prepared = prepareSuggestionData({
    products: [product(P1, { stock: 2, minStock: 10 })],
    suppliers: [supplier(SUPPLIER)],
    orders: [
      { items: [{ productId: P1, ordered: 3, received: 0 }] },
      { items: [{ productId: P1, ordered: 4, received: 2 }] }
    ]
  });
  const [group] = buildReplenishmentSuggestions(prepared);

  assert.equal(group.items[0].faltante, 8);
  assert.equal(group.items[0].pendingInOrder, 5);
  assert.equal(group.items[0].stock, 2);
});

test('P3-08/11/18/19/23/37/38: creación válida de draft con número atómico y sin stock', async () => {
  const ctx = setup();
  const order = await ctx.service.create({ dto: dto(), userId: USER });

  assert.equal(order.status, 'draft');
  assert.equal(order.orderNumber, 1);
  assert.equal(order.version, 1);
  assert.equal(order.supplierId, SUPPLIER);
  assert.deepEqual(order.items, [
    { productId: P1, ordered: 3, received: 0, pending: 3 }
  ]);
  assert.equal(Object.hasOwn(order, 'idempotencyKey'), false);
  assert.equal(ctx.Orders.calls.saves.length, 1);
  assert.equal(ctx.tx.calls.commits, 1);
  assert.equal(ctx.tx.calls.aborts, 0);

  const keys = ctx.CounterModel.calls.map((call) => call.filter?.key);
  assert.deepEqual(keys, ['purchaseOrderNumber', 'purchaseOrderNumber', 'purchaseOrderNumber']);
  assert.equal(keys.includes('saleNumber'), false);

  const increment = ctx.CounterModel.calls.find((call) => call.method === 'findOneAndUpdate');
  assert.deepEqual(increment.filter, { key: 'purchaseOrderNumber' });
  assert.deepEqual(increment.update, { $inc: { sequence: 1 } });
  assert.equal(increment.options.upsert, false);
  assert.equal(ctx.ProductModel.calls.length, 1);
  assert.equal(ctx.ProductModel.calls[0]._id.$in.length > 0, true);
  assert.equal(Object.hasOwn(ctx.ProductModel, 'updateOne'), false);
});

test('P3-10/12: proveedor alternativo activo y asociado conserva la selección manual', async () => {
  const supplierDoc = supplier(ALT);
  const products = [product(P1, { suppliers: [SUPPLIER, ALT], primarySupplier: SUPPLIER })];
  const ctx = setup({ supplierDoc, products });
  const order = await ctx.service.create({
    dto: dto({ supplierId: ALT }),
    userId: USER
  });

  assert.equal(order.supplierId, ALT);
  assert.deepEqual(order.warnings, ['Proveedor alternativo seleccionado manualmente']);
  assert.equal(ctx.tx.calls.commits, 1);
});

test('P3-09: proveedor inexistente responde 404 sin escribir', async () => {
  const ctx = setup({ supplierDoc: null });
  const error = await assertError(ctx.service.create({ dto: dto(), userId: USER }), 404);
  assert.equal(error.code, 'NOT_FOUND');
  assert.equal(ctx.Orders.calls.saves.length, 0);
  assert.equal(ctx.CounterModel.calls.some((call) => call.method === 'findOneAndUpdate'), false);
  assert.equal(ctx.tx.calls.commits, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
});

test('P3-10: proveedor inactivo responde 400 sin escribir', async () => {
  const ctx = setup({ supplierDoc: supplier(SUPPLIER, { isActive: false }) });
  const error = await assertError(ctx.service.create({ dto: dto(), userId: USER }), 400);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.equal(error.details[0].field, 'supplierId');
  assert.equal(ctx.Orders.calls.saves.length, 0);
  assert.equal(ctx.CounterModel.calls.some((call) => call.method === 'findOneAndUpdate'), false);
});

test('P3-13/14: productos inexistente e inactivo se rechazan dentro de la sesión', async () => {
  const missing = setup({ products: [] });
  await assertError(missing.service.create({ dto: dto(), userId: USER }), 404);

  const inactive = setup({
    products: [product(P1, { isActive: false }), product(P2)]
  });
  const error = await assertError(
    inactive.service.create({ dto: dto(), userId: USER }),
    400
  );
  assert.equal(error.details[0].field, 'items[0].productId');
  assert.equal(missing.Orders.calls.saves.length, 0);
  assert.equal(inactive.Orders.calls.saves.length, 0);
});

test('P3-12: producto no asociado al proveedor elegido se rechaza', async () => {
  const ctx = setup({
    products: [product(P1, { suppliers: [ALT], primarySupplier: ALT }), product(P2)]
  });
  const error = await assertError(ctx.service.create({ dto: dto(), userId: USER }), 400);
  assert.match(error.details[0].message, /asociado/i);
  assert.equal(ctx.Orders.calls.saves.length, 0);
});

test('P3-20: rollback ante fallo de guardado no confirma la transacción', async () => {
  const ctx = setup({ saveError: new Error('fallo de persistencia') });
  await assertError(ctx.service.create({ dto: dto(), userId: USER }), 500);
  assert.equal(ctx.tx.calls.commits, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
  assert.equal(ctx.Orders.calls.saves.length, 1);
});

test('P3-22/23/24/25: listado y detalle derivan pending y no exponen técnicos', async () => {
  const order = {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: SUPPLIER,
    status: 'pending',
    items: [{ productId: P1, ordered: 20, received: 25 }],
    receipts: [{
      _id: 'receipt-id',
      idempotencyKey: 'clave-secreta',
      lines: [{ productId: P1, quantity: 25, _id: 'line-id' }]
    }],
    __v: 3,
    version: 2
  };
  const ctx = setup({ byId: order, list: [order] });

  const [listed] = await ctx.service.list({ status: 'pending', limit: 10 });
  const detail = await ctx.service.getById(ORDER_ID);

  assert.equal(listed.items[0].pending, 0);
  assert.equal(listed.items[0].ordered, 20);
  assert.equal(listed.items[0].received, 25);
  assert.equal(Object.hasOwn(listed, '__v'), false);
  assert.equal(Object.hasOwn(listed.receipts[0], 'idempotencyKey'), false);
  assert.equal(Object.hasOwn(listed.receipts[0].lines[0], '_id'), false);
  assert.deepEqual(detail, listed);

  const missing = setup({ byId: null });
  await assertError(missing.service.getById('no-existe'), 404);
});

test('P3-26: edición válida de draft incrementa versión sin tocar contador ni stock', async () => {
  const current = {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: SUPPLIER,
    status: 'draft',
    version: 1,
    items: [{ productId: P1, ordered: 3, received: 0 }],
    save: async function save() {}
  };
  const ctx = setup({ byId: current });
  const result = await ctx.service.update({
    id: ORDER_ID,
    dto: dto({ items: [{ productId: P1, quantity: 8 }], version: 1 }),
    userId: USER
  });

  assert.equal(result.version, 2);
  assert.equal(result.items[0].ordered, 8);
  assert.equal(ctx.Orders.calls.saves.length, 1);
  assert.equal(ctx.CounterModel.calls.length, 0);
  assert.equal(ctx.ProductModel.calls.length, 1);
  assert.equal(ctx.tx.calls.commits, 1);
});

test('P3-27/28: versión obsoleta da 409 y no-op no incrementa versión', async () => {
  const current = {
    _id: ORDER_ID,
    supplierId: SUPPLIER,
    status: 'draft',
    version: 4,
    items: [{ productId: P1, ordered: 3, received: 0 }],
    save: async function save() {}
  };
  const stale = setup({ byId: current });
  await assertError(stale.service.update({
    id: ORDER_ID,
    dto: dto({ version: 3 }),
    userId: USER
  }), 409);
  assert.equal(stale.Orders.calls.saves.length, 0);

  const noop = setup({ byId: current });
  const result = await noop.service.update({
    id: ORDER_ID,
    dto: dto({ version: 4 }),
    userId: USER
  });
  assert.equal(result.version, 4);
  assert.equal(noop.Orders.calls.saves.length, 0);
  assert.equal(noop.tx.calls.commits, 1);
});

test('P4-29/30/31: pending sin recepciones se edita con guarda sobre la unión', async () => {
  const current = {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: SUPPLIER,
    status: 'pending',
    version: 2,
    items: [{ productId: P1, ordered: 3, received: 0 }],
    receipts: [],
    save: async function save() {}
  };
  const ctx = setup({ byId: current, guards: true });
  const result = await ctx.service.update({
    id: ORDER_ID,
    dto: dto({ items: [
      { productId: P1, quantity: 2 },
      { productId: P2, quantity: 4 }
    ], version: 2 }),
    userId: USER
  });

  assert.equal(result.status, 'pending');
  assert.equal(result.version, 3);
  assert.equal(result.orderNumber, 7);
  assert.equal(result.items.length, 2);
  assert.equal(ctx.Orders.calls.saves.length, 0);
  assert.equal(ctx.CounterModel.calls.length, 0);

  const guards = ctx.ProductModel.calls.filter((call) => call.method === 'updateOne');
  assert.deepEqual(guards.map((call) => call.filter._id), [P1, P2]);
  assert.deepEqual(guards.map((call) => call.update.$inc.pendingOrderGuardRevision), [1, 1]);
  assert.ok(guards.every((call) => call.filter.isActive === true));
  assert.ok(guards.every((call) => call.options.timestamps === false));

  const orderUpdate = ctx.Orders.calls.updates[0];
  assert.deepEqual(orderUpdate.filter, { _id: ORDER_ID, status: 'pending', version: 2 });
  assert.equal(orderUpdate.update.$inc.version, 1);
  assert.equal(Object.hasOwn(orderUpdate.update.$set, 'orderNumber'), false);
  assert.equal(ctx.tx.calls.commits, 1);
});

test('P4-30: pending con recepción previa y terminales rechazan edición', async () => {
  const base = {
    _id: ORDER_ID,
    supplierId: SUPPLIER,
    version: 2,
    items: [{ productId: P1, ordered: 3, received: 1 }],
    save: async function save() {}
  };
  const withReceipt = setup({
    byId: { ...base, status: 'pending', receipts: [{ idempotencyKey: 'k' }] },
    guards: true
  });
  const receiptError = await assertError(withReceipt.service.update({
    id: ORDER_ID,
    dto: dto({ version: 2 }),
    userId: USER
  }), 409);
  assert.match(receiptError.message, /recepciones/i);
  assert.equal(withReceipt.ProductModel.calls.filter((call) => call.method === 'updateOne').length, 0);
  assert.equal(withReceipt.Orders.calls.updates.length, 0);

  for (const status of ['received', 'cancelled']) {
    const ctx = setup({ byId: { ...base, status, receipts: [] }, guards: true });
    const error = await assertError(ctx.service.update({
      id: ORDER_ID,
      dto: dto({ version: 2 }),
      userId: USER
    }), 409);
    assert.equal(error.code, 'CONFLICT');
    assert.equal(ctx.Orders.calls.saves.length, 0);
    assert.equal(ctx.Orders.calls.updates.length, 0);
  }
});

function draftOrder(overrides = {}) {
  return {
    _id: ORDER_ID,
    orderNumber: 7,
    supplierId: SUPPLIER,
    status: 'draft',
    version: 1,
    items: [
      { productId: P2, ordered: 4, received: 0 },
      { productId: P1, ordered: 3, received: 0 }
    ],
    receipts: [],
    save: async function save() {},
    ...overrides
  };
}

test('P4-01/06/16/20/21/22: confirmación escribe guardas ordenadas y conserva número', async () => {
  const ctx = setup({ byId: draftOrder(), guards: true });
  const result = await ctx.service.confirm({ id: ORDER_ID, userId: USER });

  assert.equal(result.status, 'pending');
  assert.equal(result.version, 2);
  assert.equal(result.orderNumber, 7);
  assert.equal(result.confirmedBy, USER);
  assert.ok(result.confirmedAt);
  assert.deepEqual(result.items.map((item) => item.ordered), [4, 3]);

  const guards = ctx.ProductModel.calls.filter((call) => call.method === 'updateOne');
  assert.deepEqual(guards.map((call) => call.filter._id), [P1, P2]);
  assert.ok(guards.every((call) => call.filter.isActive === true));
  assert.ok(guards.every((call) => call.update.$inc.pendingOrderGuardRevision === 1));
  assert.ok(guards.every((call) => call.options.timestamps === false));

  const orderUpdate = ctx.Orders.calls.updates[0];
  assert.deepEqual(orderUpdate.filter, { _id: ORDER_ID, status: 'draft', version: 1 });
  assert.equal(orderUpdate.update.$set.status, 'pending');
  assert.equal(orderUpdate.update.$inc.version, 1);
  assert.equal(Object.hasOwn(orderUpdate.update, 'orderNumber'), false);
  assert.equal(ctx.CounterModel.calls.length, 0);
  assert.equal(ctx.Orders.calls.saves.length, 0);
  assert.equal(ctx.tx.calls.commits, 1);
});

test('P4-10/11: transición repetida o estado terminal responde 409 sin guardas', async () => {
  for (const status of ['pending', 'received', 'cancelled']) {
    const ctx = setup({ byId: draftOrder({ status }), guards: true });
    const error = await assertError(ctx.service.confirm({ id: ORDER_ID, userId: USER }), 409);
    assert.equal(error.code, 'CONFLICT');
    assert.equal(ctx.ProductModel.calls.filter((call) => call.method === 'updateOne').length, 0);
    assert.equal(ctx.Orders.calls.updates.length, 0);
  }
});

test('P4-12/13/15: proveedor y catálogo cambiados se rechazan con 409', async () => {
  const inactiveSupplier = setup({
    byId: draftOrder(),
    supplierDoc: supplier(SUPPLIER, { isActive: false }),
    guards: true
  });
  await assertError(inactiveSupplier.service.confirm({ id: ORDER_ID, userId: USER }), 409);

  const inactiveProduct = setup({
    byId: draftOrder(),
    products: [product(P1, { isActive: false }), product(P2)],
    guards: true
  });
  await assertError(inactiveProduct.service.confirm({ id: ORDER_ID, userId: USER }), 409);

  const unassociated = setup({
    byId: draftOrder(),
    products: [product(P1, { suppliers: [ALT], primarySupplier: ALT }), product(P2)],
    guards: true
  });
  await assertError(unassociated.service.confirm({ id: ORDER_ID, userId: USER }), 409);

  for (const ctx of [inactiveSupplier, inactiveProduct, unassociated]) {
    assert.equal(ctx.ProductModel.calls.filter((call) => call.method === 'updateOne').length, 0);
    assert.equal(ctx.Orders.calls.updates.length, 0);
    assert.equal(ctx.tx.calls.aborts, 1);
  }
});

test('P4-34: fallo de una guarda aborta la confirmación sin pedido pending', async () => {
  const ctx = setup({
    byId: draftOrder(),
    guards: true,
    guardError: new Error('fallo de guarda')
  });
  await assertError(ctx.service.confirm({ id: ORDER_ID, userId: USER }), 500);
  assert.equal(ctx.tx.calls.commits, 0);
  assert.equal(ctx.tx.calls.aborts, 1);
  assert.equal(ctx.Orders.calls.updates.length, 0);
});

test('P3-24: detalle inexistente responde 404', async () => {
  const ctx = setup({ byId: null });
  const error = await assertError(ctx.service.getById(ORDER_ID), 404);
  assert.equal(error.code, 'NOT_FOUND');
});
