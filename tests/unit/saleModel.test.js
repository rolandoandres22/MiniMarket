import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { SaleModel } from '../../src/models/sale.model.js';
import { CounterModel, SALE_NUMBER_COUNTER_KEY } from '../../src/models/counter.model.js';
import { ensureCounter, isCounterKeyDuplicateError } from '../../src/services/counterService.js';
import { testMongoUri } from '../helpers/buildAuthApp.js';

const SELLER_ID = '507f1f77bcf86cd799439011';
const PRODUCT_ID = '507f1f77bcf86cd799439012';

const BASE = {
  saleNumber: 'V-0000000001',
  sellerId: SELLER_ID,
  items: [
    {
      productId: PRODUCT_ID,
      name: 'Pan',
      barcode: 'PAN1',
      quantity: 2,
      unitPriceCents: 1000,
      subtotalCents: 2000
    }
  ],
  discount: { type: 'fixed', value: 0, amountCents: 0 },
  totalCents: 2000,
  paymentMethod: 'cash',
  businessSnapshot: { name: 'MiniMarket', address: 'Calle 1', phone: '123456' },
  confirmation: {
    previewFingerprint: 'a'.repeat(64),
    priceRevisions: {},
    stockRevisions: {},
    acceptedNegativeStock: false,
    deficitFinalAtPreview: 0,
    incrementoDeficitAtPreview: 0
  }
};

test('Sale expone id y campos públicos, y oculta confirmation en toJSON', () => {
  const sale = new SaleModel(BASE);
  sale._id = '507f1f77bcf86cd799439099';
  const json = sale.toJSON();

  assert.equal(json.id, '507f1f77bcf86cd799439099');
  assert.equal(json.saleNumber, BASE.saleNumber);
  assert.equal(json.status, 'confirmed');
  assert.equal(json.items.length, 1);
  assert.equal(String(json.items[0].productId), PRODUCT_ID);
  assert.equal(json.discount.amountCents, 0);
  assert.equal(json.totalCents, 2000);
  assert.equal(json.businessSnapshot.name, 'MiniMarket');
  assert.equal(json.confirmation, undefined);
  assert.equal(json._id, undefined);
  assert.equal(json.__v, undefined);
  assert.equal(SaleModel.schema.options.timestamps, true);
});

test('Sale valida renglones embebidos, enum de pago, descuento y snapshot', async () => {
  await new SaleModel(BASE).validate();

  async function invalidFields(patch) {
    try {
      await new SaleModel({ ...BASE, ...patch }).validate();
      return [];
    } catch (error) {
      assert.ok(error.errors, 'se esperaba ValidationError');
      return Object.keys(error.errors);
    }
  }

  const payment = await invalidFields({ paymentMethod: 'cheque' });
  assert.ok(payment.includes('paymentMethod'));

  const quantity = await invalidFields({
    items: [{ ...BASE.items[0], quantity: 0 }]
  });
  assert.ok(quantity.some((field) => field.includes('quantity')));

  const discount = await invalidFields({
    discount: { type: 'unknown', value: 1, amountCents: 1 }
  });
  assert.ok(discount.some((field) => field.includes('type')));

  const snapshot = await invalidFields({ businessSnapshot: { name: 'Sin dirección' } });
  assert.ok(snapshot.some((field) => field.includes('address') || field.includes('phone')));
});

test('Sale declara índices único de saleNumber, por vendedor y por fecha', () => {
  const indexes = SaleModel.schema.indexes();
  const saleNumberIndex = indexes.find(([fields]) => fields.saleNumber === 1);
  assert.ok(saleNumberIndex, 'debe existir el índice de saleNumber');
  assert.equal(saleNumberIndex[1].unique, true);

  assert.ok(
    indexes.some(([fields]) => fields.sellerId === 1 && fields.createdAt === -1),
    'debe existir el índice { sellerId: 1, createdAt: -1 }'
  );
  assert.ok(
    indexes.some(([fields]) => Object.keys(fields).length === 1 && fields.createdAt === -1),
    'debe existir el índice { createdAt: -1 }'
  );
});

test('Counter define key único y sequence entero seguro con inicial 0', async () => {
  const indexes = CounterModel.schema.indexes();
  const keyIndex = indexes.find(([fields]) => fields.key === 1);
  assert.ok(keyIndex);
  assert.equal(keyIndex[1].unique, true);
  assert.equal(CounterModel.schema.options.timestamps, false);
  assert.equal(CounterModel.schema.path('sequence').options.default, 0);

  await new CounterModel({ key: SALE_NUMBER_COUNTER_KEY }).validate();
  await assert.rejects(
    () => new CounterModel({ key: SALE_NUMBER_COUNTER_KEY, sequence: 1.5 }).validate(),
    (error) => Boolean(error.errors?.sequence)
  );
});

// Evidencia real solo si hay una URI aislada configurada. Nunca se usa la base
// de desarrollo/producción. Si no hay URI, la prueba se omite explícitamente.
const isolatedUri = testMongoUri('minimarket_test_06_sales_i1');

test(
  'índices únicos reales rechazan saleNumber y Counter.key duplicados (BD aislada)',
  { skip: isolatedUri ? false : 'sin MONGODB_URI: no se ejecuta prueba de base' },
  async () => {
    const connection = await mongoose
      .createConnection(isolatedUri, { serverSelectionTimeoutMS: 15000 })
      .asPromise();

    try {
      const Sale = connection.model('SaleI1', SaleModel.schema);
      const Counter = connection.model('CounterI1', CounterModel.schema);
      await Promise.all([Sale.init(), Counter.init()]);
      await Promise.all([Sale.deleteMany({}), Counter.deleteMany({})]);

      await Sale.create(BASE);
      await assert.rejects(() => Sale.create(BASE), (error) => error.code === 11000);

      await Counter.create({ key: SALE_NUMBER_COUNTER_KEY, sequence: 0 });
      await assert.rejects(
        () => Counter.create({ key: SALE_NUMBER_COUNTER_KEY, sequence: 0 }),
        (error) => error.code === 11000
      );
    } finally {
      await connection.dropDatabase();
      await connection.close();
    }
  }
);

test(
  'carrera real de N inicializaciones concurrentes deja un solo Counter (BD aislada)',
  { skip: isolatedUri ? false : 'sin MONGODB_URI: no se ejecuta prueba de base' },
  async () => {
    const connection = await mongoose
      .createConnection(isolatedUri, { serverSelectionTimeoutMS: 15000 })
      .asPromise();

    try {
      const Counter = connection.model('CounterI1Race', CounterModel.schema);
      await Counter.init();
      await Counter.deleteMany({});

      const results = await Promise.allSettled(
        Array.from({ length: 12 }, () => ensureCounter(Counter))
      );
      const failures = results.filter((result) => result.status === 'rejected');

      // E11000 del índice de `key` es una carrera esperada y se resuelve
      // releyendo; cualquier otro rechazo invalida la inicialización.
      for (const failure of failures) {
        assert.equal(
          isCounterKeyDuplicateError(failure.reason),
          true,
          'solo se admite E11000 de Counter.key como carrera de inicialización'
        );
      }

      assert.equal(results.length - failures.length, 12);
      assert.equal(await Counter.countDocuments({ key: SALE_NUMBER_COUNTER_KEY }), 1);
      const counter = await Counter.findOne({ key: SALE_NUMBER_COUNTER_KEY });
      assert.equal(counter.sequence, 0);
    } finally {
      await connection.dropDatabase();
      await connection.close();
    }
  }
);
