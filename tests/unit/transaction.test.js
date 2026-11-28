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

test('D9: error antes del commit aborta sin reintentar ni confirmar', async () => {
  const events = [];
  const session = {
    startTransaction() {
      events.push('start');
    },
    async commitTransaction() {
      events.push('commit');
    },
    async abortTransaction() {
      events.push('abort');
    },
    async endSession() {
      events.push('end');
    }
  };
  const connection = {
    async startSession() {
      events.push('session');
      return session;
    }
  };
  let attempts = 0;

  await assert.rejects(
    () => withTransaction(connection, async () => {
      attempts += 1;
      throw new Error('validación posterior al guard');
    }, { delayMs: 1 }),
    /validación posterior al guard/
  );

  assert.equal(attempts, 1);
  assert.deepEqual(events, ['session', 'start', 'abort', 'end']);
});

test('D9: commit fallido de forma transitoria reintenta y confirma una sola vez', async () => {
  const events = [];
  let attempts = 0;
  let commitAttempts = 0;
  const connection = {
    async startSession() {
      events.push('session');
      return {
        startTransaction() {
          events.push('start');
        },
        async commitTransaction() {
          commitAttempts += 1;
          events.push('commit-attempt');
          if (commitAttempts === 1) {
            throw Object.assign(new Error('TransientTransactionError en commit'), {
              errorLabels: ['TransientTransactionError']
            });
          }
          events.push('commit-ok');
        },
        async abortTransaction() {
          events.push('abort');
        },
        async endSession() {
          events.push('end');
        }
      };
    }
  };

  const result = await withTransaction(connection, async () => {
    attempts += 1;
    return `intento-${attempts}`;
  }, { delayMs: 1 });

  assert.equal(result, 'intento-2');
  assert.equal(attempts, 2);
  assert.equal(commitAttempts, 2);
  assert.equal(events.filter((event) => event === 'commit-ok').length, 1);
});

test('D9: commit confirmado devuelve el resultado sin reintentos', async () => {
  const events = [];
  let attempts = 0;
  const connection = {
    async startSession() {
      events.push('session');
      return {
        startTransaction() {
          events.push('start');
        },
        async commitTransaction() {
          events.push('commit-ok');
        },
        async abortTransaction() {
          events.push('abort');
        },
        async endSession() {
          events.push('end');
        }
      };
    }
  };

  const result = await withTransaction(connection, async () => {
    attempts += 1;
    return 'confirmado';
  }, { delayMs: 1 });

  assert.equal(result, 'confirmado');
  assert.equal(attempts, 1);
  assert.deepEqual(events, ['session', 'start', 'commit-ok', 'end']);
});
