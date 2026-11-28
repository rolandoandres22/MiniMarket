import test from 'node:test';
import assert from 'node:assert/strict';

import { loadEnv, ConfigError, MIN_JWT_SECRET_LENGTH } from '../../src/config/env.js';

const baseEnv = {
  MONGODB_URI: 'mongodb://localhost:27017/minimarket',
  JWT_SECRET: 'a'.repeat(MIN_JWT_SECRET_LENGTH)
};

function expectConfigError(env, matcher) {
  assert.throws(
    () => loadEnv(env),
    (error) => {
      assert.ok(error instanceof ConfigError, 'debe ser ConfigError');
      assert.ok(
        error.messages.some((message) => matcher.test(message)),
        `Mensajes recibidos: ${error.messages.join(' | ')}`
      );
      return true;
    }
  );
}

test('aplica valores por defecto con el mínimo obligatorio', () => {
  const config = loadEnv(baseEnv);

  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.port, 3000);
  assert.equal(config.rateLimitWindowMs, 900000);
  assert.equal(config.rateLimitMax, 300);
  assert.equal(config.logLevel, 'info');
  assert.equal(config.trustProxy, false);
  assert.deepEqual(config.corsOrigins, []);
});

test('normaliza valores personalizados válidos', () => {
  const config = loadEnv({
    ...baseEnv,
    NODE_ENV: 'test',
    PORT: '4100',
    CORS_ORIGINS: 'http://localhost:5173, https://app.example.com',
    RATE_LIMIT_WINDOW_MS: '60000',
    RATE_LIMIT_MAX: '50',
    LOG_LEVEL: 'debug',
    TRUST_PROXY: '10.0.0.0/8, 192.168.1.10'
  });

  assert.equal(config.nodeEnv, 'test');
  assert.equal(config.port, 4100);
  assert.deepEqual(config.corsOrigins, ['http://localhost:5173', 'https://app.example.com']);
  assert.equal(config.rateLimitWindowMs, 60000);
  assert.equal(config.rateLimitMax, 50);
  assert.equal(config.logLevel, 'debug');
  assert.deepEqual(config.trustProxy, ['10.0.0.0/8', '192.168.1.10']);
  assert.ok(Object.isFrozen(config.trustProxy));
});

test('rechaza la falta de MONGODB_URI', () => {
  expectConfigError({ JWT_SECRET: baseEnv.JWT_SECRET }, /MONGODB_URI/);
});

test('rechaza la falta de JWT_SECRET', () => {
  expectConfigError({ MONGODB_URI: baseEnv.MONGODB_URI }, /JWT_SECRET/);
});

test('rechaza una URI de MongoDB con formato inválido', () => {
  expectConfigError(
    { ...baseEnv, MONGODB_URI: 'http://localhost:27017/minimarket' },
    /MONGODB_URI/
  );
});

test('rechaza puertos inválidos', () => {
  for (const port of ['abc', '0', '65536', '-1', '3.5']) {
    expectConfigError({ ...baseEnv, PORT: port }, /PORT/);
  }
});

test('rechaza un JWT_SECRET demasiado corto sin mostrar su valor', () => {
  const shortSecret = 'secreto-corto-unico';

  assert.throws(
    () => loadEnv({ ...baseEnv, JWT_SECRET: shortSecret }),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.ok(error.messages.some((message) => /JWT_SECRET/.test(message)));
      assert.ok(!error.messages.join(' ').includes(shortSecret));
      return true;
    }
  );
});

test('rechaza comodines en CORS_ORIGINS', () => {
  expectConfigError({ ...baseEnv, CORS_ORIGINS: '*' }, /comodines/);
});

test('rechaza orígenes CORS con ruta o barra final', () => {
  expectConfigError({ ...baseEnv, CORS_ORIGINS: 'http://localhost:5173/' }, /CORS_ORIGINS/);
});

test('exige CORS_ORIGINS en producción', () => {
  expectConfigError({ ...baseEnv, NODE_ENV: 'production' }, /CORS_ORIGINS/);
});

test('rechaza un NODE_ENV desconocido', () => {
  expectConfigError({ ...baseEnv, NODE_ENV: 'staging' }, /NODE_ENV/);
});

test('rechaza un LOG_LEVEL desconocido', () => {
  expectConfigError({ ...baseEnv, LOG_LEVEL: 'verbose' }, /LOG_LEVEL/);
});

test('rechaza TRUST_PROXY=true por ser permisivo', () => {
  expectConfigError({ ...baseEnv, TRUST_PROXY: 'true' }, /TRUST_PROXY=true no está permitido/);
});

test('rechaza saltos numéricos en TRUST_PROXY', () => {
  for (const value of ['1', '2', '10']) {
    expectConfigError({ ...baseEnv, TRUST_PROXY: value }, /no admite saltos numéricos/);
  }
});

test('rechaza direcciones y prefijos CIDR inválidos en TRUST_PROXY', () => {
  for (const value of ['no-es-ip', '203.0.113.0/33', '::1/129', '10.0.0.0/x', 'loopback']) {
    expectConfigError({ ...baseEnv, TRUST_PROXY: value }, /TRUST_PROXY/);
  }
});

test('rechaza entradas vacías en TRUST_PROXY', () => {
  for (const value of ['10.0.0.0/8,', ',10.0.0.0/8', '10.0.0.0/8,,192.168.1.10']) {
    expectConfigError({ ...baseEnv, TRUST_PROXY: value }, /entrada vacía/);
  }
});

test('acepta IPv6 y elimina duplicados en TRUST_PROXY', () => {
  const config = loadEnv({
    ...baseEnv,
    TRUST_PROXY: '2001:db8::/32, ::1/128, 2001:db8::/32'
  });

  assert.deepEqual(config.trustProxy, ['2001:db8::/32', '::1/128']);
});
