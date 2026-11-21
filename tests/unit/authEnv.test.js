import test from 'node:test';
import assert from 'node:assert/strict';

import { loadEnv, ConfigError, MIN_JWT_SECRET_LENGTH } from '../../src/config/env.js';

const baseEnv = {
  MONGODB_URI: 'mongodb://localhost:27017/minimarket',
  JWT_SECRET: 'b'.repeat(MIN_JWT_SECRET_LENGTH)
};

test('aplica defaults de autenticación y deja vacías las variables de seed', () => {
  const config = loadEnv(baseEnv);

  assert.equal(config.loginRateLimitMax, 5);
  assert.equal(config.loginRateLimitWindowMs, 900000);
  assert.equal(config.csrfCookieDomain, '');
  assert.equal(config.seedAdminEmail, '');
  assert.equal(config.seedAdminPassword, '');
  assert.equal(config.seedAdminFirstName, '');
  assert.equal(config.seedAdminLastName, '');
});

test('normaliza las variables nuevas de autenticación', () => {
  const config = loadEnv({
    ...baseEnv,
    LOGIN_RATE_LIMIT_MAX: '3',
    LOGIN_RATE_LIMIT_WINDOW_MS: '60000',
    CSRF_COOKIE_DOMAIN: '.example.com',
    SEED_ADMIN_EMAIL: 'Admin@Example.COM',
    SEED_ADMIN_PASSWORD: 'semilla-segura-123',
    SEED_ADMIN_FIRST_NAME: ' Ana ',
    SEED_ADMIN_LAST_NAME: ' Pérez '
  });

  assert.equal(config.loginRateLimitMax, 3);
  assert.equal(config.loginRateLimitWindowMs, 60000);
  assert.equal(config.csrfCookieDomain, '.example.com');
  assert.equal(config.seedAdminEmail, 'admin@example.com');
  assert.equal(config.seedAdminPassword, 'semilla-segura-123');
  assert.equal(config.seedAdminFirstName, 'Ana');
  assert.equal(config.seedAdminLastName, 'Pérez');
});

test('rechaza valores inválidos sin imprimir secretos', () => {
  for (const env of [
    { LOGIN_RATE_LIMIT_MAX: '0' },
    { LOGIN_RATE_LIMIT_WINDOW_MS: 'abc' },
    { CSRF_COOKIE_DOMAIN: '*' },
    { SEED_ADMIN_EMAIL: 'no-es-email' },
    { SEED_ADMIN_PASSWORD: 'corta' }
  ]) {
    assert.throws(() => loadEnv({ ...baseEnv, ...env }), ConfigError);
  }

  assert.throws(
    () => loadEnv({ ...baseEnv, SEED_ADMIN_PASSWORD: 'abc' }),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.ok(!error.messages.join(' ').includes('abc'));
      return true;
    }
  );
});
