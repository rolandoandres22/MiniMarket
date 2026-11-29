import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';

import {
  CATEGORY_ID,
  OTHER_CATEGORY_ID,
  PRODUCT_ID,
  OTHER_SUPPLIER_ID,
  SUPPLIER_ID,
  UNKNOWN_ID,
  defaultCategories,
  defaultSuppliers,
  guardWrites,
  makeProductService,
  validProduct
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

test('PATCH efectivo incrementa versión una vez y actualiza updatedAt sin tocar categoría', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService();

  await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    name: '  Pan nuevo  ',
    minStock: 3
  });

  const update = ProductModel.calls.updates[0];
  assert.equal(update.filter.version, 1);
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$set.name, 'Pan nuevo');
  assert.equal(update.update.$set.minStock, 3);
  assert.equal('stock' in update.update.$set, false);
  assert.ok(update.update.$set.updatedAt instanceof Date);
  // `updatedAt` se fija explícitamente: Mongoose no debe sobrescribirlo.
  assert.equal(update.options.timestamps, false);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('PATCH equivalente tras normalizar barcode y recortar texto es no-op sin escrituras', async () => {
  const product = validProduct({ barcode: 'PAN_1', barcodeNormalized: 'PAN_1', name: 'Pan' });
  const { service, ProductModel, CategoryModel } = makeProductService({ product });

  await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    barcode: ' pan_1 ',
    name: '  Pan  '
  });

  assert.equal(ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('barcode equivalente con cambio efectivo de name persiste el código canónico sin duplicar versión', async () => {
  const product = validProduct({ barcode: 'PAN_1', barcodeNormalized: 'PAN_1', name: 'Pan' });
  const { service, ProductModel, CategoryModel } = makeProductService({ product });

  await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    barcode: ' pan_1 ',
    name: 'Pan integral'
  });

  assert.equal(ProductModel.calls.updates.length, 1);
  const update = ProductModel.calls.updates[0];
  assert.equal(update.filter.version, 1);
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$set.name, 'Pan integral');
  assert.equal(update.update.$set.barcode, 'PAN_1');
  assert.equal('barcodeNormalized' in update.update.$set, false);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('PATCH agrega y quita barcode con una sola versión; null equivalente es no-op', async () => {
  const withoutCode = validProduct({ barcode: null, barcodeNormalized: null });
  const added = makeProductService({ product: withoutCode });
  await added.service.update(PRODUCT_ID, { expectedVersion: 1, barcode: '  abc-9  ' });
  assert.equal(added.ProductModel.calls.updates.length, 1);
  const add = added.ProductModel.calls.updates[0];
  assert.equal(add.update.$set.barcode, 'ABC-9');
  assert.equal(add.update.$set.barcodeNormalized, 'ABC-9');
  assert.equal(add.update.$inc.version, 1);

  const removed = makeProductService();
  await removed.service.update(PRODUCT_ID, { expectedVersion: 1, barcode: null });
  assert.equal(removed.ProductModel.calls.updates.length, 1);
  const remove = removed.ProductModel.calls.updates[0];
  assert.equal(remove.update.$set.barcode, null);
  assert.equal(remove.update.$set.barcodeNormalized, null);
  assert.equal(remove.update.$inc.version, 1);

  const noop = makeProductService({ product: withoutCode });
  await noop.service.update(PRODUCT_ID, { expectedVersion: 1, barcode: null });
  assert.equal(noop.ProductModel.calls.updates.length, 0);
});

test('expectedVersion ausente, inválido u obsoleto se rechaza sin escribir', async () => {
  const { service, ProductModel } = makeProductService();

  await assertHttpError(service.update(PRODUCT_ID, { name: 'Otro' }), 400, 'VALIDATION_ERROR', 'expectedVersion');
  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: '1', name: 'Otro' }),
    400,
    'VALIDATION_ERROR',
    'expectedVersion'
  );
  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: 2, name: 'Otro' }),
    409,
    'CONFLICT',
    'expectedVersion'
  );
  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: 2, name: 'Pan' }),
    409,
    'CONFLICT',
    'expectedVersion'
  );
  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: Number.MAX_SAFE_INTEGER + 1, name: 'Otro' }),
    400,
    'VALIDATION_ERROR',
    'expectedVersion'
  );
  assert.equal(ProductModel.calls.updates.length, 0);
});

