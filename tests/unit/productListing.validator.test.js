import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateProductBarcodeSearch,
  validateProductListing,
  validateProductSearch
} from '../../src/validators/productListing.validator.js';

const CATEGORY_ID = '507f1f77bcf86cd799439021';
const SUPPLIER_ID = '507f1f77bcf86cd799439031';

function fields(promise) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.details.length > 0, true);
    return true;
  });
}

test('listado usa defaults y acepta filtros válidos con AND', () => {
  assert.deepEqual(validateProductListing({}), {
    page: 1,
    limit: 20,
    categoryId: undefined,
    supplierId: undefined,
    isActive: undefined,
    q: undefined
  });

  assert.deepEqual(
    validateProductListing({
      page: '2',
      limit: '100',
      categoryId: CATEGORY_ID,
      supplierId: SUPPLIER_ID,
      isActive: 'false'
    }),
    {
      page: 2,
      limit: 100,
      categoryId: CATEGORY_ID,
      supplierId: SUPPLIER_ID,
      isActive: false,
      q: undefined
    }
  );
});

test('page acepta el entero seguro máximo y limit acepta 1 y 100', () => {
  const maxPage = String(Number.MAX_SAFE_INTEGER);
  assert.equal(validateProductListing({ page: maxPage, limit: '100' }).page, Number.MAX_SAFE_INTEGER);
  assert.equal(validateProductListing({ page: maxPage, limit: '100' }).limit, 100);
  assert.equal(validateProductListing({ page: maxPage, limit: '1' }).limit, 1);
});

test('page y limit rechazan cero, negativos, decimales, exponenciales y no seguros', async () => {
  for (const value of ['0', '-1', '1.5', '1e3', 'abc', '', ' 2 ', String(Number.MAX_SAFE_INTEGER) + '0']) {
    await fields(Promise.resolve().then(() => validateProductListing({ page: value })));
    await fields(Promise.resolve().then(() => validateProductListing({ limit: value })));
  }

  await fields(Promise.resolve().then(() => validateProductListing({ limit: '101' })));
  await fields(Promise.resolve().then(() => validateProductListing({ page: Number.MAX_SAFE_INTEGER + 1 })));
});

test('párrafo de búsqueda válido: trim, un carácter y 100 caracteres', () => {
  assert.equal(validateProductSearch({ q: '  lact  ' }).q, 'lact');
  assert.equal(validateProductSearch({ q: 'a' }).q, 'a');
  assert.equal(validateProductSearch({ q: 'x'.repeat(100) }).q, 'x'.repeat(100));
});

test('búsqueda exige q y rechaza vacío, demasiado largo y no cadena', async () => {
  await fields(Promise.resolve().then(() => validateProductSearch({})));
  await fields(Promise.resolve().then(() => validateProductSearch({ q: '   ' })));
  await fields(Promise.resolve().then(() => validateProductSearch({ q: 'x'.repeat(101) })));
  await fields(Promise.resolve().then(() => validateProductSearch({ q: 123 })));
});

test('listado rechaza q y ambos endpoints rechazan desconocidos y repetidos', async () => {
  await fields(Promise.resolve().then(() => validateProductListing({ q: 'algo' })));
  await fields(Promise.resolve().then(() => validateProductListing({ minPrice: '100' })));
  await fields(Promise.resolve().then(() => validateProductListing({ page: ['1', '2'] })));
  await fields(Promise.resolve().then(() => validateProductSearch({ q: ['a', 'b'] })));
  await fields(Promise.resolve().then(() => validateProductSearch({ isActive: ['true', 'false'] })));
});

test('isActive solo acepta las cadenas true y false', () => {
  assert.equal(validateProductListing({ isActive: 'true' }).isActive, true);
  assert.equal(validateProductListing({ isActive: 'false' }).isActive, false);
});

test('isActive, categoryId y supplierId inválidos dan detalle por campo', async () => {
  await fields(Promise.resolve().then(() => validateProductListing({ isActive: 'TRUE' })));
  await fields(Promise.resolve().then(() => validateProductListing({ categoryId: 'no-object-id' })));
  await fields(Promise.resolve().then(() => validateProductListing({ supplierId: '123' })));
});

test('búsqueda por barcode normaliza y reutiliza filtros y paginación', () => {
  assert.deepEqual(validateProductBarcodeSearch({ barcode: ' ab-1 ' }), {
    page: 1,
    limit: 20,
    categoryId: undefined,
    supplierId: undefined,
    isActive: undefined,
    q: undefined,
    barcode: 'AB-1'
  });

  assert.deepEqual(
    validateProductBarcodeSearch({
      barcode: '000123',
      page: '2',
      limit: '100',
      categoryId: CATEGORY_ID,
      supplierId: SUPPLIER_ID,
      isActive: 'false'
    }),
    {
      page: 2,
      limit: 100,
      categoryId: CATEGORY_ID,
      supplierId: SUPPLIER_ID,
      isActive: false,
      q: undefined,
      barcode: '000123'
    }
  );
});

test('búsqueda por barcode rechaza q, ausente, vacío, inválido, repetido y desconocido', async () => {
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({})));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: '   ' })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 'AB CD' })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 'AB-É' })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 'x'.repeat(65) })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 123 })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: ['A', 'B'] })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 'AB-1', q: 'lact' })));
  await fields(Promise.resolve().then(() => validateProductBarcodeSearch({ barcode: 'AB-1', minPrice: '1' })));
});

test('barcode no se admite en el listado ni en la búsqueda por nombre', async () => {
  await fields(Promise.resolve().then(() => validateProductListing({ barcode: 'AB-1' })));
  await fields(Promise.resolve().then(() => validateProductSearch({ q: 'lact', barcode: 'AB-1' })));
});
