import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INVENTORY_FINGERPRINT_VERSION,
  buildAdjustmentFingerprintPayload,
  buildEntryFingerprintPayload,
  buildInventoryFingerprint,
  canonicalizeJsonValue,
  sha256Hex
} from '../../src/utils/inventoryIdempotency.js';

const PID = '507f1f77bcf86cd799439011';

test('fingerprint de entry es determinista e independiente del orden de propiedades recibido', () => {
  const a = buildInventoryFingerprint({
    operation: 'inventory.entry',
    body: { productId: PID, quantity: 10 }
  });
  const b = buildInventoryFingerprint({
    operation: 'inventory.entry',
    body: { quantity: 10, productId: PID }
  });
  assert.equal(a.requestFingerprint, b.requestFingerprint);
  assert.equal(a.canonicalRequest, b.canonicalRequest);
  assert.equal(a.fingerprintVersion, INVENTORY_FINGERPRINT_VERSION);
  assert.match(a.requestFingerprint, /^[a-f0-9]{64}$/);
});

test('payloads semánticamente diferentes producen huellas diferentes', () => {
  const base = buildEntryFingerprintPayload({ productId: PID, quantity: 10 });
  const diffQty = buildEntryFingerprintPayload({ productId: PID, quantity: 11 });
  const diffProduct = buildEntryFingerprintPayload({ productId: '507f1f77bcf86cd799439012', quantity: 10 });
  assert.notEqual(base.requestFingerprint, diffQty.requestFingerprint);
  assert.notEqual(base.requestFingerprint, diffProduct.requestFingerprint);
});

test('ajuste: motivo normalizado por trim antes de huella; cambio de motivo/cantidad/producto cambia huella', () => {
  const base = buildAdjustmentFingerprintPayload({
    productId: PID,
    quantityChange: -2,
    reason: 'Rotura'
  });
  const sameAfterTrim = buildInventoryFingerprint({
    operation: 'inventory.adjustment',
    body: { productId: PID, quantityChange: -2, reason: 'Rotura' }
  });
  const diffReason = buildAdjustmentFingerprintPayload({
    productId: PID,
    quantityChange: -2,
    reason: 'Robo'
  });
  const diffQty = buildAdjustmentFingerprintPayload({
    productId: PID,
    quantityChange: -3,
    reason: 'Rotura'
  });
  assert.equal(base.requestFingerprint, sameAfterTrim.requestFingerprint);
  assert.notEqual(base.requestFingerprint, diffReason.requestFingerprint);
  assert.notEqual(base.requestFingerprint, diffQty.requestFingerprint);
});

test('canonicalización distingue omisión de null y preserva tipos JSON', () => {
  const omitted = canonicalizeJsonValue({ a: 1, b: undefined });
  const withNull = canonicalizeJsonValue({ a: 1, b: null });
  const absent = canonicalizeJsonValue({ a: 1 });
  assert.equal(omitted, absent);
  assert.notEqual(omitted, withNull);

  assert.equal(canonicalizeJsonValue({ n: 1, s: '1', b: true, z: null }), '{"b":true,"n":1,"s":"1","z":null}');
});

test('la representación canónica no incluye campos sensibles ajenos al contrato', () => {
  const { canonicalRequest } = buildEntryFingerprintPayload({ productId: PID, quantity: 1 });
  for (const sensitive of ['Idempotency-Key', 'authorization', 'cookie', 'password', 'token', 'secret']) {
    assert.equal(canonicalRequest.includes(sensitive), false, `no debe incluir ${sensitive}`);
  }
  assert.ok(canonicalRequest.includes('"fingerprintVersion":"1"'));
  assert.ok(canonicalRequest.includes('"operation":"inventory.entry"'));
  assert.ok(canonicalRequest.includes(`"productId":"${PID}"`));
  assert.ok(canonicalRequest.includes('"quantity":1'));
});

test('sha256Hex es estable para la misma entrada canónica', () => {
  const input = canonicalizeJsonValue({ x: 1 });
  assert.equal(sha256Hex(input), sha256Hex(input));
});
