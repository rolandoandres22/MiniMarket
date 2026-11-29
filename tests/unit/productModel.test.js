import test from 'node:test';
import assert from 'node:assert/strict';

import { ProductModel } from '../../src/models/product.model.js';

const BASE = {
  name: 'Pan',
  barcode: '  \uFF21bc-01  ',
  categoryId: '507f1f77bcf86cd799439011',
  pricingMode: 'MANUAL',
  salePriceCents: 2500
};

async function validationFields(patch) {
  try {
    await new ProductModel({ ...BASE, ...patch }).validate();
    return [];
  } catch (error) {
    assert.ok(error.errors, 'se esperaba un ValidationError de Mongoose');
    return Object.keys(error.errors).sort();
  }
}

test('Product aplica defaults y expone solo campos públicos en toJSON', () => {
  const product = new ProductModel(BASE);
  product._id = '507f1f77bcf86cd799439012';
  const json = product.toJSON();

  assert.equal(ProductModel.schema.options.timestamps, true);
  assert.equal(json.id, '507f1f77bcf86cd799439012');
  assert.equal(json.name, 'Pan');
  assert.equal(json.description, '');
  assert.equal(json.stock, 0);
  assert.equal(json.minStock, 0);
  assert.equal(json.barcode, 'ABC-01');
  assert.equal(json.isActive, true);
  assert.equal(json.version, 1);
  assert.deepEqual(json.suppliers, []);
  assert.equal(json.primarySupplier, null);
  assert.equal(json.costPriceCents, null);
  assert.equal(json.profitPercentage, null);
  assert.equal(json.barcodeNormalized, undefined);
  assert.equal(json.profitPercentageScaled, undefined);
  assert.equal(json.pendingOrderGuardRevision, undefined);
  assert.equal(json.stockRevision, undefined);
  assert.equal(json._id, undefined);
  assert.equal(json.__v, undefined);
});

test('Product define índice único parcial de barcodeNormalized e índices de apoyo', () => {
  const indexes = ProductModel.schema.indexes();
  const barcodeIndex = indexes.find(([fields]) => fields.barcodeNormalized === 1);

  assert.ok(barcodeIndex, 'debe existir el índice único de barcodeNormalized');
  assert.equal(barcodeIndex[1].name, 'barcodeNormalized_partial_unique');
  assert.equal(barcodeIndex[1].unique, true);
  assert.deepEqual(barcodeIndex[1].partialFilterExpression, {
    barcodeNormalized: { $type: 'string' }
  });
  assert.ok(indexes.some(([fields]) => fields.isActive === 1 && fields.name === 1));
  assert.equal(ProductModel.schema.path('categoryId').options.index, true);
});

test('varios productos sin código son válidos y derivan barcodeNormalized null', async () => {
  for (const barcode of [undefined, null]) {
    const product = new ProductModel({ ...BASE, barcode });
    await product.validate();
    assert.equal(product.barcode, null);
    assert.equal(product.barcodeNormalized, null);
    assert.equal(product.toJSON().barcode, null);
    assert.equal('barcodeNormalized' in product.toJSON(), false);
  }

  const invalid = await validationFields({ barcode: '' });
  assert.deepEqual(invalid, ['barcode']);
});

test('el esquema persistido no impone mínimo cero al stock', async () => {
  assert.equal(ProductModel.schema.path('stock').options.min, undefined);
  const product = new ProductModel({ ...BASE, stock: -5 });
  await product.validate();
  assert.equal(product.stock, -5);
});

test('barcodeNormalized se deriva con NFKC y mayúsculas antes de validar', async () => {
  const product = new ProductModel(BASE);
  await product.validate();
  assert.equal(product.barcodeNormalized, 'ABC-01');

  const leadingZeros = new ProductModel({ ...BASE, barcode: '000123' });
  await leadingZeros.validate();
  assert.equal(leadingZeros.barcode, '000123');
  assert.notEqual(leadingZeros.barcodeNormalized, '123');
});

test('el esquema cuenta puntos de código Unicode en name y description', async () => {
  await new ProductModel({ ...BASE, name: '😀'.repeat(150) }).validate();

  let failure;
  try {
    await new ProductModel({
      ...BASE,
      name: '😀'.repeat(151),
      description: '😀'.repeat(501)
    }).validate();
  } catch (error) {
    failure = error;
  }

  assert.ok(failure);
  assert.deepEqual(Object.keys(failure.errors).sort(), ['description', 'name']);
});

