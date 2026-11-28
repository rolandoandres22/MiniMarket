import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_RANGE_MS,
  validateLowStockReportQuery,
  validateSalesReportQuery,
  validateTopProductsReportQuery
} from '../../src/validators/report.validator.js';

const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-24T00:00:00Z';
const DAY_MS = 24 * 60 * 60 * 1000;

function validQuery(overrides = {}) {
  return { from: FROM, to: TO, ...overrides };
}

function expectInvalid(query, field, validator = validateSalesReportQuery) {
  assert.throws(
    () => validator(query),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.ok(Array.isArray(error.details) && error.details.length > 0);
      if (field) {
        assert.ok(error.details.some((detail) => detail.field === field), `Falta detalle de ${field}`);
      }
      return true;
    }
  );
}

test('V01: acepta timestamps ISO 8601 con Z y devuelve etiquetas UTC canónicas', () => {
  const parsed = validateSalesReportQuery(validQuery());
  assert.equal(parsed.from.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(parsed.to.toISOString(), '2026-11-24T00:00:00.000Z');
  assert.equal(parsed.fromLabel, '2026-11-23T00:00:00.000Z');
  assert.equal(parsed.toLabel, '2026-11-24T00:00:00.000Z');
});

test('V02: acepta offsets explícitos positivos y negativos con milisegundos', () => {
  const positive = validateSalesReportQuery({
    from: '2026-11-23T03:00:00.500+03:00',
    to: '2026-11-23T06:00:00.500Z'
  });
  assert.equal(positive.from.toISOString(), '2026-11-23T00:00:00.500Z');
  const negative = validateSalesReportQuery({
    from: '2026-11-23T03:00:00-03:00',
    to: '2026-11-23T07:00:00Z'
  });
  assert.equal(negative.from.toISOString(), '2026-11-23T06:00:00.000Z');
});

test('V03: rechaza fechas imposibles y componentes de hora inválidos', () => {
  expectInvalid(validQuery({ from: '2026-02-30T00:00:00Z' }), 'from');
  expectInvalid(validQuery({ from: '2026-13-01T00:00:00Z' }), 'from');
  expectInvalid(validQuery({ from: '2026-11-23T25:00:00Z' }), 'from');
  expectInvalid(validQuery({ from: '2026-11-23T00:60:00Z' }), 'from');
  expectInvalid(validQuery({ from: '2026-01-01T00:00:60Z' }), 'from');
});

test('V04: rechaza fechas sin zona explícita y más de tres decimales', () => {
  expectInvalid(validQuery({ from: '2026-11-23T00:00:00' }), 'from');
  expectInvalid(validQuery({ to: '2026-11-24T00:00:00.1234Z' }), 'to');
});

test('V05: rechaza from igual a to', () => {
  expectInvalid(validQuery({ to: FROM }), 'to');
});

test('V06: rechaza from posterior a to', () => {
  expectInvalid(validQuery({ from: TO, to: FROM }), 'to');
});

test('V07: acepta exactamente 366 días', () => {
  const to = new Date(Date.parse(FROM) + MAX_RANGE_MS).toISOString();
  const parsed = validateSalesReportQuery(validQuery({ to }));
  assert.equal(parsed.to.getTime() - parsed.from.getTime(), MAX_RANGE_MS);
});

test('V08: rechaza 366 días más un milisegundo', () => {
  const to = new Date(Date.parse(FROM) + MAX_RANGE_MS + 1).toISOString();
  expectInvalid(validQuery({ to }), 'to');
});

test('V09: conserva el límite exacto para el intervalo semicerrado [from, to)', () => {
  const parsed = validateSalesReportQuery(validQuery());
  assert.equal(parsed.from.getTime(), Date.parse(FROM));
  assert.equal(parsed.to.getTime(), Date.parse(TO));
});

test('V10: normaliza el cambio de día con offset a UTC antes de agrupar', () => {
  const parsed = validateSalesReportQuery({
    from: '2026-11-23T03:00:00-03:00',
    to: '2026-11-24T03:00:00-03:00'
  });
  assert.equal(parsed.from.toISOString(), '2026-11-23T06:00:00.000Z');
  assert.equal(parsed.to.toISOString(), '2026-11-24T06:00:00.000Z');
  assert.equal(parsed.from.toISOString().slice(0, 10), '2026-11-23');
});

test('V11: rechaza parámetros desconocidos sin convertirlos en filtros', () => {
  expectInvalid(validQuery({ sellerId: '507f1f77bcf86cd799439011' }), 'sellerId');
  expectInvalid(validQuery({ paymentMethod: 'cash' }), 'paymentMethod');
});

test('V12: rechaza parámetros repetidos', () => {
  expectInvalid({ from: [FROM, TO], to: TO }, 'from');
  expectInvalid(validQuery({ page: ['1', '2'] }), 'page');
});

test('V13: rechaza páginas cero, negativas, decimales y no seguras', () => {
  for (const page of ['0', '-1', '1.5', 'abc', '9007199254740993']) {
    expectInvalid(validQuery({ page }), 'page');
  }
});

test('V14: rechaza límites fuera de rango, decimales y no seguros', () => {
  for (const limit of ['0', '101', '1.5', 'abc', '9007199254740993']) {
    expectInvalid(validQuery({ limit }), 'limit');
  }
});

test('V15: rechaza notación exponencial sin conversión silenciosa', () => {
  expectInvalid(validQuery({ page: '1e2' }), 'page');
  expectInvalid(validQuery({ limit: '1e2' }), 'limit');
  expectInvalid(validQuery({ from: '2.026e25' }), 'from');
});

test('V16: aplica los defaults de paginación y respeta un rango de un día', () => {
  const parsed = validateSalesReportQuery(validQuery());
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, 20);
  assert.equal(parsed.to.getTime() - parsed.from.getTime(), DAY_MS);
});

