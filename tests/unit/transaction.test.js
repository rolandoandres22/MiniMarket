import test from 'node:test';
import assert from 'node:assert/strict';

import { withTransaction, isTransientError } from '../../src/utils/transaction.js';

function fakeConnection() {
  const session = {
    startTransaction() {},
    async commitTransaction() {},
    async abortTransaction() {},
    async endSession() {}
  };
  return { async startSession() { return session; } };
}

test('reintenta la transacción completa ante TransientTransactionError', async () => {
  let attempts = 0;
  const transient = Object.assign(new Error('WriteConflict'), {
    errorLabels: ['TransientTransactionError']
  });

  const result = await withTransaction(fakeConnection(), async (session) => {
    attempts += 1;
    assert.ok(session);
    if (attempts === 1) {
      throw transient;
    }
    return `intento-${attempts}`;
  }, { delayMs: 1 });

  assert.equal(result, 'intento-2');
  assert.equal(attempts, 2);
});

test('no reintenta errores que no son transitorios', async () => {
  let attempts = 0;

  await assert.rejects(
    () => withTransaction(fakeConnection(), async () => {
      attempts += 1;
      const error = new Error('Conflicto de negocio');
      error.status = 409;
      throw error;
    }, { delayMs: 1 }),
    /Conflicto de negocio/
  );

  assert.equal(attempts, 1);
  assert.equal(isTransientError(new Error('otro')), false);
});
