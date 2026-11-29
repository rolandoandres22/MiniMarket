import test from 'node:test';
import assert from 'node:assert/strict';

import { createSaleConfirmationService, salesConfirmScope } from '../../src/services/saleConfirmationService.js';
import { conflict } from '../../src/utils/httpError.js';
import {
  buildSalesPreviewFingerprint,
  buildSalesRequestFingerprint
} from '../../src/utils/salesFingerprint.js';
import { issueRevisionToken } from '../../src/utils/revisionToken.js';
import { calculateStockDeficit } from '../../src/utils/salesStock.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const USER = '507f1f77bcf86cd799439088';
const OTHER_USER = '507f1f77bcf86cd799439089';
const SALE_ID = '507f1f77bcf86cd799439099';
const SECRET = 'test-secret-for-02-auth-con-32-caracteres';
const NOW = 1_700_000_000_000;
const TTL = 10 * 60 * 1000;

function makeProducts() {
  return [
    {
      _id: A,
      name: 'Leche entera',
      barcode: 'LECHE-001',
      isActive: true,
      salePriceCents: 1200,
      stock: 8,
      priceRevision: 1,
      stockRevision: 3
    },
    {
      _id: B,
      name: 'Pan fresco',
      barcode: 'PAN-001',
      isActive: true,
      salePriceCents: 500,
      stock: 4,
      priceRevision: 2,
      stockRevision: 1
    }
  ];
}

