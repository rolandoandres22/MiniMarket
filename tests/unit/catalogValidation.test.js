import test from 'node:test';
import assert from 'node:assert/strict';

import { openApiSpec } from '../../src/docs/openapi.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import {
  PRODUCT_QUERY_UNAVAILABLE,
  hasActiveProducts,
  resolveActiveProductQuery
} from '../../src/services/activeProductQuery.js';
import { isValidCuit, normalizeCategoryName, normalizeCuit } from '../../src/utils/normalize.js';
import {
  validateCategoryStatus,
  validateCreateCategory,
  validateUpdateCategory
} from '../../src/validators/category.validator.js';
import { validateCatalogListing } from '../../src/validators/listing.validator.js';
import {
  validateCreateSupplier,
  validateSupplierStatus,
  validateUpdateSupplier
} from '../../src/validators/supplier.validator.js';

function fieldsOf(fn, value) {
  try {
    fn(value);
    return [];
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(error.details));
    return error.details.map((detail) => detail.field);
  }
}

test('normaliza nombres con trim, NFKC, minúsculas y colapso sin quitar acentos', () => {
  assert.equal(normalizeCategoryName('  Lácteos  '), 'lácteos');
  assert.equal(normalizeCategoryName('CAF\u00E9'), 'café');
  assert.equal(normalizeCategoryName('Cafe\u0301'), 'café');
  assert.equal(normalizeCategoryName('  Bebidas   frías  '), 'bebidas frías');
  assert.notEqual(normalizeCategoryName('Cafe'), normalizeCategoryName('Café'));
});

test('normaliza CUIT con y sin guiones y valida el dígito verificador', () => {
  assert.equal(normalizeCuit('20-12345678-6'), '20123456786');
  assert.equal(normalizeCuit(' 20 12345678 6 '), '20123456786');
  assert.equal(normalizeCuit('20123456786'), '20123456786');
  assert.equal(normalizeCuit(''), undefined);
  assert.equal(normalizeCuit('   '), undefined);
  assert.equal(normalizeCuit(null), undefined);
  assert.equal(normalizeCuit(undefined), undefined);
  assert.equal(isValidCuit('20123456786'), true);
  assert.equal(isValidCuit('20123456780'), false);
  assert.equal(isValidCuit('2012345678'), false);
  assert.equal(isValidCuit('20123456786X'), false);
});

test('valida altas y ediciones de categoría con límites y rechazo de isActive', () => {
  assert.deepEqual(fieldsOf(validateCreateCategory, {}), ['name']);
  assert.deepEqual(fieldsOf(validateCreateCategory, { name: '   ' }), ['name']);
  assert.deepEqual(fieldsOf(validateCreateCategory, { name: 'a'.repeat(101) }), ['name']);
  assert.deepEqual(fieldsOf(validateCreateCategory, { name: 'Bebidas', description: 'a'.repeat(501) }), ['description']);
  assert.deepEqual(fieldsOf(validateCreateCategory, { name: 'Bebidas', isActive: 'true' }), ['isActive']);
  assert.deepEqual(fieldsOf(validateCreateCategory, { name: 'Bebidas', nameNormalized: 'bebidas' }), ['nameNormalized']);

  const created = validateCreateCategory({ name: '  Lácteos  ', isActive: false });
  assert.equal(created.name, '  Lácteos  ');
  assert.equal(created.nameNormalized, 'lácteos');
  assert.equal(created.isActive, false);

  assert.deepEqual(fieldsOf(validateUpdateCategory, { isActive: false }), ['isActive']);
  assert.deepEqual(fieldsOf(validateUpdateCategory, { name: 'Bebidas', isActive: false }), ['isActive']);
  assert.deepEqual(fieldsOf(validateUpdateCategory, {}), ['body']);
  assert.deepEqual(validateUpdateCategory({ name: 'Bebidas' }), {
    name: 'Bebidas',
    nameNormalized: 'bebidas'
  });

  assert.deepEqual(fieldsOf(validateCategoryStatus, {}), ['isActive']);
  assert.deepEqual(fieldsOf(validateCategoryStatus, { isActive: 1 }), ['isActive']);
  assert.deepEqual(fieldsOf(validateCategoryStatus, { isActive: false, other: 1 }), ['other']);
  assert.deepEqual(validateCategoryStatus({ isActive: false }), { isActive: false });
});

