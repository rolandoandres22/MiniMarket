import test from 'node:test';
import assert from 'node:assert/strict';

import { CategoryModel } from '../../src/models/category.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { createCategoryService } from '../../src/services/category.service.js';
import {
  PRODUCT_QUERY_UNAVAILABLE,
  createActiveProductQuery,
  resolveActiveProductQuery
} from '../../src/services/activeProductQuery.js';
import {
  CATEGORY_ID,
  buildCategoryModel,
  createConnection,
  thenable,
  transientWriteConflict
} from '../helpers/productServiceDoubles.js';

test('setStatus comparte sesión con el adaptador y con la escritura de Category', async () => {
  const calls = [];
  const categories = new Map([[CATEGORY_ID, { _id: CATEGORY_ID, isActive: true }]]);
  const CategoryModelDouble = buildCategoryModel({ categories });
  CategoryModelDouble.findById = (id) => {
    calls.push('read');
    return thenable(categories.get(id));
  };
  CategoryModelDouble.findByIdAndUpdate = (id, changes, options) => {
    calls.push('write');
    return thenable({ ...categories.get(id), ...changes });
  };
  CategoryModelDouble.updateOne = () => thenable({ modifiedCount: 1 });

  const { connection, state } = createConnection();
  const observed = [];
  const service = createCategoryService({
    CategoryModel: CategoryModelDouble,
    connection,
    hasActiveProducts: async (id, context) => {
      observed.push({ id, context });
      return false;
    }
  });

  await service.setStatus(CATEGORY_ID, false);

  assert.equal(state.commits, 1);
  assert.equal(observed.length, 1);
  assert.equal(observed[0].id, CATEGORY_ID);
  assert.ok(observed[0].context.session);
  assert.deepEqual(calls, ['read', 'write']);
});

test('setStatus reevalúa la consulta en cada reintento sobre el estado recién leído', async () => {
  const categories = new Map([[CATEGORY_ID, { _id: CATEGORY_ID, isActive: true }]]);
  const CategoryModelDouble = buildCategoryModel({ categories });
  let reads = 0;
  CategoryModelDouble.findById = () => {
    reads += 1;
    return thenable(categories.get(CATEGORY_ID));
  };
  CategoryModelDouble.findByIdAndUpdate = (id, changes) =>
    thenable({ ...categories.get(id), ...changes });

  const { connection } = createConnection({
    onCommit: (commit) => {
      if (commit === 1) {
        categories.set(CATEGORY_ID, { _id: CATEGORY_ID, isActive: true, revision: 2 });
        throw transientWriteConflict();
      }
    }
  });

  let queries = 0;
  const service = createCategoryService({
    CategoryModel: CategoryModelDouble,
    connection,
    hasActiveProducts: async () => {
      queries += 1;
      return queries === 1 ? false : true;
    }
  });

  await assert.rejects(
    () => service.setStatus(CATEGORY_ID, false),
    (error) => error.status === 409 && error.code === 'CONFLICT'
  );
  assert.equal(reads, 2, 'la categoría se vuelve a leer en cada reintento');
  assert.equal(queries, 2);
});

test('setStatus mantiene fail-closed con unavailable y con excepción del adaptador', async () => {
  for (const hasActiveProducts of [
    async () => PRODUCT_QUERY_UNAVAILABLE,
    async () => {
      throw new Error('adapter caído');
    }
  ]) {
    const categories = new Map([[CATEGORY_ID, { _id: CATEGORY_ID, isActive: true }]]);
    const CategoryModelDouble = buildCategoryModel({ categories });
    let writes = 0;
    CategoryModelDouble.updateOne = () => {
      writes += 1;
      return thenable({ modifiedCount: 1 });
    };
    const { connection } = createConnection();
    const service = createCategoryService({ CategoryModel: CategoryModelDouble, connection, hasActiveProducts });

    await assert.rejects(
      () => service.setStatus(CATEGORY_ID, false),
      (error) => error.status === 409 && error.code === 'CONFLICT'
    );
    assert.equal(writes, 0);
  }
});

test('adaptador real usa la sesión y no deriva false de una excepción', async () => {
  const sessions = [];
  const ProductModelDouble = {
    countDocuments(filter) {
      assert.deepEqual(filter, { categoryId: CATEGORY_ID, isActive: true });
      return {
        session(session) {
          sessions.push(session);
          return this;
        },
        then(resolve) {
          return Promise.resolve(2).then(resolve);
        }
      };
    }
  };

  const adapter = createActiveProductQuery(ProductModelDouble);
  assert.equal(await adapter(CATEGORY_ID, { session: 'session-1' }), true);
  assert.deepEqual(sessions, ['session-1']);

  const failing = {
    countDocuments() {
      throw new Error(' Mongo caído');
    }
  };
  await assert.rejects(() => createActiveProductQuery(failing)(CATEGORY_ID));
});

test('resolveActiveProductQuery prioriza adaptador explícito y degrada a unavailable', async () => {
  const explicit = async () => true;
  assert.equal(resolveActiveProductQuery(explicit, { countDocuments() {} }), explicit);
  assert.equal(await resolveActiveProductQuery(undefined)(CATEGORY_ID), PRODUCT_QUERY_UNAVAILABLE);
  assert.equal(typeof resolveActiveProductQuery(undefined, { countDocuments() {} }), 'function');
});

test('guardRevision y pendingOrderGuardRevision no aparecen en JSON', () => {
  const category = new CategoryModel({ name: 'Bebidas', nameNormalized: 'BEBIDAS' });
  const product = new ProductModel({
    name: 'Pan',
    barcode: 'PAN1',
    barcodeNormalized: 'PAN1',
    categoryId: CATEGORY_ID,
    pricingMode: 'MANUAL',
    salePriceCents: 1000
  });

  assert.equal('guardRevision' in category.toJSON(), false);
  assert.equal('pendingOrderGuardRevision' in product.toJSON(), false);
});
