import { createProductService } from '../../src/services/productService.js';

export const PRODUCT_ID = '507f1f77bcf86cd799439011';
export const OTHER_PRODUCT_ID = '507f1f77bcf86cd799439012';
export const CATEGORY_ID = '507f1f77bcf86cd799439021';
export const OTHER_CATEGORY_ID = '507f1f77bcf86cd799439022';
export const SUPPLIER_ID = '507f1f77bcf86cd799439031';
export const OTHER_SUPPLIER_ID = '507f1f77bcf86cd799439032';
export const UNKNOWN_ID = '507f1f77bcf86cd799439099';

export function thenable(value) {
  return {
    session() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

export function createConnection({ onCommit } = {}) {
  const state = { commits: 0, aborts: 0, sessions: 0 };
  const connection = {
    async startSession() {
      state.sessions += 1;
      return {
        id: state.sessions,
        startTransaction() {},
        async commitTransaction() {
          state.commits += 1;
          if (onCommit) {
            await onCommit(state.commits);
          }
        },
        async abortTransaction() {
          state.aborts += 1;
        },
        async endSession() {}
      };
    }
  };

  return { connection, state };
}

function query(value, calls, key, session) {
  return {
    session(nextSession) {
      calls.sessions.push({ key, session: nextSession });
      return this;
    },
    then(resolve, reject) {
      if (session) {
        calls.sessions.push({ key, session });
      }
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

export function buildProductModel({ getProduct, onSave } = {}) {
  const calls = { byId: [], updates: [], saves: [], sessions: [] };
  const current = getProduct ?? (() => null);

  class ProductModelDouble {
    constructor(payload) {
      Object.assign(this, payload);
    }

    async save(options = {}) {
      calls.saves.push({ payload: { ...this }, session: options.session });
      if (onSave) {
        await onSave(this, calls.saves.length);
      }
      return this;
    }
  }

  ProductModelDouble.findById = (id) => {
    calls.byId.push(id);
    return query(current(), calls, 'productById');
  };
  ProductModelDouble.updateOne = (filter, update, options) => {
    calls.updates.push({ filter, update, options });
    return thenable({ matchedCount: 1, modifiedCount: 1 });
  };
  ProductModelDouble.calls = calls;

  return ProductModelDouble;
}

export function buildCategoryModel({ categories = new Map() } = {}) {
  const calls = { byId: [], updates: [], sessions: [] };

  const CategoryModelDouble = {
    calls,
    findById(id) {
      calls.byId.push(id);
      return query(categories.get(id), calls, 'categoryById');
    },
    updateOne(filter, update, options) {
      calls.updates.push({ filter, update, options });
      return thenable({ matchedCount: 1, modifiedCount: 1 });
    }
  };

  return CategoryModelDouble;
}

export function buildSupplierModel({ suppliers = new Map() } = {}) {
  const calls = { byId: [], sessions: [] };

  const SupplierModelDouble = {
    calls,
    findById(id) {
      calls.byId.push(id);
      return query(suppliers.get(id), calls, 'supplierById');
    }
  };

  return SupplierModelDouble;
}

export function validProduct(overrides = {}) {
  return {
    _id: PRODUCT_ID,
    name: 'Pan',
    description: '',
    barcode: 'PAN1',
    barcodeNormalized: 'PAN1',
    stock: 5,
    minStock: 0,
    categoryId: CATEGORY_ID,
    suppliers: [SUPPLIER_ID],
    primarySupplier: SUPPLIER_ID,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 2500,
    isActive: true,
    version: 1,
    pendingOrderGuardRevision: 0,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides
  };
}

export function validCalculatedCreate(overrides = {}) {
  return {
    name: 'Pan',
    description: '',
    stock: 0,
    minStock: 0,
    barcode: 'pan1',
    categoryId: CATEGORY_ID,
    suppliers: [SUPPLIER_ID],
    primarySupplier: SUPPLIER_ID,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20,
    isActive: true,
    ...overrides
  };
}

export function validManualCreate(overrides = {}) {
  return {
    name: 'Galletitas',
    barcode: 'GALLE1',
    categoryId: CATEGORY_ID,
    pricingMode: 'MANUAL',
    costPriceCents: 1000,
    salePriceCents: 2500,
    ...overrides
  };
}

export function defaultCategories() {
  return new Map([
    [CATEGORY_ID, { _id: CATEGORY_ID, isActive: true, updatedAt: new Date('2026-01-01') }],
    [OTHER_CATEGORY_ID, { _id: OTHER_CATEGORY_ID, isActive: true }]
  ]);
}

export function defaultSuppliers() {
  return new Map([
    [SUPPLIER_ID, { _id: SUPPLIER_ID, isActive: true }],
    [OTHER_SUPPLIER_ID, { _id: OTHER_SUPPLIER_ID, isActive: true }]
  ]);
}

export function makeProductService({
  product = validProduct(),
  categories = defaultCategories(),
  suppliers = defaultSuppliers(),
  hasPendingOrders,
  onCommit,
  onSave
} = {}) {
  let currentProduct = product;
  const { connection, state } = createConnection({ onCommit });
  const ProductModel = buildProductModel({
    getProduct: () => currentProduct,
    onSave
  });
  const CategoryModel = buildCategoryModel({ categories });
  const SupplierModel = buildSupplierModel({ suppliers });

  const service = createProductService({
    ProductModel,
    CategoryModel,
    SupplierModel,
    connection,
    hasPendingOrders
  });

  return {
    service,
    state,
    ProductModel,
    CategoryModel,
    SupplierModel,
    setProduct(next) {
      currentProduct = next;
    }
  };
}

export function guardWrites(CategoryModel) {
  return CategoryModel.calls.updates.filter(
    (call) => call.update?.$inc && typeof call.update.$inc.guardRevision === 'number'
  );
}

export function transientWriteConflict() {
  return Object.assign(new Error('WriteConflict'), {
    code: 112,
    codeName: 'WriteConflict',
    errorLabels: ['TransientTransactionError']
  });
}
