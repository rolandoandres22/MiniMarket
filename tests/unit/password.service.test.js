import test from 'node:test';
import assert from 'node:assert/strict';

import { hashPassword, comparePassword, compareWithDummy, DUMMY_HASH } from '../../src/services/password.service.js';

test('genera un hash bcrypt con salt y lo compara correctamente', async () => {
  const hash = await hashPassword('abc12345');

  assert.match(hash, /^\$2[aby]\$10\$/);
  assert.notEqual(hash, 'abc12345');
  assert.equal(await comparePassword('abc12345', hash), true);
  assert.equal(await comparePassword('otra1234', hash), false);
  assert.notEqual(hash, await hashPassword('abc12345'), 'cada hash debe tener salt propio');
});

test('rechaza contraseñas mayores a 72 bytes', async () => {
  await assert.rejects(() => hashPassword('a'.repeat(73)), (error) => {
    assert.equal(error.code, 'VALIDATION_ERROR');
    return true;
  });
  await assert.rejects(() => comparePassword('a'.repeat(73), DUMMY_HASH));
});

test('compara con un hash dummy para emails inexistentes', async () => {
  assert.equal(await compareWithDummy('abc12345'), false);
  assert.match(DUMMY_HASH, /^\$2b\$10\$/);
});
