import test from 'node:test';
import assert from 'node:assert/strict';

import { createCsrfService, CSRF_TTL_MS } from '../../src/services/csrf.service.js';

const SECRET = 'd'.repeat(40);

test('emite y verifica un token firmado sin exponer el jti', () => {
  const service = createCsrfService({ jwtSecret: SECRET });
  const jti = 'jti-sesion-A';
  const now = 1_700_000_000_000;
  const token = service.issue(jti, now);
  const [nonce, exp, signature] = token.split('.');

  assert.equal(token.split('.').length, 3);
  assert.ok(nonce.length > 0);
  assert.equal(Number(exp), now + CSRF_TTL_MS);
  assert.ok(signature.length > 0);
  assert.equal(token.includes(jti), false);
  assert.equal(service.verify(token, jti, now), true);
});

test('rechaza firma alterada, expiración y token de otra sesión', () => {
  const service = createCsrfService({ jwtSecret: SECRET });
  const now = 1_700_000_000_000;
  const tokenA = service.issue('jti-A', now);
  const [nonce, exp, signature] = tokenA.split('.');

  assert.equal(service.verify(`${nonce}.${exp}.${signature.slice(0, -1)}x`, 'jti-A', now), false);
  assert.equal(service.verify(tokenA, 'jti-A', now + CSRF_TTL_MS + 1), false);
  assert.equal(service.verify(tokenA, 'jti-B', now), false);
  assert.equal(service.verify('malformado', 'jti-A', now), false);
  assert.equal(service.verify(undefined, 'jti-A', now), false);
});

test('la clave derivada depende del jti y del secreto', () => {
  const service = createCsrfService({ jwtSecret: SECRET });
  const other = createCsrfService({ jwtSecret: 'e'.repeat(40) });

  assert.notDeepEqual(service.deriveKey('jti-A'), service.deriveKey('jti-B'));
  assert.notDeepEqual(service.deriveKey('jti-A'), other.deriveKey('jti-A'));
});