test('description: equivalente tras trim es no-op, cadena vacía limpia y omitido conserva', async () => {
  const product = validProduct({ description: 'Fresco' });
  const noop = makeProductService({ product });
  await noop.service.update(PRODUCT_ID, { expectedVersion: 1, description: '  Fresco  ' });
  assert.equal(noop.ProductModel.calls.updates.length, 0);

  const clear = makeProductService({ product });
  await clear.service.update(PRODUCT_ID, { expectedVersion: 1, description: '' });
  assert.equal(clear.ProductModel.calls.updates[0].update.$set.description, '');

  const omitted = makeProductService({ product });
  await omitted.service.update(PRODUCT_ID, { expectedVersion: 1, name: 'Pan actualizado' });
  assert.equal('description' in omitted.ProductModel.calls.updates[0].update.$set, false);
});

test('stock, isActive y campos técnicos se rechazan en PATCH comercial', async () => {
  const { service, ProductModel } = makeProductService();
  const forbidden = [
    { stock: 5 },
    { isActive: false },
    { pendingOrderGuardRevision: 1 },
    { barcodeNormalized: 'OTRO' },
    { version: 2 }
  ];

  for (const field of forbidden) {
    await assertHttpError(
      service.update(PRODUCT_ID, { expectedVersion: 1, ...field }),
      400,
      'VALIDATION_ERROR',
      Object.keys(field)[0]
    );
  }
  assert.equal(ProductModel.calls.updates.length, 0);
});

test('recálculo y transiciones de modalidad se persisten en una sola escritura', async () => {
  const calculated = validProduct({
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20,
    salePriceCents: 1200
  });
  const toManual = makeProductService({ product: calculated });
  await toManual.service.update(PRODUCT_ID, {
    expectedVersion: 1,
    pricingMode: 'MANUAL',
    salePriceCents: 1350
  });
  let update = toManual.ProductModel.calls.updates[0];
  assert.equal(update.update.$set.pricingMode, 'MANUAL');
  assert.equal(update.update.$set.profitPercentage, null);
  assert.equal(update.update.$set.salePriceCents, 1350);
  assert.equal('costPriceCents' in update.update.$set, false);

  const manual = validProduct({
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 2500
  });
  const toCalculated = makeProductService({ product: manual });
  await toCalculated.service.update(PRODUCT_ID, {
    expectedVersion: 1,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20
  });
  update = toCalculated.ProductModel.calls.updates[0];
  assert.equal(update.update.$set.pricingMode, 'CALCULATED');
  assert.equal(update.update.$set.salePriceCents, 1200);
  assert.equal(update.update.$set.profitPercentage, 20);

  await assertHttpError(
    toCalculated.service.update(PRODUCT_ID, {
      expectedVersion: 1,
      pricingMode: 'CALCULATED',
      costPriceCents: 1000
    }),
    400,
    'VALIDATION_ERROR',
    'profitPercentage'
  );
  assert.equal(toCalculated.ProductModel.calls.updates.length, 1);
});

test('reasignación de categoría escribe guard antes de Product; categoría inactiva bloquea', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService();

  await service.update(PRODUCT_ID, { expectedVersion: 1, categoryId: OTHER_CATEGORY_ID });
  const guard = guardWrites(CategoryModel)[0];
  const productWrite = ProductModel.calls.updates[0];
  assert.equal(guard.update.$inc.guardRevision, 1);
  assert.deepEqual(guard.filter, { _id: OTHER_CATEGORY_ID });

  const categories = defaultCategories();
  categories.get(OTHER_CATEGORY_ID).isActive = false;
  const inactive = makeProductService({ categories });
  await assertHttpError(
    inactive.service.update(PRODUCT_ID, { expectedVersion: 1, categoryId: OTHER_CATEGORY_ID }),
    409,
    'CONFLICT',
    'categoryId'
  );
  assert.equal(inactive.ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(inactive.CategoryModel).length, 0);
});