test('los campos técnicos y de precio quedan definidos sin motor de cálculo', () => {
  const paths = Object.keys(ProductModel.schema.paths);
  for (const path of [
    'name',
    'description',
    'stock',
    'minStock',
    'barcode',
    'barcodeNormalized',
    'categoryId',
    'suppliers',
    'primarySupplier',
    'pricingMode',
    'costPriceCents',
    'profitPercentage',
    'salePriceCents',
    'isActive',
    'version',
    'createdAt',
    'updatedAt',
    'pendingOrderGuardRevision'
  ]) {
    assert.ok(paths.includes(path), `falta el campo ${path}`);
  }

  assert.equal(ProductModel.schema.path('version').options.default, 1);
  assert.equal(ProductModel.schema.path('pendingOrderGuardRevision').options.default, 0);
  assert.equal(ProductModel.schema.path('stockRevision').options.default, 0);
  assert.equal(ProductModel.schema.path('stockRevision').options.min, 0);
  assert.equal(ProductModel.schema.path('stockRevision').options.required, true);
  assert.equal(ProductModel.schema.path('stock').options.default, 0);
  assert.equal(ProductModel.schema.path('minStock').options.default, 0);
});

test('el esquema aplica los límites 0..999999999 de minStock sin restringir stock', async () => {
  await new ProductModel({ ...BASE, minStock: 0 }).validate();
  await new ProductModel({ ...BASE, minStock: 999999999 }).validate();

  assert.deepEqual(await validationFields({ minStock: -1 }), ['minStock']);
  assert.deepEqual(await validationFields({ minStock: 1000000000 }), ['minStock']);
  assert.deepEqual(await validationFields({ minStock: 1.5 }), ['minStock']);

  assert.equal(ProductModel.schema.path('minStock').options.min, 0);
  assert.equal(ProductModel.schema.path('minStock').options.max, 999999999);
  assert.equal(ProductModel.schema.path('stock').options.min, undefined);
});

test('el esquema rechaza directamente barcodes inválidos en validate()', async () => {
  const casos = [
    ['vacío', ''],
    ['espacio interno', 'AB CD'],
    ['65 caracteres', 'A'.repeat(65)],
    ['carácter no permitido', 'AB/CD'],
    ['carácter no ASCII', 'ÁBC']
  ];

  for (const [nombre, barcode] of casos) {
    const fields = await validationFields({ barcode });
    assert.ok(fields.includes('barcode'), `${nombre} debe rechazarse por barcode`);
  }
});

test('el esquema acepta NFKC, ceros iniciales y límites y mantiene coherente la clave derivada', async () => {
  const casos = [
    ['  \uFF21bc-01  ', 'ABC-01'],
    ['000123', '000123'],
    ['abc_09', 'ABC_09'],
    ['A', 'A'],
    ['A'.repeat(64), 'A'.repeat(64)]
  ];

  for (const [entrada, esperado] of casos) {
    const product = new ProductModel({
      ...BASE,
      barcode: entrada,
      barcodeNormalized: 'VALOR-INCOHERENTE'
    });
    await product.validate();

    assert.equal(product.barcode, esperado);
    assert.equal(product.barcodeNormalized, esperado);
  }
});

test('Product serializa profitPercentage como número sin exponer el entero escalado', () => {
  const product = new ProductModel({
    ...BASE,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20.5,
    profitPercentageScaled: 2050,
    salePriceCents: 1200
  });

  const json = JSON.stringify(product.toJSON());
  assert.ok(json.includes('"profitPercentage":20.5'));
  assert.equal(json.includes('profitPercentageScaled'), false);
});

test('stockRevision es técnico: default 0, entero seguro no negativo, oculto y compatible sin backfill', async () => {
  const product = new ProductModel(BASE);
  assert.equal(product.stockRevision, 0);
  const json = product.toJSON();
  assert.equal(json.stockRevision, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(json, 'stockRevision'), false);

  await new ProductModel({ ...BASE, stockRevision: 0 }).validate();
  await new ProductModel({ ...BASE, stockRevision: 7 }).validate();
  assert.deepEqual(await validationFields({ stockRevision: -1 }), ['stockRevision']);
  assert.deepEqual(await validationFields({ stockRevision: 1.5 }), ['stockRevision']);
  assert.deepEqual(await validationFields({ stockRevision: Number.MAX_SAFE_INTEGER + 1 }), ['stockRevision']);

  // Compatibilidad: documento existente sin stockRevision no debe exponer el campo;
  // el esquema define default 0 para nuevos documentos.
  const hydrated = ProductModel.hydrate({ ...BASE, _id: '507f1f77bcf86cd799439012' });
  assert.equal(hydrated.toJSON().stockRevision, undefined);
});
