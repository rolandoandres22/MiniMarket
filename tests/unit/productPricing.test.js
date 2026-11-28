import test from 'node:test';
import assert from 'node:assert/strict';

import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { fieldError, validationError } from '../../src/utils/httpError.js';
import {
  expandDecimalExponential,
  parseProfitPercentage,
  profitPercentageToCentiseconds
} from '../../src/utils/productPercentage.js';
import {
  calculatePriceFromPercentage,
  calculateSalePriceCents,
  calculateSalePriceOrThrow
} from '../../src/utils/productPricing.js';

function fieldsOf(fn, ...args) {
  try {
    fn(...args);
    return [];
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.message, 'Datos inválidos');
    assert.ok(Array.isArray(error.details));
    return error.details.map((detail) => detail.field);
  }
}

test('convierte porcentajes exactos a centésimas de punto porcentual', () => {
  const cases = [
    [0, 0],
    [0.01, 1],
    [0.1, 10],
    [0.29, 29],
    [20.5, 2050],
    [20.50, 2050],
    [999.99, 99999],
    [1000, 100000]
  ];

  for (const [percentage, expected] of cases) {
    assert.equal(profitPercentageToCentiseconds(percentage), expected);
  }
});

test('equivale decimales JSON y expande notación exponencial por su valor canónico', () => {
  assert.equal(expandDecimalExponential(1e1), '10');
  assert.equal(expandDecimalExponential(1e-3), '0.001');
  assert.equal(profitPercentageToCentiseconds(1e1), 1000);
  assert.equal(profitPercentageToCentiseconds(10), profitPercentageToCentiseconds(1e1));
  assert.equal(profitPercentageToCentiseconds(20.50), profitPercentageToCentiseconds(20.5));
  assert.deepEqual(fieldsOf(profitPercentageToCentiseconds, 1e-3), ['profitPercentage']);
});

test('rechaza precisión excesiva, cadenas, nulos y rangos sin redondear', () => {
  const invalid = [20.555, 0.001, 1000.01, '20.50', null, undefined, -0.01, NaN, Infinity, {}];

  for (const value of invalid) {
    assert.deepEqual(fieldsOf(profitPercentageToCentiseconds, value), ['profitPercentage']);
  }
});

test('calcula con P entero, BigInt y único half-up sobre el precio final', () => {
  const cases = [
    [1000, 2000, 1200],
    [100, 50, 101],
    [333, 3333, 444],
    [0, 2000, 0],
    [1500, 3000, 1950],
    [1000, 100000, 11000]
  ];

  for (const [cost, centiseconds, expected] of cases) {
    assert.equal(calculateSalePriceOrThrow(cost, centiseconds), expected);
  }
});

test('aplica redondeo comercial en el medio centavo sin truncamiento intermedio', () => {
  assert.equal(calculatePriceFromPercentage(100, 0.5, []), 101);
  assert.equal(calculateSalePriceOrThrow(100, 50), 101);
  assert.equal(calculatePriceFromPercentage(333, 33.33, []), 444);
  assert.equal(calculatePriceFromPercentage(100, 1000, []), 1100);
});

test('valida costos y límites monetarios antes de devolver el precio', () => {
  assert.equal(calculateSalePriceOrThrow(999999999, 0), 999999999);
  assert.deepEqual(fieldsOf(calculateSalePriceOrThrow, 999999999, 100000), ['salePriceCents']);

  for (const cost of [-1, 1.5, '1000', null, 1000000000, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(fieldsOf(calculateSalePriceOrThrow, cost, 2000), ['costPriceCents']);
  }

  assert.deepEqual(fieldsOf(calculateSalePriceOrThrow, 1000, 20.5), ['profitPercentage']);
});

test('acumula detalles por campo sin efectos parciales ni BigInt expuesto', () => {
  const details = [];
  assert.equal(calculateSalePriceCents(-1, 2000, details), undefined);
  assert.equal(parseProfitPercentage('20', 'profitPercentage', details), undefined);
  assert.deepEqual(details.map((detail) => detail.field), ['costPriceCents', 'profitPercentage']);

  const price = calculateSalePriceOrThrow(1000, 2000);
  assert.equal(typeof price, 'number');
  assert.equal(Number.isSafeInteger(price), true);
});

test('los rechazos usan 400 VALIDATION_ERROR con detalles de ADR-008, nunca 422', () => {
  const error = validationError([fieldError('profitPercentage', 'Porcentaje inválido')]);
  assert.equal(error.status, 400);
  assert.notEqual(error.status, 422);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.deepEqual(error.details, [{ field: 'profitPercentage', message: 'Porcentaje inválido' }]);
});

test('el middleware serializa el rechazo de porcentaje con el sobre de ADR-008', () => {
  let status;
  let payload;
  const res = {
    headersSent: false,
    status(value) {
      status = value;
      return this;
    },
    json(value) {
      payload = value;
      return this;
    }
  };

  let pricingError;
  try {
    profitPercentageToCentiseconds(20.555);
  } catch (error) {
    pricingError = error;
  }
  assert.equal(pricingError?.code, 'VALIDATION_ERROR');

  createErrorHandler(() => {})(pricingError, {}, res, () => {
    assert.fail('no se debe delegar al siguiente middleware');
  });

  assert.equal(status, 400);
  assert.notEqual(status, 422);
  assert.deepEqual(payload, {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Datos inválidos',
      details: [{ field: 'profitPercentage', message: 'El porcentaje admite como máximo dos decimales' }]
    }
  });
});
