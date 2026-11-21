import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import request from 'supertest';

import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';

function createCapturingLogger() {
  const chunks = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    }
  });

  return {
    logger: createLogger({ level: 'info', destination: stream }),
    output: () => chunks.join('')
  };
}

test('el log de la petición incluye requestId y no registra credenciales', async () => {
  const { logger, output } = createCapturingLogger();
  const app = createApp({ logger, includeTestRoutes: true });

  await request(app)
    .get('/api/health')
    .set('Authorization', 'Bearer token-secreto-123')
    .set('Cookie', 'session=cookie-secreto')
    .set('X-Request-Id', 'req-abc-123');

  await new Promise((resolve) => setImmediate(resolve));

  const logs = output();
  assert.match(logs, /req-abc-123/);
  assert.ok(!logs.includes('token-secreto-123'));
  assert.ok(!logs.includes('cookie-secreto'));
});

test('Pino redacta campos sensibles en objetos estructurados', async () => {
  const { logger, output } = createCapturingLogger();

  logger.info(
    {
      password: 'clave-secreta',
      passwordHash: 'hash-secreto',
      nested: { token: 'token-anidado', jwt: 'jwt-anidado' }
    },
    'prueba de redacción'
  );

  const logs = output();
  assert.ok(logs.includes('[REDACTED]'));
  assert.ok(!logs.includes('clave-secreta'));
  assert.ok(!logs.includes('hash-secreto'));
  assert.ok(!logs.includes('token-anidado'));
  assert.ok(!logs.includes('jwt-anidado'));
});
