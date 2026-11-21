import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  connectTestDb,
  createTestUser,
  disconnectTestDb,
  resetAuthData,
  testEnvFor,
  testMongoUri
} from '../helpers/buildAuthApp.js';
import { UserModel } from '../../src/models/user.model.js';
import { AdminIntegrityModel, ADMIN_INTEGRITY_ID } from '../../src/models/adminIntegrity.model.js';
import { hashPassword } from '../../src/services/password.service.js';

const DB_NAME = 'minimarket_test_02_auth_seed';
const AVAILABLE = Boolean(testMongoUri(DB_NAME));
const runCli = promisify(execFile);

async function runSeed(env) {
  return runCli(process.execPath, ['scripts/seedAdmin.js'], {
    cwd: process.cwd(),
    env: { ...process.env, ...env }
  });
}

if (!AVAILABLE) {
  test('integración del seed omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('02-auth: seed manual del primer administrador', () => {
    let connected = false;
    const env = testEnvFor(DB_NAME);

    before(async () => {
      connected = await connectTestDb(DB_NAME);
      assert.ok(connected);
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetAuthData();
    });

    test('ejecutar el script dos veces no duplica ni sobrescribe el hash', async () => {
      const first = await runSeed(env);
      const stored = await UserModel.findOne({ email: env.SEED_ADMIN_EMAIL }).select('+passwordHash');

      assert.ok(stored);
      assert.equal(stored.role, 'admin');
      assert.equal(stored.isActive, true);
      assert.equal(stored.firstName, env.SEED_ADMIN_FIRST_NAME);
      assert.match(stored.passwordHash, /^\$2[aby]\$10\$/);

      const second = await runSeed(env);
      const after = await UserModel.findOne({ email: env.SEED_ADMIN_EMAIL }).select('+passwordHash');

      assert.equal(after.passwordHash, stored.passwordHash);
      assert.equal(after._id.toString(), stored._id.toString());
      assert.equal(await UserModel.countDocuments(), 1);
      assert.ok(await AdminIntegrityModel.findById(ADMIN_INTEGRITY_ID));

      const output = `${first.stdout}${first.stderr}${second.stdout}${second.stderr}`;
      assert.equal(output.includes(env.SEED_ADMIN_PASSWORD), false);
      assert.equal(output.includes(stored.passwordHash), false);
    });

    test('un usuario preexistente con el mismo email conserva su contraseña', async () => {
      const passwordHash = await hashPassword('contrasena-previa1');
      await createTestUser({
        email: env.SEED_ADMIN_EMAIL.toUpperCase(),
        password: 'contrasena-previa1',
        role: 'seller'
      });
      await UserModel.updateOne({ email: env.SEED_ADMIN_EMAIL }, { $set: { passwordHash, role: 'seller' } });

      await runSeed(env);

      const stored = await UserModel.findOne({ email: env.SEED_ADMIN_EMAIL }).select('+passwordHash');
      assert.equal(stored.passwordHash, passwordHash);
      assert.equal(stored.role, 'seller');
      assert.equal(await UserModel.countDocuments(), 1);
    });

    test('el seed valida los datos antes de conectarse y no revela el secreto', async () => {
      const invalid = { ...env, SEED_ADMIN_PASSWORD: 'corta' };
      const result = await runCli(process.execPath, ['scripts/seedAdmin.js'], {
        cwd: process.cwd(),
        env: { ...process.env, ...invalid }
      }).catch((error) => error);

      assert.equal(result.code, 1, 'el CLI debe fallar con credenciales inválidas');
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
      assert.equal(output.includes('corta'), false);
      assert.equal(output.includes(invalid.SEED_ADMIN_PASSWORD), false);
      assert.match(output, /SEED_ADMIN_PASSWORD|contraseña|password/i);
    });
  });
}
