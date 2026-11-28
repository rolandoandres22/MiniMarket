import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateSaleRequest,
  validateSalePreviewRequest,
  SALE_PAYMENT_METHODS
} from '../../src/validators/sale.validator.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';

function base(overrides = {}) {
  return {
    items: [
      { productId: B, quantity: 2 },
      { productId: A, quantity: 1 }
    ],
    discount: { type: 'fixed', value: 100 },
    paymentMethod: 'cash',
    ...overrides
  };
}

function errorDetails(body) {
  try {
    validateSaleRequest(body);
    return [];
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return error.details;
  }
}

test('validateSaleRequest normaliza a orden canónico y acepta los cuatro medios de pago', () => {
  for (const paymentMethod of SALE_PAYMENT_METHODS) {
    const dto = validateSaleRequest(base({ paymentMethod }));
    assert.deepEqual(dto.items.map((item) => item.productId), [A, B]);
    assert.equal(dto.paymentMethod, paymentMethod);
    assert.equal(dto.acceptsNegativeStock, false);
    assert.deepEqual(dto.discount, { type: 'fixed', value: 100 });
  }
});

test('productos duplicados producen 400 con detalle por índice (R13-S01)', () => {
  const details = errorDetails(base({
    items: [{ productId: A, quantity: 1 }, { productId: A.toUpperCase(), quantity: 2 }]
  }));
  assert.ok(details.some((detail) => detail.field === 'items[1].productId'));
});

test('límites técnicos de cantidad y arreglo (R13-S02)', () => {
  const zero = errorDetails(base({ items: [{ productId: A, quantity: 0 }] }));
  assert.ok(zero.some((detail) => detail.field === 'items[0].quantity'));

  const notSafe = errorDetails(base({ items: [{ productId: A, quantity: Number.MAX_SAFE_INTEGER + 1 }] }));
  assert.ok(notSafe.some((detail) => detail.field === 'items[0].quantity'));

  const empty = errorDetails(base({ items: [] }));
  assert.ok(empty.some((detail) => detail.field === 'items'));

  const tooMany = errorDetails(base({
    items: Array.from({ length: 101 }, (_, index) => ({
      productId: index.toString(16).padStart(24, '0'),
      quantity: 1
    }))
  }));
  assert.ok(tooMany.some((detail) => detail.field === 'items'));
});

test('enums, campos desconocidos y sobre ADR-008 (R13-S03)', () => {
  const payment = errorDetails(base({ paymentMethod: 'cheque' }));
  assert.ok(payment.some((detail) => detail.field === 'paymentMethod'));

  const technical = errorDetails(base({ priceRevision: 1 }));
  assert.ok(technical.some((detail) => detail.field === 'priceRevision'));

  const itemField = errorDetails(base({
    items: [{ productId: A, quantity: 1, unitPriceCents: 100 }]
  }));
  assert.ok(itemField.some((detail) => detail.field === 'items[0].unitPriceCents'));

  const discountField = errorDetails(base({
    discount: { type: 'fixed', value: 1, amountCents: 1 }
  }));
  assert.ok(discountField.some((detail) => detail.field === 'discount.amountCents'));
});

test('descuentos fijo y porcentual válidos; porcentaje fuera de rango se rechaza', () => {
  assert.deepEqual(validateSaleRequest(base({ discount: { type: 'percentage', value: 12.5 } })).discount, {
    type: 'percentage',
    value: 12.5
  });

  const details = errorDetails(base({ discount: { type: 'percentage', value: 100.01 } }));
  assert.ok(details.some((detail) => detail.field === 'discount.value'));
});

test('revisionToken es opaco: se acepta como cadena y cualquier campo técnico se rechaza', () => {
  const dto = validateSaleRequest(base({ revisionToken: 'abc.def.123' }));
  assert.equal(dto.revisionToken, 'abc.def.123');

  const details = errorDetails(base({ stockRevision: 2 }));
  assert.ok(details.some((detail) => detail.field === 'stockRevision'));
});

function previewDetails(body) {
  try {
    validateSalePreviewRequest(body);
    return [];
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return error.details;
  }
}

test('validateSalePreviewRequest normaliza, ordena y conserva los cuatro medios de pago (I3.1)', () => {
  for (const paymentMethod of SALE_PAYMENT_METHODS) {
    const dto = validateSalePreviewRequest(base({ paymentMethod }));
    assert.deepEqual(dto.items.map((item) => item.productId), [A, B]);
    assert.equal(dto.paymentMethod, paymentMethod);
    assert.equal(dto.acceptsNegativeStock, false);
    assert.equal(dto.revisionToken, undefined);
  }
});

test('el preview rechaza revisionToken, duplicados y campos técnicos (R13)', () => {
  const token = previewDetails(base({ revisionToken: 'abc.def.123' }));
  assert.ok(token.some((detail) => detail.field === 'revisionToken'));

  const duplicate = previewDetails(base({
    items: [{ productId: A, quantity: 1 }, { productId: A.toUpperCase(), quantity: 2 }]
  }));
  assert.ok(duplicate.some((detail) => detail.field === 'items[1].productId'));

  const technical = previewDetails(base({ priceRevision: 1 }));
  assert.ok(technical.some((detail) => detail.field === 'priceRevision'));

  const flag = previewDetails(base({ acceptsNegativeStock: 'sí' }));
  assert.ok(flag.some((detail) => detail.field === 'acceptsNegativeStock'));
});

test('el preview valida límites de renglones, enum de pago y descuento (R13-S02/S03)', () => {
  const zero = previewDetails(base({ items: [{ productId: A, quantity: 0 }] }));
  assert.ok(zero.some((detail) => detail.field === 'items[0].quantity'));

  const empty = previewDetails(base({ items: [] }));
  assert.ok(empty.some((detail) => detail.field === 'items'));

  const payment = previewDetails(base({ paymentMethod: 'cheque' }));
  assert.ok(payment.some((detail) => detail.field === 'paymentMethod'));

  const discount = previewDetails(base({ discount: { type: 'percentage', value: 100.01 } }));
  assert.ok(discount.some((detail) => detail.field === 'discount.value'));
});
