import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createServices } from '../../src/services/index.js';
import { CATEGORY_ID, createConnection, thenable } from '../helpers/productServiceDoubles.js';

test('createServices registra productService y respeta adaptadores explícitos', async () => {
  const activeCalls = [];
  let modelQueryCalls = 0;
  const explicitActive = async (categoryId, options) => {
    activeCalls.push({ categoryId, options });
    return false;
  };
  const explicitPending = async () => false;
  const { connection } = createConnection();
  const ProductModelDouble = {
    countDocuments() {
      modelQueryCalls += 1;
      return thenable(0);
    }
  };

  const services = createServices({
    connection,
    jwtSecret: 'secreto-de-prueba',
    hasActiveProducts: explicitActive,
    hasPendingOrders: explicitPending,
    models: {
      ProductModel: ProductModelDouble,
      CategoryModel: {
        updateOne() {},
        findById() {
          return thenable({ _id: CATEGORY_ID, isActive: true });
        },
        findByIdAndUpdate(id, update) {
          return thenable({ id, ...update });
        }
      },
      SupplierModel: { findById() {} },
      UserModel: {},
      SessionModel: {},
      AdminIntegrityModel: {},
      StockMovementModel: { create: async()=>[], find: ()=>({sort(){return this;},skip(){return this;},limit(){return this;},then(r){r([])}}), countDocuments: async()=>0 },
      IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne: ()=>({session(){return this;},then(r){r(null)}}) }
    }
  });

  assert.equal(services.models.ProductModel, ProductModelDouble);
  assert.equal(typeof services.productService.create, 'function');
  assert.equal(typeof services.productService.update, 'function');
  assert.equal(typeof services.productService.setStatus, 'function');
  assert.equal(typeof services.productService.getById, 'function');
  assert.equal(typeof services.productService.getByBarcode, 'function');
  assert.equal(typeof services.productService.list, 'function');
  assert.equal(typeof services.productService.search, 'function');
  assert.equal(typeof services.inventoryService.registerEntry, 'function');
  assert.equal(typeof services.inventoryService.registerAdjustment, 'function');
  assert.equal(typeof services.inventoryService.getStock, 'function');
  assert.equal(typeof services.inventoryService.listMovements, 'function');
  assert.equal(services.hasActiveProducts, explicitActive);
  assert.equal(services.hasPendingOrders, explicitPending);

  const deactivated = await services.categoryService.setStatus(CATEGORY_ID, false);
  assert.equal(deactivated.isActive, false);
  assert.equal(activeCalls.length, 1);
  assert.equal(activeCalls[0].categoryId, CATEGORY_ID);
  assert.equal(typeof activeCalls[0].options?.session?.commitTransaction, 'function');
  assert.equal(modelQueryCalls, 0);
});

test('createServices construye adaptador real desde ProductModel cuando no hay adaptador explícito', async () => {
  const calls = [];
  const { connection } = createConnection();
  const ProductModelDouble = {
    countDocuments(filter) {
      calls.push(filter);
      return thenable(1);
    }
  };

  const services = createServices({
    connection,
    jwtSecret: 'secreto-de-prueba',
    models: {
      ProductModel: ProductModelDouble,
      CategoryModel: { updateOne() {} },
      SupplierModel: { findById() {} },
      UserModel: {},
      SessionModel: {},
      AdminIntegrityModel: {},
      StockMovementModel: { create: async()=>[], find: ()=>({sort(){return this;},skip(){return this;},limit(){return this;},then(r){r([])}}), countDocuments: async()=>0 },
      IdempotencyRecordModel: { create: async()=>[], updateOne: async()=>({matchedCount:1}), findOne: ()=>({session(){return this;},then(r){r(null)}}) }
    }
  });

  assert.equal(await services.hasActiveProducts('category-1'), true);
  assert.deepEqual(calls, [{ categoryId: 'category-1', isActive: true }]);
});

test('D7 #121 / D8 #172: inspección programática del grafo y de las dependencias inyectadas', () => {
  const productSource = readFileSync(
    new URL('../../src/services/productService.js', import.meta.url),
    'utf8'
  );
  const categorySource = readFileSync(
    new URL('../../src/services/category.service.js', import.meta.url),
    'utf8'
  );
  const activeProductSource = readFileSync(
    new URL('../../src/services/activeProductQuery.js', import.meta.url),
    'utf8'
  );
  const pendingOrderSource = readFileSync(
    new URL('../../src/services/pendingOrderPort.js', import.meta.url),
    'utf8'
  );
  const containerSource = readFileSync(
    new URL('../../src/services/index.js', import.meta.url),
    'utf8'
  );
  const crossImport = /(?:from\s*['"][^'"]*(?:category\.service|productService)[^'"]*['"]|import\s*\(\s*['"][^'"]*(?:category\.service|productService)[^'"]*['"]\s*\))/;

  assert.equal(productSource.includes('orderService'), false);
  assert.doesNotMatch(productSource, crossImport);
  assert.doesNotMatch(categorySource, crossImport);
  assert.doesNotMatch(activeProductSource, /productService/);
  assert.doesNotMatch(pendingOrderSource, /category\.service/);
  assert.doesNotMatch(productSource, /import\s*\(/);
  assert.doesNotMatch(categorySource, /import\s*\(/);
  assert.match(productSource, /from '\.\/pendingOrderPort\.js'/);
  assert.match(categorySource, /from '\.\/activeProductQuery\.js'/);
  assert.match(
    categorySource,
    /createCategoryService\(\{\s*CategoryModel,\s*hasActiveProducts,\s*connection\s*\}/
  );
  assert.match(
    productSource,
    /createProductService\(\{\s*ProductModel,\s*CategoryModel,\s*SupplierModel,\s*connection,\s*hasPendingOrders\s*\}/
  );
  assert.match(containerSource, /const activeProductQuery = resolveActiveProductQuery\(/);
  assert.match(containerSource, /const pendingOrderQuery = resolvePendingOrderQuery\(/);
  assert.match(
    containerSource,
    /createCategoryService\(\{[\s\S]*?CategoryModel:\s*resolvedModels\.CategoryModel[\s\S]*?hasActiveProducts:\s*activeProductQuery[\s\S]*?connection\s*\}\)/
  );
  assert.match(
    containerSource,
    /createProductService\(\{[\s\S]*?ProductModel:\s*resolvedModels\.ProductModel[\s\S]*?CategoryModel:\s*resolvedModels\.CategoryModel[\s\S]*?SupplierModel:\s*resolvedModels\.SupplierModel[\s\S]*?connection[\s\S]*?hasPendingOrders:\s*pendingOrderQuery\s*\}\)/
  );
});