function baseDto() {
  return {
    items: [
      { productId: A, quantity: 3 },
      { productId: B, quantity: 2 }
    ],
    discount: { type: 'percentage', value: 10 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false
  };
}

function makeToken({
  products = makeProducts(),
  dto = baseDto(),
  userId = USER,
  now = NOW,
  overrides = {}
} = {}) {
  const items = products
    .filter((product) =>
      dto.items.some((item) => item.productId.toLowerCase() === product._id.toLowerCase())
    )
    .map((product) => {
      const line = dto.items.find((item) => item.productId.toLowerCase() === product._id.toLowerCase());
      const deficit = calculateStockDeficit({ stockActual: product.stock, quantity: line.quantity });
      return {
        productId: product._id,
        quantity: line.quantity,
        unitPriceCents: product.salePriceCents,
        priceRevision: product.priceRevision,
        stockRevision: product.stockRevision,
        deficitFinal: deficit.deficitFinal
      };
    });
  const { requestFingerprint } = buildSalesPreviewFingerprint({
    items: dto.items,
    discount: dto.discount,
    paymentMethod: dto.paymentMethod,
    acceptsNegativeStock: dto.acceptsNegativeStock
  });

  return issueRevisionToken({
    jwtSecret: SECRET,
    now,
    payload: {
      sub: userId,
      items,
      discount: dto.discount,
      paymentMethod: dto.paymentMethod,
      acceptsNegativeStock: dto.acceptsNegativeStock,
      previewFingerprint: requestFingerprint,
      ...overrides
    }
  });
}

function thenable(value) {
  return {
    session() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function duplicateError({ scope = true, key = true } = {}) {
  return Object.assign(new Error('E11000 duplicate key'), {
    code: 11000,
    keyPattern: scope || key ? { ...(scope ? { scope: 1 } : {}), ...(key ? { key: 1 } : {}) } : { other: 1 }
  });
}

function makeDeps(options = {}) {
  const calls = {
    order: [],
    productFinds: [],
    counterEnsures: [],
    counterReads: [],
    counterInc: [],
    recordFinds: [],
    recordCreates: [],
    recordUpdates: [],
    saleConstructs: [],
    saleSaves: [],
    stockVariations: [],
    snapshots: [],
    sessions: 0,
    transactions: []
  };

  const state = {
    products: options.products ?? makeProducts(),
    sequence: 0,
    records: new Map()
  };
  if (options.record) state.records.set(options.record.key, { ...options.record });

  const ProductModel = {
    find(filter) {
      const entry = { filter, session: null };
      calls.productFinds.push(entry);
      return {
        session(session) {
          entry.session = session;
          return this;
        },
        then(resolve, reject) {
          return Promise.resolve(state.products).then(resolve, reject);
        }
      };
    }
  };

  const CounterModel = {
    async updateOne(filter, update, updateOptions) {
      calls.order.push('counterEnsure');
      calls.counterEnsures.push({ filter, update, options: updateOptions });
      if (options.counterEnsureError) throw options.counterEnsureError;
    },
    async findOne(filter) {
      calls.counterReads.push(filter);
      return { key: 'saleNumber', sequence: state.sequence };
    },
    async findOneAndUpdate(filter, update, updateOptions) {
      calls.counterInc.push({ filter, update, options: updateOptions });
      if (options.counterIncError) throw options.counterIncError;
      state.sequence += update.$inc.sequence;
      return { key: 'saleNumber', sequence: state.sequence };
    }
  };

  const IdempotencyRecordModel = {
    findOne(filter) {
      calls.recordFinds.push({ filter, session: null });
      const entry = calls.recordFinds.at(-1);
      return {
        session(session) {
          entry.session = session;
          return this;
        },
        then(resolve, reject) {
          const found =
            typeof options.recordLookup === 'function'
              ? options.recordLookup(calls.recordFinds.length)
              : state.records.get(filter.key) ?? null;
          return Promise.resolve(found).then(resolve, reject);
        }
      };
    },
    async create(docs, createOptions) {
      calls.recordCreates.push({ docs, options: createOptions });
      if (options.recordCreateError) throw options.recordCreateError;
      state.records.set(docs[0].key, { ...docs[0] });
      return docs;
    },
    async updateOne(filter, update, updateOptions) {
      calls.recordUpdates.push({ filter, update, options: updateOptions });
      const record = state.records.get(filter.key);
      if (!record) return { matchedCount: 0 };
      Object.assign(record, update.$set);
      return { matchedCount: 1 };
    }
  };

  class FakeSale {
    constructor(data) {
      calls.saleConstructs.push(data);
      this.data = data;
      this._id = SALE_ID;
    }

    async save(saveOptions) {
      calls.saleSaves.push({ options: saveOptions, data: this.data });
      if (options.saleSaveError) throw options.saleSaveError;
    }

    toJSON() {
      return {
        id: SALE_ID,
        saleNumber: this.data.saleNumber,
        sellerId: this.data.sellerId,
        items: this.data.items,
        discount: this.data.discount,
        totalCents: this.data.totalCents,
        paymentMethod: this.data.paymentMethod,
        status: this.data.status,
        businessSnapshot: this.data.businessSnapshot,
        createdAt: '2026-11-22T12:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z'
      };
    }
  }

  const businessSettingsService = {
    async getSnapshot(args) {
      calls.snapshots.push(args);
      if (options.settingsError) throw options.settingsError;
      return { name: 'MiniMarket Central', address: 'Av. Siempre Viva 123', phone: '555-1234' };
    }
  };

  const inventoryService = {
    async applyStockVariations(args) {
      calls.stockVariations.push(args);
      if (options.stockError) throw options.stockError;
      return [];
    }
  };

  const connection = {
    startSession() {
      calls.sessions += 1;
      calls.order.push('sessionStart');
      const session = { id: `session-${calls.sessions}` };
      session.startTransaction = (transactionOptions) => {
        calls.transactions.push({ type: 'start', options: transactionOptions, session });
      };
      session.commitTransaction = async () => {
        calls.transactions.push({ type: 'commit', session });
        if (options.commitError) throw options.commitError;
      };
      session.abortTransaction = async () => {
        calls.transactions.push({ type: 'abort', session });
      };
      session.endSession = async () => {
        calls.transactions.push({ type: 'end', session });
      };
      return session;
    }
  };

  return {
    calls,
    state,
    service: createSaleConfirmationService({
      ProductModel,
      SaleModel: FakeSale,
      CounterModel,
      StockMovementModel: {},
      IdempotencyRecordModel,
      businessSettingsService,
      inventoryService,
      connection,
      jwtSecret: SECRET,
      now: options.now ?? NOW
    })
  };
}

function confirmWith(deps, { dto = baseDto(), key = 'sale-2026-11-22-0001', userId = USER, token } = {}) {
  return deps.service.confirm({
    dto: { ...dto, revisionToken: token ?? makeToken({ dto, userId }) },
    idempotencyKey: key,
    userId
  });
}

test('I4.1 confirmación nueva: orden fingerprint → idempotencia → token → transacción', async () => {
  const deps = makeDeps();
  const dto = baseDto();
  const result = await confirmWith(deps, { dto });

  assert.equal(result.replayed, false);
  assert.equal(result.status, 201);
  assert.equal(callsOrderFirst(deps.calls), 'counterEnsure');
  assert.equal(deps.calls.recordFinds.length, 1);
  assert.deepEqual(deps.calls.recordFinds[0].filter, {
    scope: salesConfirmScope(USER),
    key: 'sale-2026-11-22-0001'
  });
  assert.equal(deps.calls.recordFinds[0].session, null);
  assert.equal(deps.calls.productFinds.length, 1);
  assert.ok(deps.calls.productFinds[0].session);
  assert.equal(deps.calls.sessions, 1);
  assert.equal(deps.calls.transactions.filter((entry) => entry.type === 'commit').length, 1);
});

function callsOrderFirst(calls) {
  return calls.order[0];
}

test('I4.2 replay con token vencido y catálogo cambiado devuelve el resultado original', async () => {
  const original = makeDeps();
  const dto = baseDto();
  const token = makeToken({ dto });
  const first = await confirmWith(original, { dto, token });
  const fingerprint = buildSalesRequestFingerprint({ ...dto, revisionToken: token }).requestFingerprint;

  const replayDeps = makeDeps({
    products: [],
    record: {
      scope: salesConfirmScope(USER),
      key: 'sale-2026-11-22-0001',
      requestFingerprint: fingerprint,
      resultStatus: first.status,
      resultBody: first.body
    },
    now: NOW + TTL + 1
  });
  const replay = await confirmWith(replayDeps, { dto, token });

  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.status, first.status);
  assert.deepEqual(replay.body, first.body);
  assert.equal(replayDeps.calls.productFinds.length, 0);
  assert.equal(replayDeps.calls.sessions, 0);
  assert.equal(replayDeps.calls.recordCreates.length, 0);
  assert.equal(replayDeps.calls.stockVariations.length, 0);
});

test('I4.3 misma clave con token distinto responde 409 antes de abrir transacción', async () => {
  const original = makeDeps();
  const dto = baseDto();
  const token = makeToken({ dto });
  const first = await confirmWith(original, { dto, token });
  const fingerprint = buildSalesRequestFingerprint({ ...dto, revisionToken: token }).requestFingerprint;

  const otherToken = `${token.slice(0, -1)}${token.at(-1) === 'a' ? 'b' : 'a'}`;
  const replayDeps = makeDeps({
    record: {
      scope: salesConfirmScope(USER),
      key: 'sale-2026-11-22-0001',
      requestFingerprint: fingerprint,
      resultStatus: first.status,
      resultBody: first.body
    }
  });

  await assert.rejects(
    () => confirmWith(replayDeps, { dto, token: otherToken }),
    (error) =>
      error.status === 409 &&
      error.message === 'La Idempotency-Key ya fue usada con una carga distinta'
  );
  assert.equal(replayDeps.calls.sessions, 0);
  assert.equal(replayDeps.calls.productFinds.length, 0);
});

test('I4.4 el orden canónico de renglones permite el replay con el mismo fingerprint', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const fingerprint = buildSalesRequestFingerprint({ ...dto, revisionToken: token }).requestFingerprint;
  const replayDeps = makeDeps({
    record: {
      scope: salesConfirmScope(USER),
      key: 'sale-2026-11-22-0001',
      requestFingerprint: fingerprint,
      resultStatus: 201,
      resultBody: { id: SALE_ID }
    }
  });
  const reversed = { ...dto, items: [...dto.items].reverse() };

  const replay = await confirmWith(replayDeps, { dto: reversed, token });

  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.body, { id: SALE_ID });
  assert.equal(replayDeps.calls.sessions, 0);
});

