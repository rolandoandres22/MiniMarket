import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateLogin,
  validateCreateUser,
  validateUpdateUser,
  validateProfileUpdate,
  validateStatusUpdate,
  validatePasswordReset,
  validatePasswordChange,
  validatePagination,
  normalizeEmail
} from '../../src/validators/user.validator.js';

function fieldsOf(fn, value) {
  try {
    fn(value);
    return [];
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    return error.details.map((detail) => detail.field);
  }
}

test('normaliza emails a minúsculas y valida su formato', () => {
  assert.equal(normalizeEmail('  Admin@Example.COM '), 'admin@example.com');
  assert.deepEqual(fieldsOf(validateLogin, { email: 'invalido', password: 'abc12345' }), ['email']);
  assert.deepEqual(
    validateLogin({ email: ' Admin@Example.COM ', password: 'abc12345' }),
    { email: 'admin@example.com', password: 'abc12345' }
  );
});

test('valida contraseñas por bytes, letras y dígitos', () => {
  assert.deepEqual(fieldsOf(validateCreateUser, {
    firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', password: 'corta'
  }), ['password']);
  assert.deepEqual(fieldsOf(validateCreateUser, {
    firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', password: 'a'.repeat(73) + '1'
  }), ['password']);
  assert.deepEqual(fieldsOf(validateCreateUser, {
    firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', password: 'solo-letras'
  }), ['password']);
  assert.deepEqual(fieldsOf(validatePasswordReset, { newPassword: 'abc12345' }), []);
});

test('valida nombres, roles y estado', () => {
  assert.deepEqual(fieldsOf(validateCreateUser, {
    firstName: '  ', lastName: 'Pérez', email: 'ana@example.com', password: 'abc12345', role: 'admin'
  }), ['firstName']);
  assert.deepEqual(fieldsOf(validateCreateUser, {
    firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', password: 'abc12345', role: 'root'
  }), ['role']);
  assert.deepEqual(fieldsOf(validateUpdateUser, { isActive: 'true' }), ['isActive']);
  assert.deepEqual(fieldsOf(validateStatusUpdate, { isActive: 1 }), ['isActive']);
});

test('rechaza campos no permitidos en las rutas diferenciadas', () => {
  assert.deepEqual(fieldsOf(validateUpdateUser, { role: 'seller', password: 'abc12345' }), ['password']);
  assert.deepEqual(fieldsOf(validateProfileUpdate, { role: 'admin', firstName: 'Ana' }), ['role']);
  assert.deepEqual(fieldsOf(validateProfileUpdate, {}), ['body']);
});

test('valida cambio de contraseña propio', () => {
  assert.deepEqual(fieldsOf(validatePasswordChange, { newPassword: 'abc12345' }), ['currentPassword']);
  assert.deepEqual(fieldsOf(validatePasswordChange, { currentPassword: 'abc12345', newPassword: 'abc12345' }), []);
});

test('valida paginación con límites', () => {
  assert.deepEqual(validatePagination({}), { page: 1, limit: 20 });
  assert.deepEqual(validatePagination({ page: '2', limit: '10' }), { page: 2, limit: 10 });
  assert.deepEqual(fieldsOf(validatePagination, { page: 0 }), ['page']);
  assert.deepEqual(fieldsOf(validatePagination, { limit: 101 }), ['limit']);
});