test('valida proveedores, CUIT ausente y rechazo de isActive en edición', () => {
  assert.deepEqual(fieldsOf(validateCreateSupplier, {}), ['businessName']);
  assert.deepEqual(fieldsOf(validateCreateSupplier, { businessName: 'a'.repeat(151) }), ['businessName']);
  assert.deepEqual(fieldsOf(validateCreateSupplier, { businessName: 'Norte', phone: 'a'.repeat(31) }), ['phone']);
  assert.deepEqual(fieldsOf(validateCreateSupplier, { businessName: 'Norte', email: 'invalido' }), ['email']);
  assert.deepEqual(fieldsOf(validateCreateSupplier, { businessName: 'Norte', address: 'a'.repeat(201) }), ['address']);
  assert.deepEqual(fieldsOf(validateCreateSupplier, { businessName: 'Norte', notes: 'a'.repeat(1001) }), ['notes']);
  assert.deepEqual(
    fieldsOf(validateCreateSupplier, { businessName: 'Norte', cuit: '20-12345678-0' }),
    ['cuit']
  );

  assert.deepEqual(validateCreateSupplier({ businessName: 'Norte' }), { businessName: 'Norte' });
  const withoutCuit = validateCreateSupplier({ businessName: 'Norte', cuit: '' });
  assert.equal(withoutCuit.businessName, 'Norte');
  assert.equal(withoutCuit.cuit, undefined);
  assert.deepEqual(validateCreateSupplier({ businessName: 'Norte', cuit: '20-12345678-6' }), {
    businessName: 'Norte',
    cuit: '20123456786'
  });

  // No hay validación de unicidad de razón social, email ni teléfono.
  const repeated = validateCreateSupplier({
    businessName: 'Norte',
    email: 'ventas@test.local',
    phone: '3815551234'
  });
  assert.equal(repeated.businessName, 'Norte');

  assert.deepEqual(fieldsOf(validateUpdateSupplier, { isActive: false }), ['isActive']);
  assert.deepEqual(fieldsOf(validateUpdateSupplier, { notes: 'x', isActive: false }), ['isActive']);
  assert.deepEqual(fieldsOf(validateUpdateSupplier, {}), ['body']);
  assert.ok(Object.prototype.hasOwnProperty.call(validateUpdateSupplier({ cuit: null }), 'cuit'));
  assert.equal(validateUpdateSupplier({ cuit: null }).cuit, undefined);
  assert.deepEqual(fieldsOf(validateSupplierStatus, { isActive: 'false' }), ['isActive']);
});

test('valida paginación, filtro de estado y búsqueda de catálogos', () => {
  assert.deepEqual(validateCatalogListing({}), {
    page: 1,
    limit: 20,
    isActive: undefined,
    q: undefined
  });
  assert.deepEqual(validateCatalogListing({ page: '2', limit: '10', isActive: 'true', q: '  lact ' }), {
    page: 2,
    limit: 10,
    isActive: true,
    q: 'lact'
  });
  assert.deepEqual(fieldsOf(validateCatalogListing, { limit: 101 }), ['limit']);
  assert.deepEqual(fieldsOf(validateCatalogListing, { page: 0 }), ['page']);
  assert.deepEqual(fieldsOf(validateCatalogListing, { isActive: 'si' }), ['isActive']);
  assert.deepEqual(fieldsOf(validateCatalogListing, { q: 'a'.repeat(101) }), ['q']);
});

