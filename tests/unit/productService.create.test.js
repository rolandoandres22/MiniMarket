import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORY_ID,
  OTHER_CATEGORY_ID,
  OTHER_SUPPLIER_ID,
  UNKNOWN_ID,
  defaultCategories,
  defaultSuppliers,
  guardWrites,
  makeProductService,
  validCalculatedCreate,
  validManualCreate
} from '../helpers/productServiceDoubles.js';

function assertHttpError(promise, status, code, field) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    if (field) {
      assert.ok(error.details.some((detail) => detail.field === field));
    }
    return true;
  });
}

test('creación CALCULATED calcula precio, versión 1 y escribe Category antes que Product', async () => {
  const { service, ProductModel, CategoryModel, state } = makeProductService();

  const created = await service.create(validCalculatedCreate());

  assert.equal(created.salePriceCents, 1200);
  assert.equal(created.pricingMode, 'CALCULATED');
  assert.equal(created.version, 1);
  assert.equal(created.isActive, true);
  assert.equal(created.stock, 0);
  assert.equal(created.minStock, 0);
  assert.equal(ProductModel.calls.saves.length, 1);
  assert.equal(guardWrites(CategoryModel).length, 1);
  assert.deepEqual(guardWrites(CategoryModel)[0].options, {
    session: ProductModel.calls.saves[0].session,
    timestamps: false
  });
  assert.ok(state.commits >= 1);
});

test('creación CALCULATED con porcentaje cero fija el precio al costo sin entero escalado', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService();

  const created = await service.create(validCalculatedCreate({ profitPercentage: 0 }));

  assert.equal(created.profitPercentage, 0);
  assert.equal(created.salePriceCents, 1000);
  assert.equal(created.pricingMode, 'CALCULATED');
  assert.equal(created.version, 1);
  assert.equal(created.profitPercentageScaled, undefined);
  assert.equal(JSON.stringify(created).includes('profitPercentageScaled'), false);
  assert.equal(ProductModel.calls.saves.length, 1);
  assert.equal(ProductModel.calls.saves[0].payload.profitPercentageScaled, undefined);
  assert.equal(guardWrites(CategoryModel).length, 1);
});

test('creación MANUAL admite stock inicial, producto inactivo y precio del cliente', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService();

  const created = await service.create(
    validManualCreate({ stock: 7, isActive: false, profitPercentage: null })
  );

  assert.equal(created.salePriceCents, 2500);
  assert.equal(created.profitPercentage, null);
  assert.equal(created.stock, 7);
  assert.equal(created.isActive, false);
  assert.equal(ProductModel.calls.saves.length, 1);
  assert.equal(guardWrites(CategoryModel).length, 1);
});

test('creación sin código persiste barcode y barcodeNormalized null', async () => {
  for (const payload of [
    validManualCreate({ barcode: null }),
    (({ barcode, ...rest }) => rest)(validManualCreate())
  ]) {
    const { service, ProductModel } = makeProductService();
    const created = await service.create(payload);
    assert.equal(created.barcode, null);
    assert.equal(ProductModel.calls.saves[0].payload.barcode, null);
    assert.equal(ProductModel.calls.saves[0].payload.barcodeNormalized, null);
    assert.equal(created.salePriceCents, 2500);
    assert.equal(created.version, 1);
  }
});

test('alta con categoría inexistente o inactiva no escribe', async () => {
  const missing = makeProductService();
  await assertHttpError(
    missing.service.create(validCalculatedCreate({ categoryId: UNKNOWN_ID })),
    404,
    'NOT_FOUND',
    'categoryId'
  );
  assert.equal(missing.ProductModel.calls.saves.length, 0);
  assert.equal(guardWrites(missing.CategoryModel).length, 0);

  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const inactive = makeProductService({ categories });
  await assertHttpError(
    inactive.service.create(validCalculatedCreate()),
    409,
    'CONFLICT',
    'categoryId'
  );
  assert.equal(inactive.ProductModel.calls.saves.length, 0);
  assert.equal(guardWrites(inactive.CategoryModel).length, 0);
});

test('alta rechaza proveedores inexistentes e inactivos sin escrituras parciales', async () => {
  const missing = makeProductService({
    suppliers: defaultSuppliers()
  });
  await assertHttpError(
    missing.service.create(
      validCalculatedCreate({ suppliers: [UNKNOWN_ID], primarySupplier: UNKNOWN_ID })
    ),
    404,
    'NOT_FOUND',
    'suppliers'
  );
  assert.equal(missing.ProductModel.calls.saves.length, 0);
  assert.equal(guardWrites(missing.CategoryModel).length, 0);

  const suppliers = defaultSuppliers();
  suppliers.get(OTHER_SUPPLIER_ID).isActive = false;
  const inactive = makeProductService({ suppliers });
  await assertHttpError(
    inactive.service.create(
      validCalculatedCreate({ suppliers: [OTHER_SUPPLIER_ID], primarySupplier: OTHER_SUPPLIER_ID })
    ),
    409,
    'CONFLICT',
    'suppliers'
  );
  assert.equal(inactive.ProductModel.calls.saves.length, 0);
  assert.equal(guardWrites(inactive.CategoryModel).length, 0);
});

test('colisión del índice de barcode se traduce a 409 con detalle barcode', async () => {
  const duplicate = Object.assign(new Error('E11000 duplicate key'), {
    code: 11000,
    keyPattern: { barcodeNormalized: 1 }
  });
  const { service, ProductModel } = makeProductService({
    onSave: () => {
      throw duplicate;
    }
  });

  await assertHttpError(service.create(validCalculatedCreate()), 409, 'CONFLICT', 'barcode');
  assert.equal(ProductModel.calls.saves.length, 1);
});

test('porcentaje inválido responde 400 con sobre ADR-008 sin escribir ni incrementar versión', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService();

  await assertHttpError(
    service.create(validCalculatedCreate({ profitPercentage: 20.555 })),
    400,
    'VALIDATION_ERROR',
    'profitPercentage'
  );

  assert.equal(ProductModel.calls.saves.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('campos desconocidos o prohibidos en alta se rechazan con detalle por campo', async () => {
  const { service, ProductModel } = makeProductService();

  await assertHttpError(
    service.create(validCalculatedCreate({ stock: 1, isActive: true, version: 99, extra: 'x' })),
    400,
    'VALIDATION_ERROR',
    'version'
  );
  assert.equal(ProductModel.calls.saves.length, 0);
});
