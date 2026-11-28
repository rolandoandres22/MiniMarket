import test from 'node:test';
import assert from 'node:assert/strict';

import { ensureCounter, isCounterKeyDuplicateError } from '../../src/services/counterService.js';
import { SALE_NUMBER_COUNTER_KEY } from '../../src/models/counter.model.js';

function duplicateError({ keyIndex = true } = {}) {
  const error = new Error(
    keyIndex
      ? 'E11000 duplicate key error collection: test.counters index: key_1 dup key: { key: "saleNumber" }'
      : 'E11000 duplicate key error collection: test.counters index: other_1 dup key: { other: 1 }'
  );
  error.code = 11000;
  error.keyPattern = keyIndex ? { key: 1 } : { other: 1 };
  error.keyValue = keyIndex ? { key: SALE_NUMBER_COUNTER_KEY } : { other: 1 };
  return error;
}

function buildCounterModel({ existing = null, upsertError = null, race = false } = {}) {
  const calls = { upserts: [], reads: [] };
  let document = existing ? { ...existing } : null;
  let inserted = false;

  const CounterModel = {
    calls,
    async updateOne(filter, update, options) {
      calls.upserts.push({ filter, update, options });
      if (upsertError) {
        throw upsertError;
      }
      if (race && inserted) {
        throw duplicateError();
      }
      inserted = true;
      if (!document) {
        document = { key: filter.key, sequence: 0 };
      }
      return { upsertedCount: 1, matchedCount: 0 };
    },
    async findOne(filter) {
      calls.reads.push(filter);
      return document;
    }
  };

  return { CounterModel, calls, get document() { return document; } };
}

test('ensureCounter usa $setOnInsert con upsert fuera de transacción y reutiliza el documento', async () => {
  const { CounterModel, calls } = buildCounterModel({
    existing: { key: SALE_NUMBER_COUNTER_KEY, sequence: 7 }
  });

  const counter = await ensureCounter(CounterModel);

  assert.equal(counter.sequence, 7);
  assert.deepEqual(calls.upserts[0].filter, { key: SALE_NUMBER_COUNTER_KEY });
  assert.deepEqual(calls.upserts[0].update, { $setOnInsert: { sequence: 0 } });
  assert.deepEqual(calls.upserts[0].options, { upsert: true });
  assert.equal('session' in calls.upserts[0].options, false);
  assert.deepEqual(calls.reads[0], { key: SALE_NUMBER_COUNTER_KEY });
});

test('isCounterKeyDuplicateError identifica solo el índice de Counter.key', () => {
  assert.equal(isCounterKeyDuplicateError(duplicateError()), true);
  assert.equal(isCounterKeyDuplicateError(duplicateError({ keyIndex: false })), false);
  assert.equal(isCounterKeyDuplicateError(Object.assign(new Error('otro'), { code: 11000 })), false);
  assert.equal(isCounterKeyDuplicateError(new Error('sin código')), false);
  assert.equal(
    isCounterKeyDuplicateError(Object.assign(new Error('TransientTransactionError'), { code: 112 })),
    false
  );
});

test('E11000 de inicialización se resuelve releyendo el documento ajeno', async () => {
  const error = duplicateError();
  const { CounterModel, calls } = buildCounterModel({
    existing: { key: SALE_NUMBER_COUNTER_KEY, sequence: 0 },
    upsertError: error
  });

  const counter = await ensureCounter(CounterModel);
  assert.equal(counter.key, SALE_NUMBER_COUNTER_KEY);
  assert.equal(calls.reads.length, 1);
});

test('E11000 de otro índice y colisión sin documento visible no se disfrazan', async () => {
  const other = buildCounterModel({ upsertError: duplicateError({ keyIndex: false }) });
  await assert.rejects(() => ensureCounter(other.CounterModel), (error) => error.code === 11000);
  assert.equal(other.calls.reads.length, 0);

  const missing = buildCounterModel({ upsertError: duplicateError() });
  missing.CounterModel.findOne = async () => null;
  await assert.rejects(() => ensureCounter(missing.CounterModel), /No se pudo leer el contador/);
});

test('N inicializaciones concurrentes crean una sola vez y releen ante E11000 (simulación)', async () => {
  const fake = buildCounterModel({ race: true });
  const { CounterModel, calls } = fake;
  const results = await Promise.all(
    Array.from({ length: 20 }, () => ensureCounter(CounterModel))
  );

  assert.equal(calls.upserts.length, 20);
  assert.equal(calls.reads.length, 20, 'todas las inicializaciones releen el documento final');
  assert.equal(fake.document.sequence, 0);
  assert.equal(new Set(results.map((item) => item.key)).size, 1);
  assert.ok(results.every((item) => item === fake.document));
});
