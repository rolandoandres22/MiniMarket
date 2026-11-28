import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SALES_CONFIRM_FINGERPRINT_VERSION,
  SALES_PREVIEW_FINGERPRINT_VERSION,
  buildSalesPreviewFingerprint,
  buildSalesRequestFingerprint,
  sortSaleItems
} from '../../src/utils/salesFingerprint.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const DTO = {
  items: [{ productId: B, quantity: 2 }, { productId: A, quantity: 1 }],
  discount: { type: 'fixed', value: 100 },
  paymentMethod: 'cash',
  acceptsNegativeStock: false,
  revisionToken: 'token.opaco'
};

test('sortSaleItems ordena por productId sin depender del orden recibido', () => {
  assert.deepEqual(
    sortSaleItems(DTO.items).map((item) => item.productId),
    [A, B]
  );
});

test('requestFingerprint es equivalente ante distinto orden de items y propiedades', () => {
  const left = buildSalesRequestFingerprint(DTO);
  const right = buildSalesRequestFingerprint({
    ...DTO,
    items: [
      { quantity: 1, productId: A.toLowerCase() },
      { quantity: 2, productId: B.toUpperCase() }
    ]
  });

  assert.equal(left.requestFingerprint, right.requestFingerprint);
  assert.equal(left.fingerprintVersion, SALES_CONFIRM_FINGERPRINT_VERSION);
  assert.match(left.requestFingerprint, /^[a-f0-9]{64}$/);
  assert.ok(left.canonicalRequest.includes(`"fingerprintVersion":"${SALES_CONFIRM_FINGERPRINT_VERSION}"`));
  assert.ok(left.canonicalRequest.indexOf(`"productId":"${A}"`) < left.canonicalRequest.indexOf(`"productId":"${B}"`));
});

test('requestFingerprint cambia con token alterado y con cualquier dato comercial', () => {
  const base = buildSalesRequestFingerprint(DTO).requestFingerprint;
  const altered = buildSalesRequestFingerprint({ ...DTO, revisionToken: 'token.alterado' });
  assert.notEqual(base, altered.requestFingerprint);

  assert.notEqual(base, buildSalesRequestFingerprint({
    ...DTO,
    items: [{ productId: B, quantity: 3 }, { productId: A, quantity: 1 }]
  }).requestFingerprint);
  assert.notEqual(base, buildSalesRequestFingerprint({
    ...DTO,
    paymentMethod: 'credit'
  }).requestFingerprint);
});

test('previewFingerprint usa versión explícita y no incluye el token', () => {
  const preview = buildSalesPreviewFingerprint(DTO);
  assert.equal(preview.fingerprintVersion, SALES_PREVIEW_FINGERPRINT_VERSION);
  assert.equal(preview.canonicalRequest.includes('revisionToken'), false);
  assert.notEqual(preview.requestFingerprint, buildSalesRequestFingerprint(DTO).requestFingerprint);
});
