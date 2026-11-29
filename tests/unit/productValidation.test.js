import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BARCODE_PATTERN,
  countCodePoints,
  isValidBarcode,
  normalizeBarcode,
  normalizeProductText
} from '../../src/utils/productNormalize.js';
import {
  rejectProductFields,
  validateBarcode,
  validateCents,
  validateCommercialPatch,
  validateCreateProductBase,
  validateExpectedVersion,
  validateMinStock,
  validateProductDescription,
  validateProductName,
  validateStock,
  validateCreateProduct
} from '../../src/validators/product.validator.js';

function fieldsOf(fn, value) {
  try {
    fn(value);
    return [];
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.status, 400);
    assert.ok(Array.isArray(error.details));
    return error.details.map((detail) => detail.field);
  }
}

test('countCodePoints cuenta puntos de código y no unidades UTF-16', () => {
  assert.equal(countCodePoints('Pan'), 3);
  assert.equal(countCodePoints('😀'), 1);
  assert.equal(countCodePoints('Ca\u0301'), 3);
  assert.equal('😀'.length, 2);
  assert.equal(countCodePoints(null), 0);
  assert.equal(normalizeProductText('  Lácteos  '), 'Lácteos');
});

test('normaliza barcode con trim, NFKC y mayúsculas, sin EAN/UPC', () => {
  assert.equal(normalizeBarcode('  \uFF21bc-01  '), 'ABC-01');
  assert.equal(normalizeBarcode('000123'), '000123');
  assert.notEqual(normalizeBarcode('000123'), normalizeBarcode('123'));
  assert.equal(BARCODE_PATTERN.test('ABC-01'), true);
  assert.equal(isValidBarcode('ABC_01'), true);
  assert.equal(isValidBarcode('AB CD'), false);
  assert.equal(isValidBarcode('AB/CD'), false);
  assert.equal(isValidBarcode('ÁBC'), false);
  assert.equal(isValidBarcode(''), false);
  assert.equal(isValidBarcode('A'.repeat(65)), false);
});

test('valida barcode, longitud y caracteres inválidos con detalle por campo', () => {
  assert.equal(validateBarcode('  \uFF21bc-01  '), 'ABC-01');
  assert.equal(validateBarcode(null), null);
  assert.equal(validateBarcode(undefined), null);
  const details = [];
  assert.equal(validateBarcode('AB CD', details), undefined);
  assert.equal(validateBarcode('A'.repeat(65), details), undefined);
  assert.equal(validateBarcode('   ', details), undefined);
  assert.equal(validateBarcode(123, details), undefined);
  assert.deepEqual(details.map((detail) => detail.field), [
    'barcode', 'barcode', 'barcode', 'barcode'
  ]);
});

test('el alta sin barcode y con barcode null persiste null sin otros cambios', () => {
  const base = {
    name: 'Banana',
    categoryId: '507f1f77bcf86cd799439021',
    pricingMode: 'MANUAL',
    salePriceCents: 900
  };
  const omitted = validateCreateProduct(base);
  assert.equal(omitted.barcode, null);
  assert.equal(omitted.barcodeNormalized, null);
  assert.equal(omitted.name, 'Banana');
  assert.equal(omitted.salePriceCents, 900);

  const explicitNull = validateCreateProduct({ ...base, barcode: null });
  assert.equal(explicitNull.barcode, null);
  assert.equal(explicitNull.barcodeNormalized, null);

  const patch = validateCommercialPatch({ expectedVersion: 1, barcode: null });
  assert.deepEqual(patch.changes, { barcode: null });
  const omittedPatch = validateCommercialPatch({ expectedVersion: 1 });
  assert.equal('barcode' in omittedPatch.changes, false);
});

test('valida name por puntos de código con trim y tipos inválidos', () => {
  assert.equal(validateProductName('  Pan  '), 'Pan');
  assert.equal(validateProductName('😀'.repeat(150)), '😀'.repeat(150));
  const details = [];
  assert.equal(validateProductName('   ', details), undefined);
  assert.equal(validateProductName('😀'.repeat(151), details), undefined);
  assert.equal(validateProductName(null, details), undefined);
  assert.equal(validateProductName(123, details), undefined);
  assert.deepEqual(details.map((detail) => detail.field), ['name', 'name', 'name', 'name']);
});