test('I4.5 clave reclamada por otra transacción: relee y hace replay sin segunda venta', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const fingerprint = buildSalesRequestFingerprint({ ...dto, revisionToken: token }).requestFingerprint;
  const deps = makeDeps({
    recordCreateError: duplicateError(),
    recordLookup(count) {
      if (count === 1) return null;
      return {
        scope: salesConfirmScope(USER),
        key: 'sale-2026-11-22-0001',
        requestFingerprint: fingerprint,
        resultStatus: 201,
        resultBody: { id: SALE_ID }
      };
    }
  });

  const result = await confirmWith(deps, { dto, token });

  assert.equal(result.replayed, true);
  assert.equal(result.body.id, SALE_ID);
  assert.equal(deps.calls.saleSaves.length, 0);
  assert.equal(deps.calls.stockVariations.length, 0);
  assert.equal(deps.calls.counterInc.length, 0);
  assert.equal(deps.calls.transactions.filter((entry) => entry.type === 'abort').length, 1);
  assert.ok(deps.calls.recordFinds.length >= 2);
});

test('I4.6 token alterado o de otro usuario se rechaza sin escribir', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const altered = `${token.slice(0, -1)}${token.at(-1) === 'a' ? 'b' : 'a'}`;
  const fromOtherUser = makeToken({ dto, userId: OTHER_USER });

  for (const badToken of [altered, fromOtherUser, `${token}.extra`]) {
    const deps = makeDeps();
    await assert.rejects(
      () => confirmWith(deps, { dto, token: badToken }),
      (error) => error.status === 409 && error.message === 'preview obsoleto'
    );
    assert.equal(deps.calls.sessions, 0);
    assert.equal(deps.calls.recordCreates.length, 0);
    assert.equal(deps.calls.productFinds.length, 0);
  }
});

