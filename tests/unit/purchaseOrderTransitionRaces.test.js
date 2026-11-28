import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTransitionContext,
  TRANSITION_ORDER_ID,
  TRANSITION_PRODUCT_ID,
  TRANSITION_USER
} from '../helpers/purchaseOrderTransitionDoubles.js';

async function expectConflict(promise) {
  const error = await promise.then(() => null, (thrown) => thrown);
  assert.ok(error, 'Se esperaba conflicto de concurrencia');
  assert.equal(error.status, 409);
  assert.equal(error.code, 'CONFLICT');
  return error;
}

function simulateWinningReceipt(state) {
  state.order.version += 1;
  state.order.items[0].received += 2;
  state.order.receipts.push({
    originRef: 'purchaseOrders.receipt:concurrente',
    lines: [{ productId: TRANSITION_PRODUCT_ID, quantity: 2 }]
  });
}

function simulateWinningClosure(state) {
  state.order.status = 'received';
  state.order.version += 1;
  state.order.closureReason = 'Cierre ganador';
  state.order.closureOutcome = 'none';
  state.order.closedBy = TRANSITION_USER;
}

function simulateWinningCancellation(state) {
  state.order.status = 'cancelled';
  state.order.version += 1;
  state.order.cancelledBy = TRANSITION_USER;
}

function simulatePendingEdit(state) {
  state.order.version += 1;
  state.order.items[0].ordered = 12;
}

function close(ctx) {
  return ctx.service.close({
    id: TRANSITION_ORDER_ID,
    dto: { reason: 'Cierre bajo contención' },
    userId: TRANSITION_USER
  });
}

function cancel(ctx) {
  return ctx.service.cancel({ id: TRANSITION_ORDER_ID, dto: {}, userId: TRANSITION_USER });
}

test('RACE-U01: recepción que gana antes del cierre deja fallar el cierre', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulateWinningReceipt });
  await expectConflict(close(ctx));

  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.receipts.length, 1);
  assert.equal(ctx.state.order.closureReason, undefined);
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U02: recepción que gana antes de la cancelación deja fallar la cancelación', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulateWinningReceipt });
  await expectConflict(cancel(ctx));

  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.receipts.length, 1);
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U03: el segundo cierre concurrente responde 409 y no sobrescribe la auditoría', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulateWinningClosure });
  await expectConflict(close(ctx));

  assert.equal(ctx.state.order.status, 'received');
  assert.equal(ctx.state.order.version, 3);
  assert.equal(ctx.state.order.closureReason, 'Cierre ganador');
  assert.equal(ctx.calls.updates[0].update.$set.closureReason, 'Cierre bajo contención');
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U04: la segunda cancelación concurrente responde 409 y no sobrescribe la auditoría', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulateWinningCancellation });
  await expectConflict(cancel(ctx));

  assert.equal(ctx.state.order.status, 'cancelled');
  assert.equal(ctx.state.order.version, 3);
  assert.equal(ctx.state.order.cancelledBy, TRANSITION_USER);
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U05: edición pending concurrente con cierre se resuelve por versión', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulatePendingEdit });
  await expectConflict(close(ctx));

  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.items[0].ordered, 12);
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U06: edición pending concurrente con cancelación se resuelve por versión', async () => {
  const ctx = createTransitionContext({ onBeforeUpdate: simulatePendingEdit });
  await expectConflict(cancel(ctx));

  assert.equal(ctx.state.order.status, 'pending');
  assert.equal(ctx.state.order.items[0].ordered, 12);
  assert.equal(ctx.calls.commits, 0);
});

test('RACE-U07: la versión leída queda obsoleta y ambas transiciones responden 409', async () => {
  const obsolete = (state) => { state.order.version += 1; };
  const closing = createTransitionContext({ onBeforeUpdate: obsolete });
  const cancelling = createTransitionContext({ onBeforeUpdate: obsolete });

  await expectConflict(close(closing));
  await expectConflict(cancel(cancelling));

  assert.equal(closing.state.order.status, 'pending');
  assert.equal(cancelling.state.order.status, 'pending');
  assert.equal(closing.calls.commits, 0);
  assert.equal(cancelling.calls.commits, 0);
});

test('RACE-U08: cierre y cancelación no escriben la guarda técnica de ADR-033', async () => {
  const closing = createTransitionContext();
  const cancelling = createTransitionContext();

  const closed = await close(closing);
  const cancelled = await cancel(cancelling);

  assert.equal(closed.status, 'received');
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(closing.calls.guardWrites, 0);
  assert.equal(cancelling.calls.guardWrites, 0);
  for (const ctx of [closing, cancelling]) {
    const product = ctx.state.products.get(TRANSITION_PRODUCT_ID.toLowerCase());
    assert.equal(product.pendingOrderGuardRevision, 5, 'no se decrementa la revisión técnica');
  }
});
