import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { disconnectTestDb, testMongoUri } from './buildAuthApp.js';
import { ProductModel } from '../../src/models/product.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { CounterModel } from '../../src/models/counter.model.js';

export const REPORTS_LOW_STOCK_ATLAS_DB = 'minimarket_test_09_lowstock_atlas';

export function reportsLowStockAtlasEnabled() {
  return process.env.REPORTS_LOW_STOCK_ATLAS_TESTS === '1' &&
    Boolean(testMongoUri(REPORTS_LOW_STOCK_ATLAS_DB));
}

function derivedUri() {
  const uri = testMongoUri(REPORTS_LOW_STOCK_ATLAS_DB);
  assert.ok(uri, 'REPORTS_LOW_STOCK_ATLAS_TESTS=1 requiere MONGODB_URI');
  assert.equal(new URL(uri).pathname, `/${REPORTS_LOW_STOCK_ATLAS_DB}`);
  return uri;
}

export function assertIsolatedLowStockConnection() {
  assert.equal(mongoose.connection.name, REPORTS_LOW_STOCK_ATLAS_DB, 'conexión inesperada');
  assert.notEqual(REPORTS_LOW_STOCK_ATLAS_DB, 'minimarket');
  assert.notEqual(REPORTS_LOW_STOCK_ATLAS_DB, 'minimarket_test_06_sales_atlas');
  assert.notEqual(REPORTS_LOW_STOCK_ATLAS_DB, 'minimarket_test_09_reports_sales_atlas');
  assert.notEqual(REPORTS_LOW_STOCK_ATLAS_DB, 'minimarket_test_09_topproducts_atlas');
}

export async function connectReportsLowStockAtlasDb() {
  await mongoose.connect(derivedUri(), { serverSelectionTimeoutMS: 15000 });
  assertIsolatedLowStockConnection();
  await Promise.all([
    ProductModel.init(),
    PurchaseOrderModel.init(),
    SaleModel.init(),
    StockMovementModel.init(),
    IdempotencyRecordModel.init(),
    CounterModel.init()
  ]);
}

export async function resetReportsLowStockData() {
  assertIsolatedLowStockConnection();
  await Promise.all([
    ProductModel.deleteMany({}),
    PurchaseOrderModel.deleteMany({}),
    SaleModel.deleteMany({}),
    StockMovementModel.deleteMany({}),
    IdempotencyRecordModel.deleteMany({}),
    CounterModel.deleteMany({})
  ]);
}

export async function collectionNames() {
  assertIsolatedLowStockConnection();
  const collections = await mongoose.connection.db.listCollections().toArray();
  return collections.map((item) => item.name).sort();
}

export { disconnectTestDb };