test('I4.7 token expirado en operación nueva responde 409 sin efectos', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const deps = makeDeps({ now: NOW + TTL + 1 });

  await assert.rejects(
    () => confirmWith(deps, { dto, token }),
    (error) => error.status === 409 && error.message === 'preview obsoleto'
  );
  assert.equal(deps.calls.sessions, 0);
  assert.equal(deps.calls.recordCreates.length, 0);
  assert.equal(deps.calls.counterInc.length, 0);
});

test('I4.8 precio A→B→A se detecta por priceRevision aunque el precio vuelva al original', async () => {
  const dto = baseDto();
  const tokenProducts = makeProducts().map((product) =>
    product._id === A ? { ...product, priceRevision: 0 } : product
  );
  const token = makeToken({ products: tokenProducts, dto });
  const deps = makeDeps();

  await assert.rejects(
    () => confirmWith(deps, { dto, token }),
    (error) => error.status === 409 && error.message === 'preview obsoleto'
  );
  assert.equal(deps.calls.saleSaves.length, 0);
  assert.equal(deps.calls.stockVariations.length, 0);
  assert.equal(deps.calls.counterInc.length, 0);
  assert.equal(deps.calls.recordUpdates.length, 0);
  assert.equal(deps.calls.transactions.filter((entry) => entry.type === 'abort').length, 1);
});

test('I4.9 stockRevision cambiado entre preview y confirmación aborta sin escrituras', async () => {
  const dto = baseDto();
  const tokenProducts = makeProducts().map((product) =>
    product._id === B ? { ...product, stockRevision: 0 } : product
  );
  const token = makeToken({ products: tokenProducts, dto });
  const deps = makeDeps();

  await assert.rejects(
    () => confirmWith(deps, { dto, token }),
    (error) => error.status === 409 && error.message === 'preview obsoleto'
  );
  assert.equal(deps.calls.saleSaves.length, 0);
  assert.equal(deps.calls.stockVariations.length, 0);
  assert.equal(deps.calls.counterInc.length, 0);
});

