import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PURCHASE_ORDER_VALID_STATUSES,
  validatePurchaseOrderCreate,
  validatePurchaseOrderIdempotencyHeader,
  validatePurchaseOrderReceive,
  validatePurchaseOrderStatus,
  validatePurchaseOrderUpdate
} from '../../src/validators/purchaseOrder.validator.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';

function fieldsOf(fn, body) {
  try {
    fn(body);
    return [];
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    return [...new Set(error.details.map((detail) => detail.field))].sort();
  }
}

const CREATE = { supplierId: A, items: [{ productId: B, quantity: 3 }] };
const RECEIVE = {
  items: [{ productId: B, quantity: 4 }],
  note: '  parcial  '
};

test('DTO de creación valida proveedor, productos y cantidades', () => {
  assert.deepEqual(validatePurchaseOrderCreate(CREATE), CREATE);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, { ...CREATE, supplierId: 'x' }), ['supplierId']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, { ...CREATE, items: [] }), ['items']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    items: [{ productId: B, quantity: 1.5 }]
  }), ['items[0].quantity']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    items: [{ productId: B, quantity: 0 }]
  }), ['items[0].quantity']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    items: [{ productId: B, quantity: -2 }]
  }), ['items[0].quantity']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    items: [{ productId: B, quantity: Number.MAX_SAFE_INTEGER + 1 }]
  }), ['items[0].quantity']);
});

test('DTOs rechazan duplicados y campos internos o desconocidos', () => {
  const duplicated = fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    items: [...CREATE.items, { productId: B, quantity: 1 }]
  });
  assert.ok(duplicated.includes('items[1].productId'));

  const forbidden = fieldsOf(validatePurchaseOrderCreate, {
    ...CREATE,
    orderNumber: 7,
    status: 'pending',
    received: 99,
    receipts: [],
    closureOutcome: 'complete',
    createdBy: A,
    version: 4
  });
  for (const field of ['orderNumber', 'status', 'received', 'receipts', 'closureOutcome', 'createdBy', 'version']) {
    assert.ok(forbidden.includes(field), `debe rechazar ${field}`);
  }
  assert.ok(fieldsOf(validatePurchaseOrderCreate, { ...CREATE, invented: true }).includes('invented'));
  assert.ok(fieldsOf(validatePurchaseOrderUpdate, { ...CREATE }).includes('version'));
});

test('la nota no corresponde al pedido: se rechaza en creación y edición', () => {
  assert.ok(fieldsOf(validatePurchaseOrderCreate, { ...CREATE, note: '  interna  ' }).includes('note'));
  assert.ok(fieldsOf(validatePurchaseOrderUpdate, { ...CREATE, version: 2, note: 'interna' }).includes('note'));
});

test('DTO de edición exige versión y mantiene la misma composición', () => {
  const update = { ...CREATE, version: 2 };
  assert.deepEqual(validatePurchaseOrderUpdate(update), update);
  assert.deepEqual(fieldsOf(validatePurchaseOrderUpdate, {
    ...CREATE,
    version: 0
  }), ['version']);
});

test('DTO de recepción normaliza líneas y nota sin idempotencyKey ni originRef', () => {
  assert.deepEqual(validatePurchaseOrderReceive(RECEIVE), { items: RECEIVE.items, note: 'parcial' });

  const bad = fieldsOf(validatePurchaseOrderReceive, {
    ...RECEIVE,
    items: [
      { productId: B, quantity: 1 },
      { productId: B, quantity: 2 }
    ]
  });
  assert.ok(bad.includes('items[1].productId'));

  for (const forbidden of ['idempotencyKey', 'originRef']) {
    const dto = { ...RECEIVE, [forbidden]: 'valor del cliente' };
    const fields = fieldsOf(validatePurchaseOrderReceive, dto);
    assert.ok(fields.includes(forbidden), `debe rechazar ${forbidden}`);
    assert.equal(Object.prototype.hasOwnProperty.call(fields, forbidden), false);
  }
  assert.ok(fieldsOf(validatePurchaseOrderReceive, { ...RECEIVE, received: 99 }).includes('received'));
  assert.ok(fieldsOf(validatePurchaseOrderReceive, { ...RECEIVE, receipts: [] }).includes('receipts'));
});

test('Idempotency-Key se valida solo como cabecera separada', () => {
  assert.equal(validatePurchaseOrderIdempotencyHeader('rcv-2026-001'), 'rcv-2026-001');

  assert.deepEqual(fieldsOf(validatePurchaseOrderIdempotencyHeader, undefined), ['Idempotency-Key']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderIdempotencyHeader, ['a', 'b']), ['Idempotency-Key']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderIdempotencyHeader, ''), ['Idempotency-Key']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderIdempotencyHeader, 'clave con espacios'), ['Idempotency-Key']);
  assert.deepEqual(fieldsOf(validatePurchaseOrderIdempotencyHeader, 'x'.repeat(256)), ['Idempotency-Key']);
});

test('clave de idempotencia no aparece en DTO normalizado, errores ni logs', () => {
  const secret = 'rcv-super-secreta-001';
  const dto = validatePurchaseOrderReceive({
    items: [{ productId: B, quantity: 1 }],
    note: 'ok'
  });
  const serialized = JSON.stringify(dto);
  assert.equal(serialized.includes(secret), false);
  assert.equal('idempotencyKey' in dto, false);

  let message = '';
  try {
    validatePurchaseOrderReceive({ ...RECEIVE, idempotencyKey: secret });
  } catch (error) {
    message = JSON.stringify(error);
  }
  assert.equal(message.includes(secret), false);
  assert.equal(message.includes('idempotencyKey'), true);
});

test('estados y enums se validan sin permitir valores inventados', () => {
  assert.deepEqual([...PURCHASE_ORDER_VALID_STATUSES], ['draft', 'pending', 'received', 'cancelled']);
  for (const status of PURCHASE_ORDER_VALID_STATUSES) {
    assert.equal(validatePurchaseOrderStatus(status), status);
  }
  assert.throws(
    () => validatePurchaseOrderStatus('shipped'),
    (error) => error.code === 'VALIDATION_ERROR'
  );
});
