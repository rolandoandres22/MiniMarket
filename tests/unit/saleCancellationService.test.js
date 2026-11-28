import test from 'node:test';
import assert from 'node:assert/strict';

import { createSaleCancellationService } from '../../src/services/saleCancellationService.js';
import { validateSaleCancellationRequest } from '../../src/validators/sale.validator.js';

const SALE_ID = '507f1f77bcf86cd799439099';
const USER = '507f1f77bcf86cd799439088';
const OTHER = '507f1f77bcf86cd799439089';
const ITEMS = [
  { productId: '507f1f77bcf86cd799439011', quantity: 3 },
  { productId: '507f1f77bcf86cd799439012', quantity: 2 }
];

function writeConflict() {
  const error = new Error('WriteConflict');
  error.code = 112;
  error.codeName = 'WriteConflict';
  error.errorLabels = ['TransientTransactionError'];
  return error;
}

function ambiguousCommit() {
  const error = new Error('UnknownTransactionCommitResult');
  error.errorLabels = ['UnknownTransactionCommitResult'];
  return error;
}

function makeDeps(options = {}) {
  const calls = {
    reads: [],
    updates: [],
    variations: [],
    sessions: 0,
    commits: 0,
    aborts: 0
  };
  // Mutaciones "ajenas" que confirman mientras la nuestra aborta: sobreviven
  // al rollback, igual que el commit de otra transacción en MongoDB.
  const external = [];
  const state = {
    sale: Object.prototype.hasOwnProperty.call(options, 'sale')
      ? options.sale
        ? { ...options.sale, items: (options.sale.items ?? []).map((item) => ({ ...item })) }
        : null
      : {
          _id: SALE_ID,
          sellerId: USER,
          status: 'confirmed',
          items: ITEMS.map((item) => ({ ...item })),
          saleNumber: 'S-000000000001',
          totalCents: 4600,
          businessSnapshot: { name: 'MiniMarket Central', address: 'Av. 1', phone: '555' }
        }
  };

  const SaleModel = {
    findOne(filter) {
      const entry = { filter, session: null };
      calls.reads.push(entry);
      return {
        session(session) {
          entry.session = session;
          return this;
        },
        then(resolve, reject) {
          const value = state.sale ? { ...state.sale, items: state.sale.items.map((i) => ({ ...i })) } : null;
          return Promise.resolve(value).then(resolve, reject);
        }
      };
    },
    async findOneAndUpdate(filter, update, updateOptions) {
      const entry = { filter, update, options: updateOptions, attempt: calls.updates.length + 1 };
      calls.updates.push(entry);
      if (typeof options.updateHook === 'function') {
        const hookResult = options.updateHook(entry, state, external);
        if (hookResult instanceof Error) throw hookResult;
      }
      if (state.sale && filter.status === 'confirmed' && state.sale.status === 'confirmed') {
        state.sale = { ...state.sale, ...update.$set };
        return { ...state.sale };
      }
      return null;
    }
  };

  const inventoryService = {
    async applyStockVariations(args) {
      calls.variations.push(args);
      if (options.variationError) throw options.variationError;
      return [];
    }
  };

  const connection = {
    startSession() {
      calls.sessions += 1;
      const session = { id: `session-${calls.sessions}` };
      // Doble que emula el rollback de MongoDB sobre el documento leído.
      const before = state.sale
        ? { ...state.sale, items: state.sale.items.map((item) => ({ ...item })) }
        : null;
      session.startTransaction = () => {};
      session.commitTransaction = async () => {
        calls.commits += 1;
        if (options.commitError) throw options.commitError;
      };
      session.abortTransaction = async () => {
        calls.aborts += 1;
        state.sale = before;
        for (const mutate of external.splice(0)) mutate();
      };
      session.endSession = async () => {};
      return session;
    }
  };

  return {
    calls,
    state,
    external,
    service: createSaleCancellationService({ SaleModel, inventoryService, connection, now: () => 1_700_000_000_000 })
  };
}

function cancelWith(deps, overrides = {}) {
  return deps.service.cancel({
    saleId: overrides.saleId ?? SALE_ID,
    reason: overrides.reason ?? 'Producto defectuoso',
    userId: overrides.userId ?? USER,
    role: overrides.role ?? 'seller',
    requestId: overrides.requestId ?? 'req-1'
  });
}

test('I5.1/I5.2: cancelación transiciona estado y compensa deltas del histórico', async () => {
  const deps = makeDeps();
  const body = await cancelWith(deps);

  assert.equal(body.status, 'cancelled');
  assert.equal(deps.state.sale.status, 'cancelled');
  assert.deepEqual(deps.state.sale.cancellation.deltas, ITEMS);
  assert.equal(deps.state.sale.cancellation.reason, 'Producto defectuoso');
  assert.equal(deps.state.sale.cancellation.requestId, 'req-1');
  assert.equal(deps.calls.variations.length, 1);
  assert.deepEqual(
    deps.calls.variations[0].variations,
    ITEMS.map((item) => ({ productId: item.productId, quantityChange: item.quantity }))
  );
  assert.equal(deps.calls.variations[0].movementType, 'saleCancellation');
  assert.equal(deps.calls.variations[0].originRef, `sales.cancel:${SALE_ID}`);
  assert.equal(deps.calls.variations[0].session.id, 'session-1');
  assert.equal(deps.calls.commits, 1);
  assert.equal(deps.calls.aborts, 0);
  assert.ok(deps.calls.reads.every((read) => read.session));
});