test('reasignación sobre producto inactivo también escribe control y conserva isActive', async () => {
  const { service, ProductModel, CategoryModel } = makeProductService({
    product: validProduct({ isActive: false })
  });

  await service.update(PRODUCT_ID, { expectedVersion: 1, categoryId: OTHER_CATEGORY_ID });

  assert.equal(guardWrites(CategoryModel).length, 1);
  const write = ProductModel.calls.updates[0].update;
  assert.equal(write.$set.categoryId, OTHER_CATEGORY_ID);
  assert.equal('isActive' in write.$set, false);
});

test('editar sin reasignar categoría inactiva se permite; activar con ella se bloquea en /status', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel } = makeProductService({
    categories,
    product: validProduct({ isActive: false })
  });

  await service.update(PRODUCT_ID, { expectedVersion: 1, name: 'Pan editado' });
  assert.equal(ProductModel.calls.updates.length, 1);

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true }),
    409,
    'CONFLICT',
    'categoryId'
  );
  assert.equal(ProductModel.calls.updates.length, 1);
});

test('relaciones: nuevos activos permitidos, inactivos bloqueados y principal coherente', async () => {
  const { service, ProductModel } = makeProductService();
  await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    suppliers: [SUPPLIER_ID, OTHER_SUPPLIER_ID],
    primarySupplier: OTHER_SUPPLIER_ID
  });
  assert.deepEqual(ProductModel.calls.updates[0].update.$set.suppliers, [SUPPLIER_ID, OTHER_SUPPLIER_ID]);

  const suppliers = defaultSuppliers();
  suppliers.get(OTHER_SUPPLIER_ID).isActive = false;
  const inactive = makeProductService({ suppliers });
  await assertHttpError(
    inactive.service.update(PRODUCT_ID, {
      expectedVersion: 1,
      suppliers: [SUPPLIER_ID, OTHER_SUPPLIER_ID],
      primarySupplier: OTHER_SUPPLIER_ID
    }),
    409,
    'CONFLICT',
    'suppliers'
  );
  assert.equal(inactive.ProductModel.calls.updates.length, 0);

  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: 1, primarySupplier: OTHER_CATEGORY_ID }),
    400,
    'VALIDATION_ERROR',
    'primarySupplier'
  );
  await assertHttpError(
    service.update(PRODUCT_ID, {
      expectedVersion: 1,
      suppliers: [SUPPLIER_ID, SUPPLIER_ID],
      primarySupplier: SUPPLIER_ID
    }),
    400,
    'VALIDATION_ERROR',
    'suppliers'
  );
});