// ── I2: /top-products reutiliza las reglas sin cambiar las de /sales ──
const top = (overrides = {}) => validateTopProductsReportQuery(overrides);
const invalidTop = (query, field) => expectInvalid(query, field, validateTopProductsReportQuery);

test('T-V01: sin fechas el ranking es histórico y usa limit default 10', () => {
  const parsed = top();
  assert.equal(parsed.from, null);
  assert.equal(parsed.to, null);
  assert.equal(parsed.fromLabel, null);
  assert.equal(parsed.toLabel, null);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, 10);
});

test('T-V02: acepta el par de fechas y respeta los defaults de /sales', () => {
  const parsed = top({ from: FROM, to: TO });
  assert.equal(parsed.from.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(parsed.to.toISOString(), '2026-11-24T00:00:00.000Z');
  assert.equal(parsed.fromLabel, '2026-11-23T00:00:00.000Z');
  assert.equal(parsed.toLabel, '2026-11-24T00:00:00.000Z');
  assert.equal(validateSalesReportQuery(validQuery()).limit, 20);
});

test('T-V03: from y to son indivisibles', () => {
  invalidTop({ from: FROM }, 'to');
  invalidTop({ to: TO }, 'from');
});

test('T-V04: normaliza offsets y aplica [from, to) con tope de 366 días', () => {
  const parsed = top({
    from: '2026-11-23T03:00:00-03:00',
    to: '2026-11-24T03:00:00-03:00'
  });
  assert.equal(parsed.from.toISOString(), '2026-11-23T06:00:00.000Z');
  assert.equal(parsed.to.toISOString(), '2026-11-24T06:00:00.000Z');

  const exact = top({ from: FROM, to: new Date(Date.parse(FROM) + MAX_RANGE_MS).toISOString() });
  assert.equal(exact.to.getTime() - exact.from.getTime(), MAX_RANGE_MS);
  invalidTop({ from: FROM, to: new Date(Date.parse(FROM) + MAX_RANGE_MS + 1).toISOString() }, 'to');
  invalidTop({ from: TO, to: FROM }, 'to');
  invalidTop({ from: FROM, to: FROM }, 'to');
});

test('T-V05: rechaza fechas imposibles, sin zona y parámetros repetidos', () => {
  invalidTop({ from: '2026-02-30T00:00:00Z', to: TO }, 'from');
  invalidTop({ from: '2026-11-23T00:00:00', to: TO }, 'from');
  invalidTop({ from: [FROM, FROM], to: TO }, 'from');
  invalidTop({ from: FROM, to: [TO, TO] }, 'to');
});

test('T-V06: rechaza desconocidos, page/limit inválidos y desplazamiento no seguro', () => {
  invalidTop({ sellerId: '507f1f77bcf86cd799439011' }, 'sellerId');
  invalidTop({ categoryId: '507f1f77bcf86cd799439011' }, 'categoryId');
  invalidTop({ page: 0 }, 'page');
  invalidTop({ page: '1.5' }, 'page');
  invalidTop({ page: '1e2' }, 'page');
  invalidTop({ limit: 0 }, 'limit');
  invalidTop({ limit: 101 }, 'limit');
  invalidTop({ limit: '010' }, 'limit');
  invalidTop({ limit: Array(2).fill('10') }, 'limit');
  invalidTop({ page: Number.MAX_SAFE_INTEGER, limit: 100 }, 'page');
});

// ── I3: /low-stock admite únicamente page y limit ──
const low = (overrides = {}) => validateLowStockReportQuery(overrides);
const invalidLow = (query, field) => expectInvalid(query, field, validateLowStockReportQuery);

test('I3-V01: aplica los defaults de paginación sin aceptar fechas', () => {
  const parsed = low();
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, 20);
  assert.equal(parsed.from, null);
  assert.equal(parsed.to, null);
  assert.equal(parsed.fromLabel, null);
  assert.equal(parsed.toLabel, null);
});

