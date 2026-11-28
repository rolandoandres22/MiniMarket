import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildReplenishmentSuggestions,
  calculateShortage,
  PurchaseOrderSuggestionDataError
} from '../../src/utils/purchaseOrderSuggestions.js';

const P1 = '507f1f77bcf86cd799439011';
const P2 = '507f1f77bcf86cd799439012';
const P3 = '507f1f77bcf86cd799439013';
const S_MAIN = '507f1f77bcf86cd799439021';
const S_ALT = '507f1f77bcf86cd799439022';
const S_OTHER = '507f1f77bcf86cd799439023';

const SUPPLIERS = [
  { supplierId: S_MAIN, businessName: 'Principal', isActive: false },
  { supplierId: S_ALT, businessName: 'Alternativa', isActive: true },
  { supplierId: S_OTHER, businessName: 'Otro', isActive: true }
];

function products() {
  return [
    {
      productId: P1,
      name: 'Leche',
      barcode: '7790001',
      stock: -3,
      minStock: 10,
      primarySupplierId: S_MAIN,
      suppliers: [{ supplierId: S_MAIN }, { supplierId: S_ALT, isPrimary: false }]
    },
    {
      productId: P2,
      name: 'Pan',
      barcode: '7790002',
      stock: 2,
      minStock: 10,
      primarySupplierId: S_ALT,
      suppliers: [{ supplierId: S_ALT, isPrimary: true }, { supplierId: S_OTHER }]
    },
    {
      productId: P3,
      name: 'Azúcar',
      barcode: '7790003',
      stock: 15,
      minStock: 10,
      primarySupplierId: S_OTHER,
      suppliers: [{ supplierId: S_OTHER, isPrimary: true }]
    }
  ];
}

function assertDataError(fn, message) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof PurchaseOrderSuggestionDataError, message);
    assert.equal(error.code, 'PURCHASE_ORDER_SUGGESTION_DATA_INVALID');
    return true;
  }, message);
}

test('faltante usa max(0, minStock - stock) sin acotar stock negativo', () => {
  assert.equal(calculateShortage(-3, 10), 13);
  assert.equal(calculateShortage(-5, 10), 15);
  assert.equal(calculateShortage(2, 10), 8);
  assert.equal(calculateShortage(15, 10), 0);
  assertDataError(() => calculateShortage('3', 10), 'stock como cadena');
});

test('sugerencias excluyen productos sin faltante y conservan pendingInOrder aparte', () => {
  const input = {
    products: products(),
    suppliers: SUPPLIERS,
    pendingByProduct: { [P1]: 5, [P2]: 100 }
  };
  const groups = buildReplenishmentSuggestions(input);
  const rows = groups.flatMap((group) => group.items);

  assert.equal(rows.length, 2);
  assert.equal(rows.some((row) => row.productId === P3), false);

  const leche = rows.find((row) => row.productId === P1);
  assert.equal(leche.stock, -3);
  assert.equal(leche.faltante, 13);
  assert.equal(leche.pendingInOrder, 5);

  const pan = rows.find((row) => row.productId === P2);
  assert.equal(pan.faltante, 8);
  assert.equal(pan.pendingInOrder, 100);
  assert.notEqual(pan.faltante, pan.faltante - pan.pendingInOrder);
});

test('proveedor principal inactivo advierte y lista alternativos activos sin seleccionarlos', () => {
  const groups = buildReplenishmentSuggestions({
    products: products(),
    suppliers: SUPPLIERS
  });
  const inactive = groups.find((group) => group.supplierId === S_MAIN);
  const row = inactive.items[0];

  assert.equal(inactive.primarySupplierInactive, true);
  assert.equal(row.primarySupplierInactive, true);
  assert.match(row.warning, /inactivo/i);
  assert.deepEqual(row.alternativeSuppliers, [
    { supplierId: S_ALT, businessName: 'Alternativa' }
  ]);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'selectedSupplierId'), false);
});