test('D6.2: PATCH parcial compara ObjectIds persistidos con el string del principal', async () => {
  const storedProduct = () =>
    validProduct({
      suppliers: [new Types.ObjectId(SUPPLIER_ID), new Types.ObjectId(OTHER_SUPPLIER_ID)],
      primarySupplier: new Types.ObjectId(SUPPLIER_ID)
    });

  const partial = makeProductService({ product: storedProduct() });
  await partial.service.update(PRODUCT_ID, { expectedVersion: 1, primarySupplier: OTHER_SUPPLIER_ID });
  const update = partial.ProductModel.calls.updates[0];
  assert.equal(update.filter.version, 1);
  assert.equal(update.update.$set.primarySupplier, OTHER_SUPPLIER_ID);
  assert.equal(update.update.$set.suppliers, undefined);
  assert.equal(update.update.$inc.version, 1);

  const suppliersInactive = defaultSuppliers();
  suppliersInactive.get(OTHER_SUPPLIER_ID).isActive = false;
  const inactive = makeProductService({ product: storedProduct(), suppliers: suppliersInactive });
  await assert.rejects(
    inactive.service.update(PRODUCT_ID, { expectedVersion: 1, primarySupplier: OTHER_SUPPLIER_ID }),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, 'CONFLICT');
      assert.ok(
        error.details.some(
          (detail) => detail.field === 'primarySupplier' && detail.message.includes('inactivo')
        )
      );
      return true;
    }
  );
  assert.equal(inactive.ProductModel.calls.updates.length, 0);

  const suppliersWithOutside = new Map([
    ...defaultSuppliers(),
    [UNKNOWN_ID, { _id: UNKNOWN_ID, isActive: true }]
  ]);
  const outside = makeProductService({ product: storedProduct(), suppliers: suppliersWithOutside });
  await assertHttpError(
    outside.service.update(PRODUCT_ID, { expectedVersion: 1, primarySupplier: UNKNOWN_ID }),
    400,
    'VALIDATION_ERROR',
    'primarySupplier'
  );
  assert.equal(outside.ProductModel.calls.updates.length, 0);

  const noop = makeProductService({ product: storedProduct() });
  await noop.service.update(PRODUCT_ID, { expectedVersion: 1, primarySupplier: SUPPLIER_ID });
  assert.equal(noop.ProductModel.calls.updates.length, 0);
});

test('colisión de barcode en PATCH se traduce a 409 sin modificar el producto', async () => {
  const duplicate = Object.assign(new Error('E11000'), {
    code: 11000,
    keyValue: { barcodeNormalized: 'OTRO1' }
  });
  const original = Object.assign(new Error('servidor caído'), { code: 7 });
  const productModelFactory = (error) => {
    const harness = makeProductService();
    const originalUpdateOne = harness.ProductModel.updateOne;
    harness.ProductModel.updateOne = (...args) => {
      originalUpdateOne(...args);
      throw error;
    };
    return harness;
  };

  const duplicateHarness = productModelFactory(duplicate);
  await assertHttpError(
    duplicateHarness.service.update(PRODUCT_ID, { expectedVersion: 1, barcode: 'otro1' }),
    409,
    'CONFLICT',
    'barcode'
  );

  const otherHarness = productModelFactory(original);
  await assert.rejects(
    () => otherHarness.service.update(PRODUCT_ID, { expectedVersion: 1, barcode: 'otro1' }),
    (error) => error.code === 7
  );
});

test('ADR-031: producto inactivo con categoría inactiva edita name sin categoryId', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({
    categories,
    product: validProduct({ isActive: false })
  });

  await service.update(PRODUCT_ID, { expectedVersion: 1, name: 'Pan editado' });

  assert.equal(ProductModel.calls.updates.length, 1);
  assert.equal(ProductModel.calls.updates[0].update.$set.name, 'Pan editado');
  assert.equal('categoryId' in ProductModel.calls.updates[0].update.$set, false);
  assert.deepEqual(CategoryModel.calls.byId, []);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('ADR-031: categoryId equivalente en producto inactivo no exige categoría activa', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({
    categories,
    product: validProduct({ isActive: false })
  });

  const result = await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    categoryId: CATEGORY_ID,
    name: 'Pan editado'
  });

  assert.equal(result.categoryId, CATEGORY_ID);
  assert.equal(ProductModel.calls.updates[0].update.$set.name, 'Pan editado');
  assert.equal('categoryId' in ProductModel.calls.updates[0].update.$set, false);
  assert.deepEqual(CategoryModel.calls.byId, []);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('ADR-031/032: categoryId equivalente sin otros cambios es no-op sin escrituras técnicas', async () => {
  const product = validProduct({ isActive: false });
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({ categories, product });

  const result = await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    categoryId: CATEGORY_ID
  });

  assert.equal(ProductModel.calls.updates.length, 0);
  assert.deepEqual(CategoryModel.calls.byId, []);
  assert.equal(guardWrites(CategoryModel).length, 0);
  assert.equal(result.version, product.version);
  assert.equal(result.updatedAt, product.updatedAt);
});

