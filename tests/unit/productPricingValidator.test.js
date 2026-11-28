import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validatePricingForCreate,
  validatePricingForUpdate
} from '../../src/validators/product.validator.js';

function fieldsOf(fn, ...args) {
  try {
    fn(...args);
    return [];
  } catch (error) {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(error.details));
    return error.details.map((detail) => detail.field);
  }
}

const CALCULATED = {
  pricingMode: 'CALCULATED',
  costPriceCents: 1000,
  profitPercentage: 20,
  salePriceCents: 1200
};

const MANUAL = {
  pricingMode: 'MANUAL',
  costPriceCents: 1000,
  profitPercentage: null,
  salePriceCents: 2500
};

test('alta CALCULATED: el servidor calcula y rechaza el precio del cliente', () => {
  assert.deepEqual(
    validatePricingForCreate({ pricingMode: 'CALCULATED', costPriceCents: 1000, profitPercentage: 20 }),
    CALCULATED
  );
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, {
      pricingMode: 'CALCULATED',
      costPriceCents: 1000,
      profitPercentage: 20,
      salePriceCents: 1200
    }),
    ['salePriceCents']
  );
});

test('alta CALCULATED: exige costo y porcentaje numérico válidos', () => {
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, { pricingMode: 'CALCULATED', costPriceCents: 1000 }),
    ['profitPercentage']
  );
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, { pricingMode: 'CALCULATED', profitPercentage: 20 }),
    ['costPriceCents']
  );
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, {
      pricingMode: 'CALCULATED',
      costPriceCents: -1,
      profitPercentage: 20.555
    }),
    ['costPriceCents', 'profitPercentage']
  );
});

test('alta CALCULATED: rechaza precio calculado sobre el máximo', () => {
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, {
      pricingMode: 'CALCULATED',
      costPriceCents: 999999999,
      profitPercentage: 1000
    }),
    ['salePriceCents']
  );
});

test('alta MANUAL: precio explícito, costo opcional o null y porcentaje null', () => {
  assert.deepEqual(
    validatePricingForCreate({ pricingMode: 'MANUAL', salePriceCents: 2500, costPriceCents: 1000 }),
    MANUAL
  );
  assert.deepEqual(
    validatePricingForCreate({ pricingMode: 'MANUAL', salePriceCents: 0, costPriceCents: null }),
    { pricingMode: 'MANUAL', costPriceCents: null, profitPercentage: null, salePriceCents: 0 }
  );
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, { pricingMode: 'MANUAL', salePriceCents: 2500, profitPercentage: 10 }),
    ['profitPercentage']
  );
  assert.deepEqual(fieldsOf(validatePricingForCreate, { pricingMode: 'MANUAL' }), ['salePriceCents']);
});

test('recálculo en CALCULATED por costo, porcentaje y ambos a la vez', () => {
  assert.deepEqual(validatePricingForUpdate(CALCULATED, { costPriceCents: 1500 }), {
    ...CALCULATED,
    costPriceCents: 1500,
    salePriceCents: 1800
  });
  assert.deepEqual(validatePricingForUpdate(CALCULATED, { profitPercentage: 30 }), {
    ...CALCULATED,
    profitPercentage: 30,
    salePriceCents: 1300
  });
  assert.deepEqual(
    validatePricingForUpdate(CALCULATED, { costPriceCents: 1500, profitPercentage: 30 }),
    {
      pricingMode: 'CALCULATED',
      costPriceCents: 1500,
      profitPercentage: 30,
      salePriceCents: 1950
    }
  );
});

test('MANUAL no recalcula al cambiar el costo y permite editar el precio', () => {
  assert.deepEqual(validatePricingForUpdate(MANUAL, { costPriceCents: 1500 }), {
    ...MANUAL,
    costPriceCents: 1500
  });
  assert.deepEqual(validatePricingForUpdate(MANUAL, { salePriceCents: 2700 }), {
    ...MANUAL,
    salePriceCents: 2700
  });
});

