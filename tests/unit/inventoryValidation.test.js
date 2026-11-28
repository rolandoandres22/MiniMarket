import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateIdempotencyKey,
  validateInventoryAdjustment,
  validateInventoryEntry,
  validateInventoryMovementsQuery,
  validateInventoryStockQuery
} from '../../src/validators/inventory.validator.js';

const VALID_ID = '507f1f77bcf86cd799439011';

function expectValidation(fn, ...args) {
  try {
    fn(...args);
    assert.fail('se esperaba VALIDATION_ERROR');
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(error.details));
    return error.details;
  }
}

test('validateInventoryEntry acepta payload válido y rechaza inválidos/campos desconocidos', () => {
  assert.deepEqual(validateInventoryEntry({ productId: VALID_ID, quantity: 10 }), {
    productId: VALID_ID,
    quantity: 10
  });

  for (const quantity of [0, -1, 1.5, '10', 1000000000, Number.MAX_SAFE_INTEGER + 1]) {
    const details = expectValidation(validateInventoryEntry, { productId: VALID_ID, quantity });
    assert.ok(details.some((d) => d.field === 'quantity'), `quantity ${String(quantity)} debe fallar`);
  }

  const unknown = expectValidation(validateInventoryEntry, { productId: VALID_ID, quantity: 1, extra: true });
  assert.ok(unknown.some((d) => d.field === 'extra' && d.message === 'Campo desconocido'));

  const badId = expectValidation(validateInventoryEntry, { productId: 'bad', quantity: 1 });
  assert.ok(badId.some((d) => d.field === 'productId'));
});

test('validateInventoryAdjustment normaliza reason y valida contrato', () => {
  const dto = validateInventoryAdjustment({
    productId: VALID_ID,
    quantityChange: -5,
    reason: '  Rotura en depósito  '
  });
  assert.deepEqual(dto, { productId: VALID_ID, quantityChange: -5, reason: 'Rotura en depósito' });

  for (const quantityChange of [0, 1.2, '1', -1000000000, Number.MAX_SAFE_INTEGER + 1]) {
    const details = expectValidation(validateInventoryAdjustment, {
      productId: VALID_ID,
      quantityChange,
      reason: 'ok'
    });
    assert.ok(details.some((d) => d.field === 'quantityChange'));
  }

  const missingReason = expectValidation(validateInventoryAdjustment, {
    productId: VALID_ID,
    quantityChange: 1
  });
  assert.ok(missingReason.some((d) => d.field === 'reason'));

  const emptyReason = expectValidation(validateInventoryAdjustment, {
    productId: VALID_ID,
    quantityChange: 1,
    reason: '   '
  });
  assert.ok(emptyReason.some((d) => d.field === 'reason'));

  const longReason = 'a'.repeat(501);
  const tooLong = expectValidation(validateInventoryAdjustment, {
    productId: VALID_ID,
    quantityChange: 1,
    reason: longReason
  });
  assert.ok(tooLong.some((d) => d.field === 'reason'));

  const codePoints500 = '😀'.repeat(500);
  assert.equal(
    validateInventoryAdjustment({ productId: VALID_ID, quantityChange: 1, reason: codePoints500 }).reason,
    codePoints500
  );

  const unknown = expectValidation(validateInventoryAdjustment, {
    productId: VALID_ID,
    quantityChange: 1,
    reason: 'ok',
    stock: 1
  });
  assert.ok(unknown.some((d) => d.field === 'stock'));
});

test('validateIdempotencyKey exige formato, longitud y no repetición', () => {
  assert.equal(validateIdempotencyKey('abc-123._:XYZ'), 'abc-123._:XYZ');
  assert.equal(validateIdempotencyKey('a'.repeat(255)), 'a'.repeat(255));

  for (const bad of [undefined, null, 123, '', 'a'.repeat(256), 'bad key', 'bad+key', 'ñ']) {
    const details = expectValidation(validateIdempotencyKey, bad);
    assert.ok(details.some((d) => d.field === 'Idempotency-Key'));
  }

  const repeated = expectValidation(validateIdempotencyKey, ['a', 'b']);
  assert.ok(repeated.some((d) => d.field === 'Idempotency-Key'));
});

test('validateInventoryStockQuery exige productId y rechaza parámetros desconocidos/repetidos', () => {
  assert.deepEqual(validateInventoryStockQuery({ productId: VALID_ID }), { productId: VALID_ID });

  const missing = expectValidation(validateInventoryStockQuery, {});
  assert.ok(missing.some((d) => d.field === 'productId'));

  const unknown = expectValidation(validateInventoryStockQuery, { productId: VALID_ID, page: '1' });
  assert.ok(unknown.some((d) => d.field === 'page'));

  const repeated = expectValidation(validateInventoryStockQuery, { productId: [VALID_ID, VALID_ID] });
  assert.ok(repeated.some((d) => d.field === 'productId'));

  const badId = expectValidation(validateInventoryStockQuery, { productId: '123' });
  assert.ok(badId.some((d) => d.field === 'productId'));
});

test('validateInventoryMovementsQuery aplica defaults, límites y validaciones seguras', () => {
  assert.deepEqual(validateInventoryMovementsQuery({ productId: VALID_ID }), {
    productId: VALID_ID,
    page: 1,
    limit: 20
  });
  assert.deepEqual(validateInventoryMovementsQuery({ productId: VALID_ID, page: '2', limit: '100' }), {
    productId: VALID_ID,
    page: 2,
    limit: 100
  });

  for (const [query, field] of [
    [{ productId: VALID_ID, page: '0' }, 'page'],
    [{ productId: VALID_ID, limit: '101' }, 'limit'],
    [{ productId: VALID_ID, page: '01' }, 'page'],
    [{ productId: VALID_ID, limit: '1e2' }, 'limit'],
    [{ productId: VALID_ID, page: '-1' }, 'page'],
    [{ productId: VALID_ID, limit: [] }, 'limit'],
    [{ productId: VALID_ID, extra: 'x' }, 'extra'],
    [{}, 'productId']
  ]) {
    const details = expectValidation(validateInventoryMovementsQuery, query);
    assert.ok(details.some((d) => d.field === field), `debe fallar ${field} para ${JSON.stringify(query)}`);
  }
});
