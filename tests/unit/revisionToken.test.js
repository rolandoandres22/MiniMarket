import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import {
  REVISION_TOKEN_OP,
  REVISION_TOKEN_VERSION,
  SALES_PREVIEW_TTL_MS,
  derivePreviewKey,
  issueRevisionToken,
  tokenRevisionsMatch,
  verifyRevisionToken
} from '../../src/utils/revisionToken.js';
import { canonicalizeJsonValue } from '../../src/utils/inventoryIdempotency.js';

const SECRET = 'clave-de-prueba-con-al-menos-32-caracteres';
const OTHER_SECRET = 'otra-clave-de-prueba-con-32-caracteres';
const NOW = 1800000000000;
const USER = '507f1f77bcf86cd799439001';
const PID = '507f1f77bcf86cd799439011';

function payload(overrides = {}) {
  return {
    sub: USER,
    items: [{
      productId: PID,
      quantity: 1,
      unitPriceCents: 1000,
      priceRevision: 0,
      stockRevision: 0,
      deficitFinal: 0
    }],
    discount: { type: 'fixed', value: 0 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false,
    previewFingerprint: 'a'.repeat(64),
    ...overrides
  };
}

function issue(overrides = {}, options = {}) {
  return issueRevisionToken({
    payload: payload(overrides),
    jwtSecret: SECRET,
    now: NOW,
    ...options
  });
}

/** Firma un payload arbitrario para probar claims inválidos o JSON no canónico. */
function signRaw(canonicalPayload, secret = SECRET) {
  const payloadSegment = Buffer.from(canonicalPayload, 'utf8').toString('base64url');
  const expMatch = /"exp":(\d+)/.exec(canonicalPayload);
  const expSegment = expMatch ? expMatch[1] : String(NOW + SALES_PREVIEW_TTL_MS);
  const key = createHmac('sha256', secret).update('sales.preview|v1').digest();
  const signature = createHmac('sha256', key)
    .update(`${payloadSegment}.${expSegment}`)
    .digest('hex');
  return `${payloadSegment}.${expSegment}.${signature}`;
}

test('TTL es constante de diez minutos y el token tiene tres segmentos', () => {
  assert.equal(SALES_PREVIEW_TTL_MS, 600000);
  const token = issue();
  const parts = token.split('.');
  assert.equal(parts.length, 3);
  assert.match(parts[2], /^[0-9a-f]{64}$/);

  const verified = verifyRevisionToken(token, { jwtSecret: SECRET, now: NOW });
  assert.ok(verified);
  assert.equal(verified.exp - verified.iat, 600000);
  assert.equal(verified.v, REVISION_TOKEN_VERSION);
  assert.equal(verified.op, REVISION_TOKEN_OP);
  assert.equal(verified.sub, USER);
});

test('payload firmado es canónico y legible: HMAC firma, no cifra', () => {
  const token = issue();
  const decoded = Buffer.from(token.split('.')[0], 'base64url').toString('utf8');
  assert.equal(decoded, canonicalizeJsonValue(JSON.parse(decoded)));
  assert.ok(decoded.includes('"priceRevision":0'));
  assert.ok(decoded.includes('"stockRevision":0'));
  assert.ok(decoded.includes('"deficitFinal":0'));
});

test('firma alterada, payload alterado o segmento exp distinto se rechazan', () => {
  const token = issue();
  const [payloadSegment, expSegment, signature] = token.split('.');

  const alteredSignature = `${signature.slice(0, 62)}00`;
  assert.equal(verifyRevisionToken(`${payloadSegment}.${expSegment}.${alteredSignature}`, {
    jwtSecret: SECRET,
    now: NOW
  }), null);

  const otherPayload = Buffer.from(
    canonicalizeJsonValue({ ...payload(), items: [{ ...payload().items[0], quantity: 2 }] }),
    'utf8'
  ).toString('base64url');
  assert.equal(verifyRevisionToken(`${otherPayload}.${expSegment}.${signature}`, {
    jwtSecret: SECRET,
    now: NOW
  }), null);

  assert.equal(verifyRevisionToken(`${payloadSegment}.${Number(expSegment) + 1}.${signature}`, {
    jwtSecret: SECRET,
    now: NOW
  }), null);
});

test('expiración, usuario, versión, operación y canonicidad se validan', () => {
  const token = issue();
  assert.equal(verifyRevisionToken(token, { jwtSecret: SECRET, now: NOW + SALES_PREVIEW_TTL_MS }), null);
  assert.equal(verifyRevisionToken(token, { jwtSecret: SECRET, now: NOW, subject: 'otro-usuario' }), null);

  const wrongVersion = canonicalizeJsonValue({
    ...payload(),
    v: 2,
    op: REVISION_TOKEN_OP,
    iat: NOW,
    exp: NOW + SALES_PREVIEW_TTL_MS
  });
  assert.equal(verifyRevisionToken(signRaw(wrongVersion), { jwtSecret: SECRET, now: NOW }), null);

  const wrongOp = canonicalizeJsonValue({
    ...payload(),
    v: REVISION_TOKEN_VERSION,
    op: 'otra.operacion',
    iat: NOW,
    exp: NOW + SALES_PREVIEW_TTL_MS
  });
  assert.equal(verifyRevisionToken(signRaw(wrongOp), { jwtSecret: SECRET, now: NOW }), null);

  // Firma correcta sobre JSON no canónico: se rechaza por canonicidad.
  const nonCanonical = JSON.stringify({ ...payload(), iat: NOW, exp: NOW + SALES_PREVIEW_TTL_MS });
  assert.notEqual(nonCanonical, canonicalizeJsonValue(JSON.parse(nonCanonical)));
  assert.equal(verifyRevisionToken(signRaw(nonCanonical), { jwtSecret: SECRET, now: NOW }), null);
});

test('clave derivada de JWT_SECRET: rotación invalida tokens y secreto ausente falla', () => {
  const token = issue();
  assert.equal(verifyRevisionToken(token, { jwtSecret: OTHER_SECRET, now: NOW }), null);
  assert.notEqual(
    derivePreviewKey(SECRET).toString('hex'),
    derivePreviewKey(OTHER_SECRET).toString('hex')
  );
  assert.notEqual(issue({}, { jwtSecret: OTHER_SECRET }), token);
  assert.equal(verifyRevisionToken(token, { jwtSecret: '', now: NOW }), null);
  assert.throws(() => derivePreviewKey(''), (error) => error.status === 500);
});

test('A→B→A: token con revisión 0 se rechaza aunque el precio actual vuelva al original', () => {
  const token = issue();
  const verified = verifyRevisionToken(token, { jwtSecret: SECRET, now: NOW });
  const currentById = {
    [PID]: { priceRevision: 2, stockRevision: 0 }
  };

  assert.equal(tokenRevisionsMatch(verified, currentById), false);
  assert.equal(
    tokenRevisionsMatch(verified, { [PID]: { priceRevision: 0, stockRevision: 0 } }),
    true
  );
  assert.equal(
    tokenRevisionsMatch(verified, { [PID]: { priceRevision: 0, stockRevision: 1 } }),
    false
  );
});
