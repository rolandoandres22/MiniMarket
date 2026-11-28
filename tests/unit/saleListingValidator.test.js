import test from 'node:test';
import assert from 'node:assert/strict';

import { validateSaleListing } from '../../src/validators/saleListing.validator.js';

function errorOf(query) {
  try {
    validateSaleListing(query);
  } catch (error) {
    return error;
  }
  assert.fail('validateSaleListing debió rechazar la consulta');
}

test('D32-01: defaults y enteros canónicos de page/limit', () => {
  assert.deepEqual(validateSaleListing(), { page: 1, limit: 20 });
  assert.deepEqual(validateSaleListing({}), { page: 1, limit: 20 });
  assert.deepEqual(validateSaleListing({ page: '2', limit: '100' }), { page: 2, limit: 100 });
  assert.deepEqual(validateSaleListing({ page: 7, limit: 1 }), { page: 7, limit: 1 });
});

test('D32-02: page/limit inválidos usan 400 VALIDATION_ERROR con details', () => {
  for (const [field, value] of [
    ['page', '0'],
    ['page', '-1'],
    ['page', '01'],
    ['page', '1e2'],
    ['page', '1.5'],
    ['page', ''],
    ['page', ['2']],
    ['page', Number.MAX_SAFE_INTEGER + 1],
    ['limit', '0'],
    ['limit', '101'],
    ['limit', '+5'],
    ['limit', []]
  ]) {
    const error = errorOf({ [field]: value });
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details.some((detail) => detail.field === field), `${field} sin detail`);
    assert.ok(error.details.every((detail) => typeof detail.message === 'string'));
  }
});

test('D32-03: no se admiten filtros nuevos ni parámetros repetidos', () => {
  for (const query of [
    { sellerId: '507f1f77bcf86cd799439088' },
    { status: 'cancelled' },
    { q: 'cliente' },
    { from: '2026-01-01T00:00:00Z' },
    { page: '2', limit: '3', extra: 'x' }
  ]) {
    const error = errorOf(query);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details.some((detail) => detail.field in query));
  }
});
