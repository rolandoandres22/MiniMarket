import { createPurchaseOrderService } from '../../src/services/purchaseOrderService.js';

export const TRANSITION_USER = '507f1f77bcf86cd799439001';
export const TRANSITION_ORDER_ID = '507f1f77bcf86cd799439301';
export const TRANSITION_SUPPLIER_ID = '507f1f77bcf86cd799439101';
export const TRANSITION_PRODUCT_ID = '507f1f77bcf86cd799439201';

function getPath(document, path) {
  return String(path).split('.').reduce((value, part) => value?.[part], document);
}

function setPath(document, path, value) {
  const parts = String(path).split('.');
  let target = document;
  for (const part of parts.slice(0, -1)) {
    if (target[part] === undefined) target[part] = {};
    target = target[part];
  }
  target[parts.at(-1)] = value;
}

function queryOf(result) {
  const resolveResult = () => (typeof result === 'function' ? result() : result);
  return {
    session() { return this; },
    lean() { return Promise.resolve(resolveResult()); },
    then(resolve, reject) { return Promise.resolve(resolveResult()).then(resolve, reject); }
  };
}

function matchesFilter(document, filter = {}) {
  return Object.entries(filter).every(([path, expected]) => {
    const actual = getPath(document, path);
    if (String(expected).toLowerCase().endsWith(TRANSITION_ORDER_ID.toLowerCase())) {
      return String(actual).toLowerCase() === String(expected).toLowerCase();
    }
    return actual === expected;
  });
}

/**
 * Dobles explícitos: permiten inyectar una carrera mutando el pedido justo
 * antes de la escritura condicional, y registran Commit/Abort para distinguir
 * rollback de confirmación. NO sustituyen a las pruebas reales de MongoDB.
 */
export function createTransitionContext({
  order: overrides = {},
  onBeforeUpdate,
  onBeforeFind,
  failUpdate,
  failCommit
} = {}) {
  const state = {
    order: {
      _id: TRANSITION_ORDER_ID,
      orderNumber: 17,
      supplierId: TRANSITION_SUPPLIER_ID,
      status: 'pending',
      version: 2,
      items: [{ productId: TRANSITION_PRODUCT_ID, ordered: 10, received: 0 }],
      receipts: [],
      createdBy: TRANSITION_USER,
      ...overrides
    },
    products: new Map(),
    calls: {
      updates: [],
      variations: [],
      movements: [],
      counterWrites: [],
      guardWrites: 0,
      commits: 0,
      aborts: 0,
      sessions: 0
    }
  };

  for (const item of state.order.items) {
    state.products.set(String(item.productId).toLowerCase(), {
      _id: item.productId,
      isActive: true,
      stock: 10,
      stockRevision: 1,
      pendingOrderGuardRevision: 5,
      suppliers: [TRANSITION_SUPPLIER_ID],
      primarySupplier: TRANSITION_SUPPLIER_ID
    });
  }

  const Orders = {
    findById() {
      if (onBeforeFind) onBeforeFind(state);
      return queryOf(() => state.order);
    },
    async updateOne(filter, update, options = {}) {
      state.calls.updates.push({ filter: { ...filter }, update: structuredClone(update) });
      if (failUpdate) throw failUpdate;
      if (onBeforeUpdate) await onBeforeUpdate(state, { filter, update });
      if (!matchesFilter(state.order, filter)) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      for (const [operator, fields] of Object.entries(update)) {
        for (const [path, value] of Object.entries(fields ?? {})) {
          if (operator === '$set') {
            setPath(state.order, path, value);
          } else if (operator === '$inc') {
            setPath(state.order, path, (getPath(state.order, path) ?? 0) + value);
          } else if (operator === '$push') {
            const current = getPath(state.order, path) ?? [];
            current.push(value);
            setPath(state.order, path, current);
          }
        }
      }
      return { matchedCount: 1, modifiedCount: 1, options };
    }
  };

  const connection = {
    async startSession() {
      state.calls.sessions += 1;
      return {
        startTransaction() {},
        async commitTransaction() {
          if (failCommit) throw failCommit;
          state.calls.commits += 1;
        },
        async abortTransaction() { state.calls.aborts += 1; },
        async endSession() {}
      };
    }
  };

  const inventoryService = {
    async applyStockVariations(payload) {
      state.calls.variations.push(payload);
      for (const variation of payload.variations) {
        const product = state.products.get(String(variation.productId).toLowerCase());
        if (!product) throw new Error('Producto inexistente en el doble');
        product.stock += variation.quantityChange;
        product.stockRevision += 1;
      }
      state.calls.movements.push(payload.originRef);
    }
  };

  const service = createPurchaseOrderService({
    PurchaseOrderModel: Orders,
    SupplierModel: {
      findById() {
        return queryOf({ _id: state.order.supplierId, isActive: true });
      }
    },
    ProductModel: {
      find() {
        return queryOf(() => [...state.products.values()]);
      },
      async updateOne() {
        state.calls.guardWrites += 1;
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    CounterModel: {
      async findOneAndUpdate() {
        state.calls.counterWrites.push('counter');
        return { key: 'purchaseOrderNumber', sequence: 18 };
      }
    },
    IdempotencyRecordModel: {
      findOne() { return queryOf(null); },
      async create() { return []; },
      async updateOne() { return { matchedCount: 1 }; }
    },
    inventoryService,
    connection
  });

  return { service, state, calls: state.calls };
}
