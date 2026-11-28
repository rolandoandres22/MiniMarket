import test from 'node:test';
import assert from 'node:assert/strict';

import { HttpError } from '../../src/utils/httpError.js';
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

function cancelOrder(ctx, dto = {}) {
  return ctx.service.cancel({
    id: TRANSITION_ORDER_ID,
    dto,
    userId: TRANSITION_USER
  });
}

test('CANCEL-U01: Decisión B permite cancelar un draft sin recepciones', async () => {
  const ctx = createTransitionContext({ order: { status: 'draft' } });
  const result = await cancelOrder(ctx, { reason: 'Pedido erróneo' });

  assert.equal(result.status, 'cancelled');
  assert.equal(result.cancellationReason, 'Pedido erróneo');
  assert.equal(result.cancelledBy, TRANSITION_USER);
  assert.ok(result.cancelledAt instanceof Date);
  assert.equal(result.version, 3);
});

test('CANCEL-U02: cancelación limpia conserva datos y no escribe stock, movimientos ni contador', async () => {
  const ctx = createTransitionContext();
  const result = await cancelOrder(ctx);

  assert.equal(result.status, 'cancelled');
  assert.equal(result.cancellationReason, undefined);
  assert.equal(result.orderNumber, 17);
  assert.equal(result.items[0].ordered, 10);
  assert.equal(result.items[0].received, 0);
  assert.deepEqual(result.receipts, []);
  assert.equal(result.version, 3);
  assert.equal(ctx.calls.updates[0].filter.status, 'pending');
  assert.equal(ctx.calls.updates[0].filter.version, 2);
  assert.deepEqual(ctx.calls.variations, []);
  assert.deepEqual(ctx.calls.movements, []);
  assert.deepEqual(ctx.calls.counterWrites, []);
  assert.equal(ctx.calls.commits, 1);
});

test('CANCEL-U03: historial de recepciones impide cancelar', async () => {
  const ctx = createTransitionContext({
    order: {
      receipts: [{
        originRef: 'purchaseOrders.receipt:histórico',
        lines: [{ productId: TRANSITION_PRODUCT_ID, quantity: 2 }]
      }]
    }
  });
  await expectHttpError(cancelOrder(ctx), 409, 'CONFLICT');
  assert.equal(ctx.state.order.status, 'pending');
});

test('CANCEL-U04: acumulados recibidos sin receipts impiden cancelar', async () => {
  const ctx = createTransitionContext({
    order: { items: [{ productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 3 }] }
  });
  await expectHttpError(cancelOrder(ctx), 409, 'CONFLICT');
  assert.equal(ctx.calls.updates.length, 0);
});

test('CANCEL-U05: anomalía entre historial y productos se rechaza de forma segura', async () => {
  const ctx = createTransitionContext({
    order: {
      receipts: [{
        originRef: 'purchaseOrders.receipt:inconsistente',
        lines: [{ productId: OTHER_PRODUCT_ID, quantity: 1 }]
      }]
    }
  });
  await expectHttpError(cancelOrder(ctx), 500, 'INTERNAL_ERROR');
  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.calls.commits, 0);
});

test('CANCEL-U06: estados terminales rechazan nueva cancelación', async () => {
  for (const status of ['received', 'cancelled']) {
    const ctx = createTransitionContext({ order: { status } });
    await expectHttpError(cancelOrder(ctx), 409, 'CONFLICT');
    assert.equal(ctx.calls.updates.length, 0);
  }
});

test('CANCEL-U07: versión obsoleta se traduce a 409 sin cambios', async () => {
  const ctx = createTransitionContext({
    onBeforeUpdate: (state) => { state.order.version = 5; }
  });
  await expectHttpError(cancelOrder(ctx), 409, 'CONFLICT');
  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.calls.commits, 0);
});

test('CANCEL-U08: DTO estricto rechaza cam técnico; motivo es opcional', async () => {
  const ctx = createTransitionContext();
  const invalid = [
    { closureOutcome: 'none' },
    { closureReason: 'Motivo' },
    { status: 'cancelled' },
    { cancelledBy: TRANSITION_USER },
    { reason: 'x'.repeat(501) }
  ];
  for (const dto of invalid) {
    await expectHttpError(cancelOrder(ctx, dto), 400, 'VALIDATION_ERROR');
  }
  assert.equal(ctx.calls.updates.length, 0);

  const accepted = createTransitionContext();
  const result = await cancelOrder(accepted, { reason: '  Motivo opcional  ' });
  assert.equal(result.cancellationReason, 'Motivo opcional');
});

test('CANCEL-U09: fallo de escritura aborta sin confirmar ni mutar el pedido', async () => {
  const ctx = createTransitionContext({
    failUpdate: new HttpError(500, 'INTERNAL_ERROR', 'Fallo de escritura inyectado')
  });
  await expectHttpError(cancelOrder(ctx), 500, 'INTERNAL_ERROR');
  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.version, 2);
  assert.equal(ctx.calls.commits, 0);
  assert.equal(ctx.calls.aborts, 1);
});

test('CANCEL-U10: fallo de commit aborta la transacción', async () => {
  const ctx = createTransitionContext({
    failCommit: new HttpError(500, 'INTERNAL_ERROR', 'Fallo de commit inyectado')
  });
  await expectHttpError(cancelOrder(ctx), 500, 'INTERNAL_ERROR');
  assert.equal(ctx.calls.commits, 0);
  assert.equal(ctx.calls.aborts, 1);
});
