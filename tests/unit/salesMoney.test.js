import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_SALE_MONEY_CENTS,
  calculateSaleTotals,
  calculateSaleTotalsOrThrow,
  parseSalesDiscountPercentage
} from '../../src/utils/salesMoney.js';

const ITEM = (quantity, unitPriceCents) => ({ productId: 'a'.repeat(24), quantity, unitPriceCents });

function detailsFor(dto) {
  const details = [];
  const result = calculateSaleTotals(dto, details);
  return { result, details };
}

test('calcula subtotal, descuento fijo y total con enteros seguros', () => {
  const { result, details } = detailsFor({
    items: [ITEM(2, 1000)],
    discount: { type: 'fixed', value: 250 }
  });

  assert.deepEqual(details, []);
  assert.equal(result.items[0].subtotalCents, 2000);
  assert.equal(result.subtotalTotalCents, 2000);
  assert.equal(result.discount.amountCents, 250);
  assert.equal(result.totalCents, 1750);
});

test('descuento porcentual aplica half-up una sola vez', () => {
  const halfCent = detailsFor({
    items: [ITEM(1, 1)],
    discount: { type: 'percentage', value: 50.00 }
  });
  assert.deepEqual(halfCent.details, []);
  assert.equal(halfCent.result.discount.amountCents, 1);
  assert.equal(halfCent.result.totalCents, 0);

  const usual = detailsFor({
    items: [ITEM(1, 1000)],
    discount: { type: 'percentage', value: 12.5 }
  });
  assert.equal(usual.result.discount.amountCents, 125);
  assert.equal(usual.result.totalCents, 875);

  assert.equal(parseSalesDiscountPercentage(100), 10000);
  assert.equal(parseSalesDiscountPercentage(0), 0);
  const invalid = [];
  assert.equal(parseSalesDiscountPercentage(100.01, invalid), undefined);
  assert.equal(invalid[0].field, 'discount.value');
});

test('acepta cero y los máximos del contrato', () => {
  const zero = detailsFor({
    items: [ITEM(1, 0)],
    discount: { type: 'fixed', value: 0 }
  });
  assert.deepEqual(zero.details, []);
  assert.equal(zero.result.totalCents, 0);

  const max = detailsFor({
    items: [ITEM(999999999, 1)],
    discount: { type: 'fixed', value: 0 }
  });
  assert.deepEqual(max.details, []);
  assert.equal(max.result.subtotalTotalCents, MAX_SALE_MONEY_CENTS);
  assert.equal(max.result.totalCents, MAX_SALE_MONEY_CENTS);
});

test('rechaza descuento mayor al subtotal y montos fuera de rango', () => {
  const tooMuch = detailsFor({
    items: [ITEM(1, 100)],
    discount: { type: 'fixed', value: 101 }
  });
  assert.equal(tooMuch.result, undefined);
  assert.ok(tooMuch.details.some((detail) => detail.field === 'discount'));
  assert.throws(
    () => calculateSaleTotalsOrThrow({
      items: [ITEM(1, 100)],
      discount: { type: 'fixed', value: 101 }
    }),
    (error) => error.status === 400 && error.code === 'VALIDATION_ERROR'
  );

  const percentage = detailsFor({
    items: [ITEM(1, 100)],
    discount: { type: 'percentage', value: 101 }
  });
  assert.equal(percentage.result, undefined);
  assert.ok(percentage.details.some((detail) => detail.field === 'discount.value'));
});

test('un descuento elevado no oculta subtotal intermedio fuera de rango (R06-S03)', () => {
  const { result, details } = detailsFor({
    items: [ITEM(1, MAX_SALE_MONEY_CENTS), ITEM(1, 1)],
    discount: { type: 'fixed', value: MAX_SALE_MONEY_CENTS }
  });

  assert.equal(result, undefined);
  assert.ok(details.some((detail) => detail.field === 'subtotalTotalCents'));

  const perItem = detailsFor({
    items: [ITEM(2, MAX_SALE_MONEY_CENTS)],
    discount: { type: 'fixed', value: 0 }
  });
  assert.ok(perItem.details.some((detail) => detail.field === 'items[0].subtotalCents'));
});

test('valida cantidad y precio unitario de cada renglón antes de calcular', () => {
  const { result, details } = detailsFor({
    items: [ITEM(0, 10), ITEM(1, -1)],
    discount: { type: 'fixed', value: 0 }
  });
  assert.equal(result, undefined);
  assert.ok(details.some((detail) => detail.field === 'items[0].quantity'));
  assert.ok(details.some((detail) => detail.field === 'items[1].unitPriceCents'));
});