test('ADR-032: categoryId equivalente con cambio de description no escribe guard de reasignación', async () => {
  const product = validProduct({ isActive: false, description: 'Vieja' });
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({ categories, product });

  const result = await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    categoryId: CATEGORY_ID,
    description: '  Nueva  '
  });

  const update = ProductModel.calls.updates[0];
  assert.equal(update.update.$set.description, 'Nueva');
  assert.equal('categoryId' in update.update.$set, false);
  assert.equal(update.update.$inc.version, 1);
  assert.equal(result.categoryId, CATEGORY_ID);
  assert.deepEqual(CategoryModel.calls.byId, []);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('ADR-032: reasignación efectiva a categoría activa coordina Category → Product', async () => {
  const events = [];
  const { service, ProductModel, CategoryModel } = makeProductService();
  const originalCategoryUpdate = CategoryModel.updateOne;
  CategoryModel.updateOne = (...args) => {
    events.push('category-guard');
    return originalCategoryUpdate(...args);
  };
  const originalProductUpdate = ProductModel.updateOne;
  ProductModel.updateOne = (...args) => {
    events.push('product');
    return originalProductUpdate(...args);
  };

  await service.update(PRODUCT_ID, { expectedVersion: 1, categoryId: OTHER_CATEGORY_ID });

  assert.deepEqual(events, ['category-guard', 'product']);
  assert.deepEqual(CategoryModel.calls.byId, [OTHER_CATEGORY_ID]);
  const guard = guardWrites(CategoryModel)[0];
  assert.equal(guard.update.$inc.guardRevision, 1);
  assert.deepEqual(guard.filter, { _id: OTHER_CATEGORY_ID });
  assert.equal(ProductModel.calls.updates[0].update.$set.categoryId, OTHER_CATEGORY_ID);
});

test('ADR-031: reasignación efectiva a categoría inactiva responde 409 sin escribir', async () => {
  const categories = defaultCategories();
  categories.get(OTHER_CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({ categories });

  await assertHttpError(
    service.update(PRODUCT_ID, { expectedVersion: 1, categoryId: OTHER_CATEGORY_ID }),
    409,
    'CONFLICT',
    'categoryId'
  );

  assert.equal(ProductModel.calls.updates.length, 0);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('ADR-031: activar producto inactivo con categoría inactiva sigue rechazado', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const product = validProduct({ isActive: false });
  const { service, ProductModel, CategoryModel } = makeProductService({ categories, product });

  await assertHttpError(
    service.setStatus(PRODUCT_ID, { expectedVersion: 1, isActive: true }),
    409,
    'CONFLICT',
    'categoryId'
  );

  assert.equal(ProductModel.calls.updates.length, 0);
  assert.deepEqual(CategoryModel.calls.byId, [CATEGORY_ID]);
  assert.equal(guardWrites(CategoryModel).length, 0);
});

test('ADR-004: expectedVersion obsoleto con categoryId equivalente responde 409 antes de escribir', async () => {
  const categories = defaultCategories();
  categories.get(CATEGORY_ID).isActive = false;
  const { service, ProductModel, CategoryModel } = makeProductService({
    categories,
    product: validProduct({ isActive: false })
  });

  await assertHttpError(
    service.update(PRODUCT_ID, {
      expectedVersion: 2,
      categoryId: CATEGORY_ID,
      name: 'Pan nuevo'
    }),
    409,
    'CONFLICT',
    'expectedVersion'
  );

  assert.equal(ProductModel.calls.updates.length, 0);
  assert.deepEqual(CategoryModel.calls.byId, []);
  assert.equal(guardWrites(CategoryModel).length, 0);
});
