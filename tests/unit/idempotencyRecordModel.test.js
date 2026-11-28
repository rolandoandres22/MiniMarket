import test from 'node:test';
import assert from 'node:assert/strict';

import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';

const BASE = {
  scope: 'inventory.entry:507f1f77bcf86cd799439011',
  key: 'abc-123',
  requestFingerprint: 'a'.repeat(64),
  fingerprintVersion: '1',
  resultStatus: 201,
  resultBody: { ok: true },
  resultRef: { movementId: '507f1f77bcf86cd799439099' },
  createdAt: new Date('2026-11-22T10:00:00.000Z')
};

async function validationFields(patch) {
  try {
    await new IdempotencyRecordModel({ ...BASE, ...patch }).validate();
    return [];
  } catch (error) {
    assert.ok(error.errors, 'se esperaba un ValidationError de Mongoose');
    return Object.keys(error.errors).sort();
  }
}

test('IdempotencyRecord expone campos ADR-003 y oculta metadatos internos en toJSON', () => {
  const record = new IdempotencyRecordModel(BASE);
  record._id = '507f1f77bcf86cd799439088';
  const json = record.toJSON();

  assert.equal(json.id, '507f1f77bcf86cd799439088');
  assert.equal(json.scope, BASE.scope);
  assert.equal(json.key, BASE.key);
  assert.equal(json.requestFingerprint, BASE.requestFingerprint);
  assert.equal(json.fingerprintVersion, '1');
  assert.equal(json.resultStatus, 201);
  assert.deepEqual(json.resultBody, { ok: true });
  assert.deepEqual(json.resultRef, { movementId: '507f1f77bcf86cd799439099' });
  assert.equal(new Date(json.createdAt).toISOString(), '2026-11-22T10:00:00.000Z');
  assert.equal(json._id, undefined);
  assert.equal(json.__v, undefined);
});

test('IdempotencyRecord requiere campos mínimos de identidad y fingerprint', async () => {
  let fields = [];
  try { await new IdempotencyRecordModel({}).validate(); } catch (e) { fields = Object.keys(e.errors || {}).sort(); }
  for (const required of ['scope', 'key', 'requestFingerprint', 'fingerprintVersion']) {
    assert.ok(fields.includes(required), `debe requerir ${required}`);
  }
  // createdAt tiene default; result* son opcionales para preparación de Inc 2
  assert.equal(fields.includes('createdAt'), false);
  assert.equal(fields.includes('resultStatus'), false);
  assert.equal(fields.includes('resultBody'), false);
  assert.equal(fields.includes('resultRef'), false);
});

test('IdempotencyRecord define índice único compuesto scope+key y no define TTL', () => {
  const indexes = IdempotencyRecordModel.schema.indexes();
  const unique = indexes.find(([fields, options]) =>
    fields.scope === 1 && fields.key === 1 && options?.unique === true
  );
  assert.ok(unique, 'debe existir índice único {scope,key}');

  for (const [, options] of indexes) {
    assert.equal(options?.expireAfterSeconds, undefined, 'no debe haber TTL');
  }
  // También revisar índices a nivel de path/field
  for (const path of Object.values(IdempotencyRecordModel.schema.paths)) {
    const opts = path.options || {};
    assert.equal(opts.expires, undefined, 'no debe haber expires en paths');
  }
});

test('IdempotencyRecord no usa timestamps automáticos de Mongoose', () => {
  assert.equal(IdempotencyRecordModel.schema.options.timestamps, false);
});