test('I4.10 confirmación válida persiste venta, contador, stock y snapshot en una sola sesión', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const deps = makeDeps();
  const result = await confirmWith(deps, { dto, token });

  assert.equal(result.status, 201);
  assert.equal(result.body.saleNumber, 'S-000000000001');
  assert.equal(result.body.totalCents, 4140);
  assert.deepEqual(result.body.discount, { type: 'percentage', value: 10, amountCents: 460 });
  assert.deepEqual(
    result.body.items.map((item) => item.productId),
    [A, B]
  );
  for (const hidden of ['confirmation', 'priceRevision', 'stockRevision', 'requestFingerprint', '_id', '__v']) {
    assert.equal(result.body[hidden], undefined, `El body publica ${hidden}`);
  }
  assert.deepEqual(result.body.businessSnapshot, {
    name: 'MiniMarket Central',
    address: 'Av. Siempre Viva 123',
    phone: '555-1234'
  });

  assert.equal(deps.calls.counterInc.length, 1);
  assert.equal(deps.calls.counterInc[0].options.upsert, undefined);
  assert.equal(deps.calls.counterInc[0].options.session, deps.calls.productFinds[0].session);
  assert.equal(deps.calls.snapshots[0].session, deps.calls.productFinds[0].session);
  assert.equal(deps.calls.stockVariations.length, 1);
  assert.equal(deps.calls.stockVariations[0].movementType, 'sale');
  assert.equal(deps.calls.stockVariations[0].originRef, `sales.confirm:${SALE_ID}`);
  assert.equal(deps.calls.stockVariations[0].session, deps.calls.productFinds[0].session);
  assert.deepEqual(deps.calls.stockVariations[0].variations, [
    { productId: A, quantityChange: -3 },
    { productId: B, quantityChange: -2 }
  ]);
  assert.equal(deps.calls.saleSaves[0].options.session, deps.calls.productFinds[0].session);
  assert.deepEqual(deps.calls.saleConstructs[0].confirmation.priceRevisions, { [A]: 1, [B]: 2 });
  assert.deepEqual(deps.calls.saleConstructs[0].confirmation.stockRevisions, { [A]: 3, [B]: 1 });
  assert.equal(deps.calls.recordCreates.length, 1);
  assert.equal(deps.calls.recordCreates[0].options.session, deps.calls.productFinds[0].session);
  assert.equal(deps.calls.recordUpdates[0].update.$set.resultStatus, 201);
  assert.deepEqual(deps.calls.recordUpdates[0].update.$set.resultBody, result.body);
});

test('ADR-037: la confirmación persiste snapshot con barcode null y no altera el histórico con código', async () => {
  const products = [
    { ...makeProducts()[0], barcode: null },
    (({ barcode, ...rest }) => rest)(makeProducts()[1])
  ];
  const dto = baseDto();
  const token = makeToken({ products, dto });
  const deps = makeDeps({ products });

  const result = await confirmWith(deps, { dto, token });

  assert.equal(result.status, 201);
  assert.deepEqual(result.body.items.map((item) => item.barcode), [null, null]);
  assert.deepEqual(deps.calls.saleConstructs[0].items.map((item) => item.barcode), [null, null]);
  assert.equal(deps.calls.saleSaves.length, 1);
});

test('I4.11 negativo aceptado: la bandera firmada debe coincidir con el saldo recalculado', async () => {
  const negativeProducts = makeProducts().map((product) =>
    product._id === A ? { ...product, stock: 1 } : product
  );
  const dto = {
    items: [{ productId: A, quantity: 3 }],
    discount: { type: 'fixed', value: 0 },
    paymentMethod: 'debit',
    acceptsNegativeStock: true
  };
  const token = makeToken({ products: negativeProducts, dto });
  const accepted = makeDeps({ products: negativeProducts });
  const result = await confirmWith(accepted, { dto, token });

  assert.equal(result.status, 201);
  assert.equal(result.body.id, SALE_ID);
  assert.equal(accepted.calls.saleConstructs[0].confirmation.acceptedNegativeStock, true);
  assert.equal(accepted.calls.saleConstructs[0].confirmation.deficitFinalAtPreview, 2);
  assert.equal(accepted.calls.saleConstructs[0].confirmation.incrementoDeficitAtPreview, 2);

  const rejectedDto = { ...dto, acceptsNegativeStock: false };
  const rejectedToken = makeToken({ products: negativeProducts, dto: rejectedDto });
  const rejected = makeDeps({ products: negativeProducts });
  await assert.rejects(
    () => confirmWith(rejected, { dto: rejectedDto, token: rejectedToken }),
    (error) => error.status === 409 && error.message === 'preview obsoleto'
  );
  assert.equal(rejected.calls.saleSaves.length, 0);
});

