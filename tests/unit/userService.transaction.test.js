import test from 'node:test';
import assert from 'node:assert/strict';

import { createUserService } from '../../src/services/user.service.js';
import { withTransaction } from '../../src/utils/transaction.js';
import { createConnection, transientWriteConflict } from '../helpers/productServiceDoubles.js';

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

function transientError() {
  return Object.assign(new Error('WriteConflict'), {
    errorLabels: ['TransientTransactionError']
  });
}

test('un TransientTransactionError reintenta la transacción y recalcula la invariante', async () => {
  const state = { _id: 'user-1', role: 'admin', isActive: true };
  const counts = [2, 0];
  let countCalls = 0;
  let controlWrites = 0;
  let commits = 0;
  let userWrites = 0;

  const session = {
    startTransaction() {},
    async abortTransaction() {},
    async endSession() {},
    async commitTransaction() {
      commits += 1;
      if (commits === 1) {
        throw transientError();
      }
    }
  };
  const connection = {
    async startSession() {
      return session;
    }
  };

  const UserModel = {
    findById() {
      return thenable({
        ...state,
        toJSON() {
          return { id: state._id, role: state.role, isActive: state.isActive };
        }
      });
    },
    countDocuments() {
      countCalls += 1;
      return thenable(counts.shift());
    },
    updateOne() {
      userWrites += 1;
      state.isActive = false;
      return thenable({ modifiedCount: 1 });
    }
  };

  const AdminIntegrityModel = {
    updateOne() {
      controlWrites += 1;
      return thenable({ modifiedCount: 1 });
    }
  };

  const service = createUserService({
    UserModel,
    AdminIntegrityModel,
    sessionService: { revokeAllForUser: async () => 0 },
    passwordService: { hashPassword: async () => 'hash' },
    connection
  });

  await assert.rejects(
    () => service.update('user-1', { isActive: false }),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'CONFLICT');
      return true;
    }
  );

  assert.equal(commits, 1, 'el reintento se aborta por el conflicto recalculado antes de confirmar');
  assert.equal(countCalls, 2, 'debe volver a contar los administradores activos');
  assert.equal(controlWrites, 3, 'debe volver a escribir el documento de control');
  assert.equal(userWrites, 2, 'la mutación se aplica de nuevo dentro de la nueva transacción');
  assert.equal(counts.length, 0);
});

test('D7 #159: revocación con reintentos agotados conserva el WriteConflict original', async () => {
  const raw = transientWriteConflict();
  const { connection, state } = createConnection({
    onCommit: () => {
      throw raw;
    }
  });
  const user = { _id: 'user-1', role: 'admin', isActive: true };
  const revokeCalls = [];

  const UserModel = {
    findById() {
      return thenable({
        ...user,
        toJSON() {
          return { id: user._id, role: user.role, isActive: user.isActive };
        }
      });
    },
    countDocuments() {
      return thenable(2);
    },
    updateOne() {
      return thenable({ modifiedCount: 1 });
    }
  };
  const AdminIntegrityModel = { updateOne: () => thenable({ modifiedCount: 1 }) };

  const service = createUserService({
    UserModel,
    AdminIntegrityModel,
    sessionService: {
      revokeAllForUser: async (id, session) => {
        revokeCalls.push({ id, hasSession: Boolean(session) });
        return 1;
      }
    },
    passwordService: { hashPassword: async () => 'hash' },
    connection
  });

  await assert.rejects(
    () => service.update('user-1', { role: 'seller' }),
    (error) => {
      assert.equal(error, raw, 'se propaga el error original, sin envolverlo en 409');
      assert.equal(error.code, 112);
      assert.equal(error.codeName, 'WriteConflict');
      assert.equal(error.status, undefined);
      return true;
    }
  );

  assert.equal(state.commits, 6, 'intento inicial más cinco reintentos');
  assert.equal(state.aborts, 6);
  assert.equal(revokeCalls.length, 6);
  assert.ok(revokeCalls.every((call) => call.id === 'user-1' && call.hasSession));

  const { connection: optInConnection } = createConnection({
    onCommit: () => {
      throw transientWriteConflict();
    }
  });
  await assert.rejects(
    () => withTransaction(optInConnection, async () => 'traducido', { translateWriteConflict: true }),
    (error) => error.status === 409 && error.code === 'CONFLICT'
  );
});
