import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateStockDeficit } from '../../src/utils/salesStock.js';

const CASES = [
  {
    name: 'A: sobra stock aunque minStock sea mayor',
    stockActual: 8,
    quantity: 3,
    expected: {
      stockResultante: 5,
      deficitFinal: 0,
      deficitInicial: 0,
      incrementoDeficit: 0,
      requiereAceptacionNegativo: false
    }
  },
  {
    name: 'B: negativo nuevo',
    stockActual: 2,
    quantity: 5,
    expected: {
      stockResultante: -3,
      deficitFinal: 3,
      deficitInicial: 0,
      incrementoDeficit: 3,
      requiereAceptacionNegativo: true
    }
  },
  {
    name: 'C: saldo ya negativo; solo se profundiza',
    stockActual: -2,
    quantity: 1,
    expected: {
      stockResultante: -3,
      deficitFinal: 3,
      deficitInicial: 2,
      incrementoDeficit: 1,
      requiereAceptacionNegativo: true
    }
  },
  {
    name: 'D: llegar a cero no es negativo',
    stockActual: 10,
    quantity: 10,
    expected: {
      stockResultante: 0,
      deficitFinal: 0,
      deficitInicial: 0,
      incrementoDeficit: 0,
      requiereAceptacionNegativo: false
    }
  },
  {
    name: 'E: saldo cero y una unidad solicitada',
    stockActual: 0,
    quantity: 1,
    expected: {
      stockResultante: -1,
      deficitFinal: 1,
      deficitInicial: 0,
      incrementoDeficit: 1,
      requiereAceptacionNegativo: true
    }
  }
];

test('casos A–E de déficit con aritmética entera y nombres canónicos (R07-S01)', () => {
  for (const { name, stockActual, quantity, expected } of CASES) {
    assert.deepEqual(calculateStockDeficit({ stockActual, quantity }), expected, name);
  }
});

test('el déficit de reposición de minStock no altera ninguna magnitud', () => {
  const withHighMinimum = calculateStockDeficit({ stockActual: 8, quantity: 3 });
  assert.equal(withHighMinimum.deficitInicial, 0);
  assert.equal(withHighMinimum.incrementoDeficit, 0);
  assert.equal(withHighMinimum.requiereAceptacionNegativo, false);
});

test('incrementoDeficit nunca supera la cantidad solicitada', () => {
  const cases = [
    { stockActual: -10, quantity: 2 },
    { stockActual: -1, quantity: 9 },
    { stockActual: 0, quantity: 5 },
    { stockActual: 7, quantity: 3 }
  ];

  for (const values of cases) {
    const result = calculateStockDeficit(values);
    assert.ok(result.incrementoDeficit >= 0);
    assert.ok(result.incrementoDeficit <= values.quantity);
    assert.equal(
      result.requiereAceptacionNegativo,
      result.deficitFinal > 0,
      'la aceptación equivale a déficit final positivo'
    );
  }
});

test('rechaza entradas no enteras y cantidades no positivas antes de convertir', () => {
  assert.throws(() => calculateStockDeficit({ stockActual: 1.5, quantity: 1 }), TypeError);
  assert.throws(() => calculateStockDeficit({ stockActual: '8', quantity: 1 }), TypeError);
  assert.throws(() => calculateStockDeficit({ stockActual: 8, quantity: 0 }), TypeError);
  assert.throws(
    () => calculateStockDeficit({ stockActual: 8, quantity: Number.MAX_SAFE_INTEGER + 1 }),
    TypeError
  );
});

test('detecta desbordamiento de BigInt antes de convertir a Number', () => {
  assert.throws(
    () => calculateStockDeficit({
      stockActual: -Number.MAX_SAFE_INTEGER,
      quantity: 1
    }),
    RangeError
  );
});