test('valida description opcional con default vacío y 500 puntos de código', () => {
  assert.equal(validateProductDescription('  "  '), '"');
  assert.equal(validateProductDescription('😀'.repeat(500)), '😀'.repeat(500));
  const details = [];
  assert.equal(validateProductDescription('😀'.repeat(501), details), undefined);
  assert.equal(validateProductDescription(null, details), undefined);
  assert.equal(validateProductDescription(42, details), undefined);
  assert.deepEqual(details.map((detail) => detail.field), ['description', 'description', 'description']);
});

test('valida stock y minStock como enteros seguros sin relación entre ellos', () => {
  assert.equal(validateStock(0), 0);
  assert.equal(validateStock(999999999), 999999999);
  assert.equal(validateMinStock(999999999), 999999999);

  const details = [];
  for (const value of [-1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1, 1e21]) {
    assert.equal(validateStock(value, details), undefined);
  }
  assert.equal(validateMinStock(-1, details), undefined);
  assert.equal(details.length, 7);
  assert.ok(details.every((detail) => ['stock', 'minStock'].includes(detail.field)));

  const product = validateCreateProductBase({ name: 'Pan', stock: 1, minStock: 10 });
  assert.equal(product.minStock > product.stock, true);
});

test('valida expectedVersion y centavos con el mismo criterio entero seguro', () => {
  assert.equal(validateExpectedVersion(1), 1);
  assert.equal(validateCents(0, 'costPriceCents'), 0);
  const details = [];
  assert.equal(validateExpectedVersion(0, details), undefined);
  assert.equal(validateExpectedVersion('2', details), undefined);
  assert.equal(validateExpectedVersion(2.5, details), undefined);
  assert.equal(validateExpectedVersion(Number.MAX_SAFE_INTEGER + 1, details), undefined);
  assert.equal(validateCents(-1, 'salePriceCents', details), undefined);
  assert.equal(validateCents(1000000000, 'salePriceCents', details), undefined);
  assert.equal(validateCents(12.5, 'salePriceCents', details), undefined);
  assert.equal(validateCents('1200', 'salePriceCents', details), undefined);
  assert.deepEqual(details.map((detail) => detail.field), [
    'expectedVersion',
    'expectedVersion',
    'expectedVersion',
    'expectedVersion',
    'salePriceCents',
    'salePriceCents',
    'salePriceCents',
    'salePriceCents'
  ]);
});

test('rechaza campos desconocidos y protegidos con detalle por campo', () => {
  const details = [];
  rejectProductFields(
    { name: 'Pan', stock: 5, version: 2, barcodeNormalized: 'PAN', other: 1 },
    ['name'],
    details,
    'Campo no permitido'
  );
  assert.deepEqual(details.map((detail) => detail.field), [
    'stock',
    'version',
    'barcodeNormalized',
    'other'
  ]);
  assert.equal(details[0].message, 'El stock solo se informa en el alta de productos');
  assert.equal(details[3].message, 'Campo no permitido');
});

test('el DTO base de alta aplica defaults y acumula errores con sobre de ADR-008', () => {
  assert.deepEqual(validateCreateProductBase({ name: '  Pan  ' }), {
    name: 'Pan',
    description: '',
    stock: 0,
    minStock: 0
  });
  assert.deepEqual(
    validateCreateProductBase({ name: 'Lácteos', description: '  fresco  ', stock: 5, minStock: 2 }),
    { name: 'Lácteos', description: 'fresco', stock: 5, minStock: 2 }
  );
  assert.deepEqual(fieldsOf(validateCreateProductBase, { name: '   ', stock: -1, minStock: '2' }), [
    'name',
    'stock',
    'minStock'
  ]);
});

test('product validators rechazan stockRevision como campo técnico no modificable', () => {
  const base = {
    name: 'Pan',
    stock: 0,
    minStock: 0,
    barcode: 'ABC-01',
    categoryId: '507f1f77bcf86cd799439011',
    pricingMode: 'MANUAL',
    salePriceCents: 100,
    stockRevision: 1
  };
  try {
    validateCreateProduct(base);
    assert.fail('debió rechazar stockRevision en create');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.details.some((d) => d.field === 'stockRevision'));
  }
});