test('I5.1/R12-S01: seller no puede cancelar venta ajena; admin sí', async () => {
  const seller = makeDeps();
  await assert.rejects(cancelWith(seller, { userId: OTHER }), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'FORBIDDEN');
    return true;
  });
  assert.equal(seller.state.sale.status, 'confirmed');
  assert.equal(seller.calls.updates.length, 0);
  assert.equal(seller.calls.commits, 0);

  const admin = makeDeps();
  const body = await cancelWith(admin, { userId: OTHER, role: 'admin' });
  assert.equal(body.status, 'cancelled');
});

test('I5.3/R10-S02: segunda cancelación responde 409 sin reposición', async () => {
  const deps = makeDeps({ sale: { status: 'cancelled', sellerId: USER, items: ITEMS } });
  await assert.rejects(cancelWith(deps), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'CONFLICT');
    return true;
  });
  assert.equal(deps.calls.updates.length, 0);
  assert.equal(deps.calls.variations.length, 0);
  assert.equal(deps.calls.commits, 0);
});

test('I5.1: venta inexistente responde 404 sin escrituras', async () => {
  const deps = makeDeps({ sale: null });
  await assert.rejects(cancelWith(deps), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.code, 'NOT_FOUND');
    return true;
  });
  assert.equal(deps.calls.variations.length, 0);
  assert.equal(deps.calls.commits, 0);
});

test('I5.4/R10-S04: fallo en la reposición aborta todo sin stock parcial', async () => {
  const failure = new Error('fallo inyectado en inventario');
  const deps = makeDeps({ variationError: failure });
  await assert.rejects(cancelWith(deps), (error) => error === failure);
  assert.equal(deps.calls.aborts, 1);
  assert.equal(deps.calls.commits, 0);
  assert.equal(deps.state.sale.status, 'confirmed', 'el cambio de estado debe revertirse con el abort');
});

test('I5.6/R11-S01: commit ambiguo responde 500 con GET, sin reejecutar la reposición', async () => {
  const deps = makeDeps({ commitError: ambiguousCommit() });
  await assert.rejects(cancelWith(deps), (error) => {
    assert.equal(error.status, 500);
    assert.equal(error.code, 'INTERNAL_ERROR');
    assert.match(error.message, /GET \/api\/sales\/507f1f77bcf86cd799439099/);
    assert.match(error.message, /no reenvíe/i);
    return true;
  });
  assert.equal(deps.calls.sessions, 1, 'no se reejecuta la transacción');
  assert.equal(deps.calls.variations.length, 1, 'no hay segunda reposición');
});

test('I5.9: WriteConflict reintenta completo y relee estado, permisos y deltas', async () => {
  let changed = false;
  const deps = makeDeps({
    updateHook(entry, state, external) {
      if (entry.attempt === 1) {
        external.push(() => {
          state.sale = {
            ...state.sale,
            items: [{ productId: '507f1f77bcf86cd799439011', quantity: 7 }]
          };
        });
        changed = true;
        return writeConflict();
      }
      return undefined;
    }
  });
  const body = await cancelWith(deps);
  assert.equal(changed, true);
  assert.equal(body.status, 'cancelled');
  assert.equal(deps.calls.sessions, 2);
  assert.equal(deps.calls.reads.length, 2);
  assert.deepEqual(deps.state.sale.cancellation.deltas, [
    { productId: '507f1f77bcf86cd799439011', quantity: 7 }
  ]);
  assert.equal(deps.calls.variations.length, 1, 'solo el intento confirmado repone stock');
});

test('I5.9: el reintento vuelve a verificar permisos sobre la venta releída', async () => {
  const deps = makeDeps({
    updateHook(entry, state, external) {
      if (entry.attempt === 1) {
        external.push(() => {
          state.sale = { ...state.sale, sellerId: OTHER };
        });
        return writeConflict();
      }
      return undefined;
    }
  });
  await assert.rejects(cancelWith(deps), (error) => {
    assert.equal(error.status, 403);
    return true;
  });
  assert.equal(deps.calls.reads.length, 2);
  assert.equal(deps.calls.commits, 0);
  assert.equal(deps.calls.variations.length, 0);
});

test('I5.7/R11-S02: WriteConflict agotado se traduce a 409', async () => {
  const deps = makeDeps({ updateHook: () => writeConflict() });
  await assert.rejects(cancelWith(deps), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'CONFLICT');
    return true;
  });
  assert.equal(deps.calls.commits, 0);
});

test('I5.7: error de infraestructura no se disfraza de conflicto', async () => {
  const failure = new Error('red caída');
  const deps = makeDeps({ updateHook: () => failure });
  await assert.rejects(cancelWith(deps), (error) => error === failure);
});

test('I5.5: el tipo de validación de cancelación no acepta claves ni campos técnicos', () => {
  assert.deepEqual(validateSaleCancellationRequest({ reason: '  Error de carga  ' }), {
    reason: 'Error de carga'
  });
  assert.throws(
    () => validateSaleCancellationRequest({ reason: '   ' }),
    (error) => error.status === 400 && error.details[0].field === 'reason'
  );
  assert.throws(
    () => validateSaleCancellationRequest({ reason: 'x'.repeat(501) }),
    (error) => error.status === 400
  );
  assert.throws(
    () => validateSaleCancellationRequest({ reason: 'x', IdempotencyKey: 'abc' }),
    (error) => error.status === 400 && error.details[0].field === 'IdempotencyKey'
  );
});
