import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PurchaseOrderModel,
  PURCHASE_ORDER_CLOSURE_OUTCOMES,
  PURCHASE_ORDER_STATUSES
} from '../../src/models/purchaseOrder.model.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const USER = '507f1f77bcf86cd799439013';

const BASE = {
  orderNumber: 1,
  supplierId: A,
  createdBy: USER,
  items: [{ productId: B, ordered: 10 }]
};

async function validationFields(patch, base = BASE) {
  try {
    await new PurchaseOrderModel({ ...base, ...patch }).validate();
    return [];
  } catch (error) {
    assert.ok(error.errors, 'se esperaba ValidationError de Mongoose');
    return Object.keys(error.errors).sort();
  }
}

test('PurchaseOrder expone estados y outcomes correctos y deriva pending en toJSON', () => {
  assert.deepEqual([...PURCHASE_ORDER_STATUSES], ['draft', 'pending', 'received', 'cancelled']);
  assert.deepEqual([...PURCHASE_ORDER_CLOSURE_OUTCOMES], ['none', 'short', 'complete']);

  const order = new PurchaseOrderModel(BASE);
  order._id = '507f1f77bcf86cd799439014';
  order.items[0].received = 25;
  const json = order.toJSON();

  assert.equal(json.status, 'draft');
  assert.equal(json.id, '507f1f77bcf86cd799439014');
  assert.equal(json.version, 1);
  assert.equal(json.items[0].ordered, 10);
  assert.equal(json.items[0].received, 25);
  assert.equal(json.items[0].pending, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(json.items[0], '_id'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(json, '__v'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(BASE.items[0], 'pending'), false);
});

test('PurchaseOrder exige orderNumber, supplierId, creador, items y estado válido', async () => {
  assert.deepEqual(await validationFields({ orderNumber: undefined }), ['orderNumber']);
  assert.deepEqual(await validationFields({ supplierId: undefined }), ['supplierId']);
  assert.deepEqual(await validationFields({ createdBy: undefined }), ['createdBy']);
  assert.deepEqual(await validationFields({ items: [] }), ['items']);
  assert.deepEqual(await validationFields({ status: 'shipped' }), ['status']);
  assert.deepEqual(await validationFields({ status: 'pending' }), []);
});

test('PurchaseOrder rechaza IDs inválidos, cantidades decimales/cero/negativas y duplicados', async () => {
  assert.deepEqual(await validationFields({ supplierId: 'no-es-objectid' }), ['supplierId']);

  const baseDecimal = { ...BASE, items: [{ productId: B, ordered: 1.5 }] };
  assert.deepEqual(await validationFields({}, baseDecimal), ['items.0.ordered']);

  const baseZero = { ...BASE, items: [{ productId: B, ordered: 0 }] };
  assert.deepEqual(await validationFields({}, baseZero), ['items.0.ordered']);

  const baseNegative = { ...BASE, items: [{ productId: B, ordered: -1 }] };
  assert.deepEqual(await validationFields({}, baseNegative), ['items.0.ordered']);

  const baseDuplicate = {
    ...BASE,
    items: [
      { productId: B, ordered: 1 },
      { productId: B.toUpperCase(), ordered: 2 }
    ]
  };
  const fields = await validationFields({}, baseDuplicate);
  assert.ok(fields.includes('items'));
});

test('PurchaseOrder conserva excedente recibido y valida estructura de recepciones', async () => {
  const base = {
    ...BASE,
    receipts: [
      {
        idempotencyKey: 'rcv-001',
        createdBy: USER,
        originRef: 'entry-1',
        note: '  parcial recibida  ',
        lines: [{ productId: B, quantity: 25 }]
      }
    ]
  };
  const order = new PurchaseOrderModel({
    ...base,
    items: [{ productId: B, ordered: 10, received: 25 }]
  });
  await order.validate();
  const json = order.toJSON();
  assert.equal(json.items[0].pending, 0);
  assert.equal(json.items[0].received, 25);
  assert.equal(json.receipts.length, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(json.receipts[0], 'idempotencyKey'), false);
  assert.equal(json.receipts[0].originRef, 'entry-1');
  assert.equal(json.receipts[0].note, 'parcial recibida');
  assert.equal(Object.prototype.hasOwnProperty.call(json, 'note'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(PurchaseOrderModel.schema.paths, 'note'), false);

  const bad = { ...base, receipts: [{ ...base.receipts[0], lines: [] }] };
  const fields = await validationFields({}, bad);
  assert.ok(fields.some((field) => field.startsWith('receipts')));
});

test('PurchaseOrder solo permite motivo/outcome en cierre y declara sus índices', async () => {
  const fields = await validationFields({ closureReason: 'ya no sirve' });
  assert.ok(fields.includes('closureReason'));

  const closed = await validationFields({
    status: 'received',
    closureReason: 'Cierre administrativo',
    closureOutcome: 'short'
  });
  assert.deepEqual(closed, []);

  const indexes = PurchaseOrderModel.schema.indexes();
  const uniqueNumber = indexes.find(([keys]) => keys.orderNumber === 1);
  assert.ok(uniqueNumber);
  assert.equal(uniqueNumber[1].unique, true);
  assert.ok(indexes.some(([keys]) => keys.supplierId === 1 && keys.status === 1));
  assert.ok(indexes.some(([keys]) => keys.status === 1 && keys.createdAt === -1));
  assert.ok(indexes.some(([keys]) => keys['items.productId'] === 1 && keys.status === 1));
});
