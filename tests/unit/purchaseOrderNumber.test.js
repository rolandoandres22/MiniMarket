import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PURCHASE_ORDER_NUMBER_COUNTER_KEY,
  buildPurchaseOrderNumberIncrement,
  ensurePurchaseOrderNumberCounter,
  readPurchaseOrderNumber
} from '../../src/utils/purchaseOrderNumber.js';
import { SALE_NUMBER_COUNTER_KEY } from '../../src/models/counter.model.js';

function counterDouble({ sequence = 0, existing = true } = {}) {
  const calls = [];
  let document = existing ? { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY, sequence } : null;

  return {
    calls,
    async updateOne(filter, update, options) {
      calls.push({ method: 'updateOne', filter, update, options });
      if (!existing) {
        document = { key: filter.key, sequence };
      }
      return { acknowledged: true };
    },
    async findOne(filter) {
      calls.push({ method: 'findOne', filter });
      return document;
    }
  };
}

test('la clave de pedidos es propia y no reutiliza saleNumber', () => {
  assert.equal(PURCHASE_ORDER_NUMBER_COUNTER_KEY, 'purchaseOrderNumber');
  assert.notEqual(PURCHASE_ORDER_NUMBER_COUNTER_KEY, SALE_NUMBER_COUNTER_KEY);
});

test('ensure usa exclusivamente la clave purchaseOrderNumber', async () => {
  const CounterModel = counterDouble();
  const counter = await ensurePurchaseOrderNumberCounter(CounterModel);

  assert.equal(counter.sequence, 0);
  assert.deepEqual(CounterModel.calls[0], {
    method: 'updateOne',
    filter: { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY },
    update: { $setOnInsert: { sequence: 0 } },
    options: { upsert: true }
  });
  assert.deepEqual(CounterModel.calls[1], {
    method: 'findOne',
    filter: { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY }
  });
  assert.equal(
    CounterModel.calls.every((call) => call.filter.key !== SALE_NUMBER_COUNTER_KEY),
    true
  );
});

test('el incremento es atómico, sin upsert, y se proyecta como número entero', () => {
  const increment = buildPurchaseOrderNumberIncrement();
  assert.deepEqual(increment, {
    filter: { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY },
    update: { $inc: { sequence: 1 } },
    options: { upsert: false }
  });
  assert.equal(readPurchaseOrderNumber({ sequence: 1 }), 1);
  assert.equal(readPurchaseOrderNumber({ sequence: 42 }), 42);
  assert.throws(() => readPurchaseOrderNumber({ sequence: 0 }), /secuencia válida/);
});

test('secuencias distintas simuladas producen números distintos sin reasignación', () => {
  const numbers = [1, 2, 3, 4].map((sequence) => readPurchaseOrderNumber({ sequence }));
  assert.equal(new Set(numbers).size, 4);
});