test('sin proveedor principal declarado: advertencia, alternativas activas y ninguna selección', () => {
  const product = {
    productId: P1,
    name: 'Leche',
    barcode: '7790001',
    stock: 1,
    minStock: 5,
    suppliers: [{ supplierId: S_ALT, isPrimary: false }, { supplierId: S_OTHER, isPrimary: false }]
  };
  const [group] = buildReplenishmentSuggestions({ products: [product], suppliers: SUPPLIERS });
  const row = group.items[0];

  assert.equal(group.supplierId, null);
  assert.equal(row.primarySupplierId, null);
  assert.match(row.warning, /falta la asignación de proveedor principal/i);
  assert.deepEqual(row.alternativeSuppliers, [
    { supplierId: S_ALT, businessName: 'Alternativa' },
    { supplierId: S_OTHER, businessName: 'Otro' }
  ]);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'selectedSupplierId'), false);
});

test('proveedor principal activo no advierte; alternativo no asociado no aparece', () => {
  const groups = buildReplenishmentSuggestions({
    products: [products()[1]],
    suppliers: SUPPLIERS
  });
  const row = groups[0].items[0];

  assert.equal(row.primarySupplierInactive, false);
  assert.equal(row.warning, undefined);
  assert.deepEqual(row.alternativeSuppliers, [
    { supplierId: S_OTHER, businessName: 'Otro' }
  ]);
  assert.equal(row.alternativeSuppliers.some((item) => item.supplierId === S_MAIN), false);
});

test('agrupación por proveedor principal es determinista y total por grupo', () => {
  const input = {
    products: products(),
    suppliers: SUPPLIERS,
    pendingByProduct: [{ productId: P1, quantity: 2 }]
  };
  const first = buildReplenishmentSuggestions(input);
  const second = buildReplenishmentSuggestions(input);
  const reordered = buildReplenishmentSuggestions({
    suppliers: [...SUPPLIERS].reverse(),
    products: [...products()].reverse(),
    pendingByProduct: [{ productId: P1, quantity: 2 }]
  });

  assert.deepEqual(second, first);
  assert.deepEqual(reordered, first);
  assert.deepEqual(first.map((group) => group.supplierId), [S_MAIN, S_ALT]);
  assert.deepEqual(first.map((group) => group.totalFaltante), [13, 8]);
});

test('función pura: no escribe, no consulta y no muta la entrada', () => {
  const input = {
    products: products(),
    suppliers: SUPPLIERS,
    pendingByProduct: { [P1]: 4 }
  };
  const productsSnapshot = JSON.stringify(input.products);
  const suppliersSnapshot = JSON.stringify(input.suppliers);
  const pendingSnapshot = JSON.stringify(input.pendingByProduct);

  const first = buildReplenishmentSuggestions(input);
  first[0].items[0].faltante = 999;
  first[0].items.push({ productId: 'extra' });

  assert.equal(JSON.stringify(input.products), productsSnapshot);
  assert.equal(JSON.stringify(input.suppliers), suppliersSnapshot);
  assert.equal(JSON.stringify(input.pendingByProduct), pendingSnapshot);
  assert.equal(buildReplenishmentSuggestions(input)[0].items[0].faltante, 13);
  assert.equal(buildReplenishmentSuggestions(input)[0].items.length, 1);
});

test('cantidades fraccionarias o no seguras se rechazan con error controlado', () => {
  assertDataError(() => calculateShortage(1.5, 10), 'stock fraccionario');
  assertDataError(() => calculateShortage(-3, 10.5), 'minStock fraccionario');
  assertDataError(() => calculateShortage(Number.MAX_SAFE_INTEGER + 1, 10), 'stock no seguro');
  assertDataError(() => buildReplenishmentSuggestions({
    products: [{ ...products()[0], stock: 2.2 }],
    suppliers: SUPPLIERS
  }), 'stock fraccionario en sugerencia');
});

test('pending negativo y overflow de faltantes se rechazan sin ocultar entradas', () => {
  assertDataError(() => buildReplenishmentSuggestions({
    products: [products()[0]],
    suppliers: SUPPLIERS,
    pendingByProduct: { [P1]: -5 }
  }), 'pending negativo');

  const huge = Number.MAX_SAFE_INTEGER;
  assertDataError(() => buildReplenishmentSuggestions({
    products: [products()[0]],
    suppliers: SUPPLIERS,
    pendingByProduct: { [P1]: huge, [`${P1}-dup`]: huge }
  }), 'pending no seguro');

  assertDataError(() => buildReplenishmentSuggestions({
    products: [
      { ...products()[0], productId: P1, stock: -huge, minStock: 999999999 },
      { ...products()[1], productId: P2, stock: -huge, minStock: 999999999 }
    ],
    suppliers: SUPPLIERS
  }), 'overflow de faltantes');
});