test('I3-V02: acepta page y limit canónicos dentro de los límites', () => {
  const parsed = low({ page: '3', limit: '100' });
  assert.equal(parsed.page, 3);
  assert.equal(parsed.limit, 100);
});

test('I3-V03: rechaza from/to como parámetros desconocidos', () => {
  invalidLow({ from: FROM }, 'from');
  invalidLow({ to: TO }, 'to');
  invalidLow({ from: FROM, to: TO }, 'from');
  invalidLow({ from: FROM, to: TO }, 'to');
});

test('I3-V04: rechaza desconocidos, repetidos y desplazamiento no seguro', () => {
  invalidLow({ categoryId: '507f1f77bcf86cd799439011' }, 'categoryId');
  invalidLow({ supplierId: '507f1f77bcf86cd799439011' }, 'supplierId');
  invalidLow({ status: 'pending' }, 'status');
  invalidLow({ page: ['1', '2'] }, 'page');
  invalidLow({ limit: ['10', '20'] }, 'limit');
  invalidLow({ page: Number.MAX_SAFE_INTEGER, limit: 100 }, 'page');
});

test('I3-V05: rechaza cero, negativos, decimales, exponenciales y límites fuera de rango', () => {
  for (const page of ['0', '-1', '1.5', '1e2', '010', 'abc', '9007199254740993']) {
    invalidLow({ page }, 'page');
  }
  for (const limit of ['0', '-5', '101', '2.5', '1e2', '9007199254740993']) {
    invalidLow({ limit }, 'limit');
  }
});

test('I3-V06: no altera los defaults ni las reglas de los otros dos reportes', () => {
  assert.equal(validateSalesReportQuery(validQuery()).limit, 20);
  assert.equal(validateTopProductsReportQuery().limit, 10);
  assert.equal(validateSalesReportQuery(validQuery()).page, 1);
  assert.equal(validateTopProductsReportQuery({ page: '2' }).page, 2);
});
