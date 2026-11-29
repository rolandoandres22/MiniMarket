import test from 'node:test';
import assert from 'node:assert/strict';

import { validateSellerDashboard } from '../../src/validators/sellerDashboard.validator.js';

test('ADR-038: la lectura individual no acepta ningún parámetro', () => {
  assert.deepEqual(validateSellerDashboard(), {});
  assert.deepEqual(validateSellerDashboard({}), {});
  assert.deepEqual(validateSellerDashboard(null), {});
  assert.deepEqual(validateSellerDashboard([]), {});
});

test('ADR-038: rechaza identidad, período, paginación y estado manipulados', () => {
  const query = {
    sellerId: '507f1f77bcf86cd799439089',
    from: '2026-11-28T00:00:00.000Z',
    to: '2026-11-29T00:00:00.000Z',
    status: 'confirmed',
    page: '1',
    limit: '5',
    '': 'vacío',
    sellerIdArray: undefined
  };
  delete query.sellerIdArray;
  query.sellerIds = ['a', 'b'];

  assert.throws(
    () => validateSellerDashboard(query),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.deepEqual(error.details.map((detail) => detail.field), [
        '', 'from', 'limit', 'page', 'sellerId', 'sellerIds', 'status', 'to'
      ]);
      assert.ok(error.details.every((detail) => detail.message === 'Parámetro no admitido'));
      return true;
    }
  );
});

test('ADR-038: un parámetro repetido también se rechaza', () => {
  assert.throws(
    () => validateSellerDashboard({ sellerId: ['a', 'b'] }),
    (error) => error.status === 400 && error.code === 'VALIDATION_ERROR'
  );
});
