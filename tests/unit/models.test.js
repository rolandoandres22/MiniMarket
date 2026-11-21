import test from 'node:test';
import assert from 'node:assert/strict';

import { UserModel } from '../../src/models/user.model.js';
import { SessionModel } from '../../src/models/session.model.js';
import { AdminIntegrityModel, ADMIN_INTEGRITY_ID } from '../../src/models/adminIntegrity.model.js';

test('User expone solo campos públicos en toJSON', () => {
  const user = new UserModel({
    firstName: 'Ana',
    lastName: 'Pérez',
    email: 'ANA@example.com',
    passwordHash: 'hash-secreto',
    role: 'seller'
  });
  user._id = '507f1f77bcf86cd799439011';

  const json = user.toJSON();

  assert.equal(json.email, 'ana@example.com');
  assert.equal(json.id, '507f1f77bcf86cd799439011');
  assert.equal(json.role, 'seller');
  assert.equal(json.isActive, true);
  assert.equal(json.passwordHash, undefined);
  assert.equal(json.__v, undefined);
  assert.equal(json._id, undefined);
});

test('Session define índice único de jti y TTL de expiresAt', () => {
  const indexes = SessionModel.schema.indexes();
  const jtiIndex = indexes.find(([fields]) => fields.jti === 1);
  const ttlIndex = indexes.find(([fields]) => fields.expiresAt === 1);

  assert.ok(jtiIndex, 'debe existir el índice único de jti');
  assert.equal(jtiIndex[1].unique, true);
  assert.ok(ttlIndex, 'debe existir el TTL de expiresAt');
  assert.equal(ttlIndex[1].expireAfterSeconds, 0);
});

test('AdminIntegrity es un singleton sin vencimiento', () => {
  const paths = Object.keys(AdminIntegrityModel.schema.paths);

  assert.ok(paths.includes('revision'));
  assert.equal(AdminIntegrityModel.schema.paths._id.options.default, ADMIN_INTEGRITY_ID);
  assert.ok(!paths.some((path) => /expire|ttl|lock|vencimiento/i.test(path)));
});
