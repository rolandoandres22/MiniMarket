import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

import { createTokenService, SESSION_TTL_SECONDS } from '../../src/services/token.service.js';

const SECRET = 'c'.repeat(40);

test('emite HS256 con claims correctos y expira a las 8 horas', () => {
  const service = createTokenService({ jwtSecret: SECRET });
  const { token, jti, iat, exp, expiresAt } = service.issueToken({ userId: 'user-1', role: 'admin' });
  const decoded = jwt.decode(token, { complete: true });

  assert.equal(decoded.header.alg, 'HS256');
  assert.equal(decoded.payload.sub, 'user-1');
  assert.equal(decoded.payload.jti, jti);
  assert.equal(decoded.payload.role, 'admin');
  assert.equal(exp - iat, SESSION_TTL_SECONDS);
  assert.equal(expiresAt.getTime(), exp * 1000);
  assert.equal(decoded.payload.exp - decoded.payload.iat, 28800);
});

test('verifica el token y rechaza alteraciones y otro algoritmo', () => {
  const service = createTokenService({ jwtSecret: SECRET });
  const { token } = service.issueToken({ userId: 'user-1', role: 'seller' });

  assert.equal(service.verifyToken(token).role, 'seller');
  assert.throws(() => service.verifyToken(`${token}x`), (error) => error.code === 'UNAUTHORIZED');
  assert.throws(() => service.verifyToken('no.es.un.jwt'), (error) => error.code === 'UNAUTHORIZED');

  const otherAlgorithm = jwt.sign({ sub: 'user-1', role: 'admin' }, SECRET, { algorithm: 'HS512' });
  assert.throws(() => service.verifyToken(otherAlgorithm), (error) => error.code === 'UNAUTHORIZED');
});

test('genera jti únicos y exige secreto configurado', () => {
  const service = createTokenService({ jwtSecret: SECRET });
  const a = service.issueToken({ userId: 'u', role: 'seller' });
  const b = service.issueToken({ userId: 'u', role: 'seller' });

  assert.notEqual(a.jti, b.jti);
  assert.throws(() => createTokenService({ jwtSecret: '' }).issueToken({ userId: 'u', role: 'seller' }));
});
