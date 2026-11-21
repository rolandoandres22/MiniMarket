import test from 'node:test';
import assert from 'node:assert/strict';

import { createUserService } from '../../src/services/user.service.js';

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