test('los modelos definen índices correctos y no exponen campos internos', () => {
  const categoryIndexes = CategoryModel.schema.indexes();
  const nameIndex = categoryIndexes.find(([fields]) => fields.nameNormalized === 1);
  assert.ok(nameIndex, 'índice único global de nameNormalized');
  assert.equal(nameIndex[1].unique, true);
  assert.equal(nameIndex[1].partialFilterExpression, undefined);

  const supplierIndexes = SupplierModel.schema.indexes();
  const cuitIndex = supplierIndexes.find(([fields]) => fields.cuit === 1);
  assert.ok(cuitIndex, 'índice parcial de cuit');
  assert.equal(cuitIndex[1].unique, true);
  assert.deepEqual(cuitIndex[1].partialFilterExpression, { cuit: { $type: 'string' } });

  const category = new CategoryModel({ name: 'Bebidas' });
  const categoryJson = category.toJSON();
  assert.equal(categoryJson.nameNormalized, undefined);
  assert.equal(categoryJson.isActive, true);
  assert.equal(categoryJson._id, undefined);
  assert.equal(categoryJson.__v, undefined);
  assert.ok(categoryJson.createdAt || categoryJson.id);

  const supplierJson = new SupplierModel({ businessName: 'Norte' }).toJSON();
  assert.equal(supplierJson.isActive, true);
  assert.equal(supplierJson.cuit, undefined);
  assert.equal(supplierJson._id, undefined);
});

test('el puerto de productos activos es fail-closed por omisión', async () => {
  assert.equal(await hasActiveProducts('507f1f77bcf86cd799439011'), PRODUCT_QUERY_UNAVAILABLE);
  assert.equal(await resolveActiveProductQuery(null)('507f1f77bcf86cd799439011'), PRODUCT_QUERY_UNAVAILABLE);
  assert.equal(await resolveActiveProductQuery(undefined)('507f1f77bcf86cd799439011'), PRODUCT_QUERY_UNAVAILABLE);
  const double = async () => false;
  assert.equal(await resolveActiveProductQuery(double)(), false);
});

test('OpenAPI documenta las diez operaciones de catálogos sin DELETE ni 422', () => {
  const catalogPaths = Object.keys(openApiSpec.paths).filter((path) =>
    path.startsWith('/api/categories') || path.startsWith('/api/suppliers')
  );
  assert.equal(catalogPaths.length, 6);

  let operations = 0;
  for (const path of catalogPaths) {
    const methods = Object.keys(openApiSpec.paths[path]).filter((key) =>
      ['get', 'post', 'patch', 'put', 'delete'].includes(key)
    );
    operations += methods.length;
    assert.equal(methods.includes('delete'), false);
    for (const method of methods) {
      const operation = openApiSpec.paths[path][method];
      assert.deepEqual(operation.security.length > 0, true);
      for (const code of [200, 201, 400, 401, 403, 404, 409, 500]) {
        if (operation.responses[code] !== undefined) {
          assert.ok(operation.responses[code]);
        }
      }
      assert.equal(operation.responses['422'], undefined);
    }
  }
  assert.equal(operations, 10);

  const serialized = JSON.stringify(openApiSpec);
  assert.equal(serialized.includes('DELETE'), false);
  assert.equal(serialized.includes('422'), false);

  const schemas = openApiSpec.components.schemas;
  assert.equal(schemas.CreateCategoryRequest.properties.isActive.default, true);
  assert.equal(schemas.CreateSupplierRequest.properties.isActive.default, true);
  assert.equal(schemas.UpdateCategoryRequest.properties.isActive, undefined);
  assert.equal(schemas.UpdateSupplierRequest.properties.isActive, undefined);
  assert.equal(schemas.StatusRequest.properties.isActive.type, 'boolean');
  assert.equal(
    openApiSpec.paths['/api/categories'].get.parameters.some((param) => param.name === 'isActive'),
    true
  );
});