test('transición CALCULATED → MANUAL exige precio, conserva costo y fija porcentaje null', () => {
  assert.deepEqual(
    validatePricingForUpdate(CALCULATED, { pricingMode: 'MANUAL', salePriceCents: 1350 }),
    { ...MANUAL, salePriceCents: 1350 }
  );
  assert.deepEqual(
    fieldsOf(validatePricingForUpdate, CALCULATED, { pricingMode: 'MANUAL' }),
    ['salePriceCents']
  );
  assert.deepEqual(
    fieldsOf(validatePricingForUpdate, CALCULATED, {
      pricingMode: 'MANUAL',
      salePriceCents: 1350,
      profitPercentage: 10
    }),
    ['profitPercentage']
  );
});

test('transición MANUAL → CALCULATED exige costo y porcentaje explícitos y rechaza precio', () => {
  const patch = { pricingMode: 'CALCULATED', costPriceCents: 1000, profitPercentage: 20 };

  assert.deepEqual(validatePricingForUpdate(MANUAL, patch), CALCULATED);
  assert.deepEqual(
    fieldsOf(validatePricingForUpdate, MANUAL, { pricingMode: 'CALCULATED', profitPercentage: 20 }),
    ['costPriceCents']
  );
  assert.deepEqual(
    fieldsOf(validatePricingForUpdate, MANUAL, { pricingMode: 'CALCULATED', costPriceCents: 1000 }),
    ['profitPercentage']
  );
  assert.deepEqual(
    fieldsOf(validatePricingForUpdate, MANUAL, { ...patch, salePriceCents: 9999 }),
    ['salePriceCents']
  );
});

test('campos incompatibles y modalidad inválida se rechazan con detalle por campo', () => {
  assert.deepEqual(fieldsOf(validatePricingForUpdate, CALCULATED, { salePriceCents: 9999 }), [
    'salePriceCents'
  ]);
  assert.deepEqual(fieldsOf(validatePricingForUpdate, CALCULATED, { profitPercentage: null }), [
    'profitPercentage'
  ]);
  assert.deepEqual(fieldsOf(validatePricingForUpdate, MANUAL, { profitPercentage: 10 }), [
    'profitPercentage'
  ]);
  assert.deepEqual(fieldsOf(validatePricingForCreate, { pricingMode: 'AUTOMATICO' }), [
    'pricingMode'
  ]);
  assert.deepEqual(
    fieldsOf(validatePricingForCreate, { costPriceCents: 1000, salePriceCents: 1200 }),
    ['pricingMode']
  );
  assert.deepEqual(fieldsOf(validatePricingForCreate, { pricingMode: 123 }), ['pricingMode']);
});

test('validaciones fallidas no mutan entradas ni dejan resultados parciales', () => {
  const body = Object.freeze({
    pricingMode: 'CALCULATED',
    costPriceCents: 1500,
    profitPercentage: 1001
  });
  const bodyBefore = JSON.stringify(body);
  assert.deepEqual(fieldsOf(validatePricingForCreate, body), ['profitPercentage']);
  assert.equal(JSON.stringify(body), bodyBefore);

  const current = Object.freeze(CALCULATED);
  const patch = Object.freeze({ costPriceCents: 1500, profitPercentage: 1001 });
  const currentBefore = JSON.stringify(current);
  const patchBefore = JSON.stringify(patch);
  assert.deepEqual(fieldsOf(validatePricingForUpdate, current, patch), ['profitPercentage']);
  assert.equal(JSON.stringify(current), currentBefore);
  assert.equal(JSON.stringify(patch), patchBefore);
});

test('serialización numérica: 20.50 se emite como 20.5 sin exponente escalado', () => {
  const dto = validatePricingForCreate({
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20.50
  });
  const json = JSON.stringify(dto);

  assert.ok(json.includes('"profitPercentage":20.5'));
  assert.equal(json.includes('"profitPercentage":"20.50"'), false);
  assert.equal(json.includes('profitPercentageScaled'), false);
});