test('I4.12 configuración ausente falla en cerrado sin venta, stock ni idempotencia final', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const deps = makeDeps({
    settingsError: conflict('configuración del comercio no disponible')
  });

  await assert.rejects(
    () => confirmWith(deps, { dto, token }),
    (error) => error.status === 409 && error.message === 'configuración del comercio no disponible'
  );
  assert.equal(deps.calls.counterInc.length, 0);
  assert.equal(deps.calls.stockVariations.length, 0);
  assert.equal(deps.calls.saleSaves.length, 0);
  assert.equal(deps.calls.recordUpdates.length, 0);
  assert.equal(deps.calls.transactions.filter((entry) => entry.type === 'abort').length, 1);
});

test('I4.13 E11000 inesperado y fallo de stock abortan sin reintentar ni publicar resultado', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const duplicate = makeDeps({
    counterIncError: Object.assign(new Error('E11000 saleNumber'), {
      code: 11000,
      keyPattern: { saleNumber: 1 }
    })
  });
  await assert.rejects(
    () => confirmWith(duplicate, { dto, token }),
    (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
  );
  assert.equal(duplicate.calls.sessions, 1);
  assert.equal(duplicate.calls.saleSaves.length, 0);
  assert.equal(duplicate.calls.stockVariations.length, 0);
  assert.equal(duplicate.calls.recordUpdates.length, 0);

  const stockFailure = makeDeps({ stockError: new Error('stock-failed') });
  await assert.rejects(() => confirmWith(stockFailure, { dto, token }), /stock-failed/);
  assert.equal(stockFailure.calls.saleSaves.length, 0);
  assert.equal(stockFailure.calls.recordUpdates.length, 0);
  assert.equal(stockFailure.calls.transactions.filter((entry) => entry.type === 'abort').length, 1);
});

test('I4.14 commit ambiguo: se relee el resultado y nunca se reejecuta la venta', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const fingerprint = buildSalesRequestFingerprint({ ...dto, revisionToken: token }).requestFingerprint;
  const deps = makeDeps({
    commitError: Object.assign(new Error('commit uncertain'), {
      errorLabels: ['UnknownTransactionCommitResult']
    }),
    recordLookup(count) {
      if (count === 1) return null;
      return {
        scope: salesConfirmScope(USER),
        key: 'sale-2026-11-22-0001',
        requestFingerprint: fingerprint,
        resultStatus: 201,
        resultBody: { id: SALE_ID }
      };
    }
  });

  const result = await confirmWith(deps, { dto, token });

  assert.equal(result.replayed, true);
  assert.equal(result.body.id, SALE_ID);
  assert.equal(deps.calls.saleSaves.length, 1);
  assert.equal(deps.calls.stockVariations.length, 1);
  assert.equal(deps.calls.counterInc.length, 1);
});

test('I4.15 el mismo token puede confirmar ventas distintas con claves distintas', async () => {
  const dto = baseDto();
  const token = makeToken({ dto });
  const deps = makeDeps();

  const first = await confirmWith(deps, { dto, token, key: 'sale-0001' });
  const second = await confirmWith(deps, { dto, token, key: 'sale-0002' });

  assert.equal(first.body.saleNumber, 'S-000000000001');
  assert.equal(second.body.saleNumber, 'S-000000000002');
  assert.equal(deps.calls.saleSaves.length, 2);
  assert.equal(deps.calls.counterInc.length, 2);
  assert.equal(deps.calls.stockVariations.length, 2);
});

test('I4.16 el scope de idempotencia pertenece al usuario autenticado', async () => {
  const dto = baseDto();
  const token = makeToken({ dto, userId: OTHER_USER });
  const deps = makeDeps();

  await confirmWith(deps, { dto, token, userId: OTHER_USER });

  assert.deepEqual(deps.calls.recordFinds[0].filter.scope, salesConfirmScope(OTHER_USER));
  assert.notEqual(salesConfirmScope(OTHER_USER), salesConfirmScope(USER));
});
