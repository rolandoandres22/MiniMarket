import test from 'node:test';
import assert from 'node:assert/strict';

import { StockMovementModel } from '../../src/models/stockMovement.model.js';

const BASE = {
  productId: '507f1f77bcf86cd799439011',
  type: 'entry',
  quantityChange: 10,
  previousStock: -5,
  newStock: 5,
  userId: '507f1f77bcf86cd799439012',
  reason: 'Ingreso inicial',
  originRef: 'inventory.entries',
  timestamp: new Date('2026-11-22T10:00:00.000Z')
};

async function validationFields(patch) {
  try {
    await new StockMovementModel({ ...BASE, ...patch }).validate();
    return [];
  } catch (error) {
    assert.ok(error.errors, 'se esperaba un ValidationError de Mongoose');
    return Object.keys(error.errors).sort();
  }
}

test('StockMovement expone campos aprobados y toJSON oculta metadatos internos', () => {
  const movement = new StockMovementModel(BASE);
  movement._id = '507f1f77bcf86cd799439099';
  const json = movement.toJSON();

  assert.equal(json.id, '507f1f77bcf86cd799439099');
  assert.equal(String(json.productId), BASE.productId);
  assert.equal(json.type, 'entry');
  assert.equal(json.quantityChange, 10);
  assert.equal(json.previousStock, -5);
  assert.equal(json.newStock, 5);
  assert.equal(String(json.userId), BASE.userId);
  assert.equal(json.reason, 'Ingreso inicial');
  assert.equal(json.originRef, 'inventory.entries');
  assert.equal(new Date(json.timestamp).toISOString(), '2026-11-22T10:00:00.000Z');
  assert.equal(json._id, undefined);
  assert.equal(json.__v, undefined);
});

test('StockMovement requiere campos obligatorios del contrato', async () => {
  const movement = new StockMovementModel({});
  let fields = [];
  try { await new StockMovementModel({}).validate(); } catch (e) { fields = Object.keys(e.errors || {}).sort(); }
  assert.ok(fields.includes('productId'));
  assert.ok(fields.includes('type'));
  assert.ok(fields.includes('quantityChange'));
  assert.ok(fields.includes('previousStock'));
  assert.ok(fields.includes('newStock'));
  assert.ok(fields.includes('userId'));
  assert.ok(fields.includes('originRef'));
  // timestamp tiene default; reason es opcional
  assert.equal(fields.includes('timestamp'), false);
  assert.equal(fields.includes('reason'), false);
  assert.ok(movement.timestamp instanceof Date);
});

test('StockMovement rechaza type fuera del enum aprobado', async () => {
  const fields = await validationFields({ type: 'notApproved' });
  assert.deepEqual(fields, ['type']);
});

test('StockMovement acepta ajustes y saldos negativos enteros seguros', async () => {
  const fields = await validationFields({
    type: 'adjustment',
    quantityChange: -3,
    previousStock: 2,
    newStock: -1,
    originRef: 'inventory.adjustments',
    reason: 'Rotura'
  });
  assert.deepEqual(fields, []);
});

test('StockMovement rechaza cantidades/saldos no enteros seguros', async () => {
  for (const field of ['quantityChange', 'previousStock', 'newStock']) {
    const decimal = await validationFields({ [field]: 1.5 });
    assert.deepEqual(decimal, [field], `${field} decimal debe rechazarse`);
    const unsafe = await validationFields({ [field]: Number.MAX_SAFE_INTEGER + 1 });
    assert.deepEqual(unsafe, [field], `${field} inseguro debe rechazarse`);
  }
});

test('StockMovement define índice de historial productId + timestamp DESC + _id DESC', () => {
  const indexes = StockMovementModel.schema.indexes();
  const found = indexes.find(([fields]) =>
    fields.productId === 1 && fields.timestamp === -1 && fields._id === -1
  );
  assert.ok(found, 'debe existir índice de historial');
});

test('StockMovement no usa timestamps automáticos de Mongoose', () => {
  assert.equal(StockMovementModel.schema.options.timestamps, false);
});
