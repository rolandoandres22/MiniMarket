import test from 'node:test';
import assert from 'node:assert/strict';

import { HttpError } from '../../src/utils/httpError.js';
import { computeClosureOutcome } from '../../src/services/purchaseOrderService.js';
import {
  createTransitionContext,
  TRANSITION_ORDER_ID,
  TRANSITION_PRODUCT_ID,
  TRANSITION_USER
} from '../helpers/purchaseOrderTransitionDoubles.js';

const OTHER_PRODUCT_ID = '507f1f77bcf86cd799439202';

async function expectHttpError(promise, status, code) {
  const error = await promise.then(() => null, (thrown) => thrown);
  assert.ok(error, 'Se esperaba un error HTTP');
  assert.equal(error.status, status);
  if (code) assert.equal(error.code, code);
  return error;
}

function closeOrder(ctx, dto = { reason: 'Cierre administrativo' }) {
  return ctx.service.close({
    id: TRANSITION_ORDER_ID,
    dto,
    userId: TRANSITION_USER
  });
}

test('CLOSE-U01: sin recepciones el resultado es none', () => {
  assert.equal(computeClosureOutcome([
    { productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 0 }
  ]), 'none');
});

test('CLOSE-U02: una recepción parcial produce short', () => {
  assert.equal(computeClosureOutcome([
    { productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 4 }
  ]), 'short');
});

test('CLOSE-U03: todos los productos completos o con excedente producen complete', () => {
  assert.equal(computeClosureOutcome([
    { productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 10 },
    { productId: OTHER_PRODUCT_ID, ordered: 10, received: 15 }
  ]), 'complete');
});

test('CLOSE-U04: excedente en A no compensa faltante en B', () => {
  assert.equal(computeClosureOutcome([
    { productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 15 },
    { productId: OTHER_PRODUCT_ID, ordered: 10, received: 5 }
  ]), 'short');
});

test('CLOSE-U05: cierre válido persiste auditoría y versión sin tocar stock, movimientos ni contador', async () => {
  const receipt = {
    originRef: 'purchaseOrders.receipt:historial',
    lines: [{ productId: TRANSITION_PRODUCT_ID, quantity: 4 }]
  };
  const ctx = createTransitionContext({
    order: {
      items: [{ productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 4 }],
      receipts: [receipt]
    }
  });

  const result = await closeOrder(ctx, { reason: '  Cierre por falta de mercadería  ' });

  assert.equal(result.status, 'received');
  assert.equal(result.closureReason, 'Cierre por falta de mercadería');
  assert.equal(result.closureOutcome, 'short');
  assert.equal(result.closedBy, TRANSITION_USER);
  assert.ok(result.closedAt instanceof Date);
  assert.equal(result.version, 3);
  assert.equal(result.orderNumber, 17);
  assert.equal(result.items[0].ordered, 10);
  assert.equal(result.items[0].received, 4);
  assert.equal(result.receipts.length, 1);
  assert.equal(ctx.calls.updates[0].filter.status, 'pending');
  assert.equal(ctx.calls.updates[0].filter.version, 2);
  assert.deepEqual(ctx.calls.variations, []);
  assert.deepEqual(ctx.calls.movements, []);
  assert.deepEqual(ctx.calls.counterWrites, []);
  assert.equal(ctx.calls.commits, 1);
});

test('CLOSE-U06: no se puede cerrar un draft', async () => {
  const ctx = createTransitionContext({ order: { status: 'draft' } });
  await expectHttpError(closeOrder(ctx), 409, 'CONFLICT');
  assert.equal(ctx.calls.updates.length, 0);
});

test('CLOSE-U07: no se puede cerrar un pedido ya terminal', async () => {
  for (const status of ['received', 'cancelled']) {
    const ctx = createTransitionContext({ order: { status } });
    await expectHttpError(closeOrder(ctx), 409, 'CONFLICT');
    assert.equal(ctx.calls.updates.length, 0);
  }
});

test('CLOSE-U08: versión obsoleta se traduce a 409 sin cambios', async () => {
  const ctx = createTransitionContext({
    onBeforeUpdate: (state) => { state.order.version = 3; }
  });
  await expectHttpError(closeOrder(ctx), 409, 'CONFLICT');
  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.calls.commits, 0);
});

test('CLOSE-U09: DTO estricto rechaza falta de motivo y datos derivados', async () => {
  const ctx = createTransitionContext();
  const invalid = [
    {},
    { reason: '   ' },
    { reason: 'Motivo', closureOutcome: 'complete' },
    { reason: 'Motivo', status: 'received' },
    { reason: 'Motivo', closedBy: TRANSITION_USER }
  ];
  for (const dto of invalid) {
    await expectHttpError(closeOrder(ctx, dto), 400, 'VALIDATION_ERROR');
  }
  assert.equal(ctx.calls.updates.length, 0);
});

test('CLOSE-U10: fallo de escritura aborta sin confirmar ni mutar el pedido', async () => {
  const ctx = createTransitionContext({
    failUpdate: new HttpError(500, 'INTERNAL_ERROR', 'Fallo de escritura inyectado')
  });
  await expectHttpError(closeOrder(ctx), 500, 'INTERNAL_ERROR');
  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.version, 2);
  assert.equal(ctx.calls.commits, 0);
  assert.equal(ctx.calls.aborts, 1);
});

test('CLOSE-U11: fallo de commit aborta la transacción', async () => {
  const ctx = createTransitionContext({
    failCommit: new HttpError(500, 'INTERNAL_ERROR', 'Fallo de commit inyectado')
  });
  await expectHttpError(closeOrder(ctx), 500, 'INTERNAL_ERROR');
  assert.equal(ctx.calls.commits, 0);
  assert.equal(ctx.calls.aborts, 1);
});
