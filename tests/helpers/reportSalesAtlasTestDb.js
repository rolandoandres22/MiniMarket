import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { disconnectTestDb, testMongoUri } from './buildAuthApp.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { ProductModel } from '../../src/models/product.model.js';

export const REPORTS_SALES_ATLAS_DB = 'minimarket_test_09_reports_sales_atlas';

export function reportsSalesAtlasEnabled() {
  return process.env.REPORTS_SALES_ATLAS_TESTS === '1' && Boolean(testMongoUri(REPORTS_SALES_ATLAS_DB));
}

function derivedUri() {
  const uri = testMongoUri(REPORTS_SALES_ATLAS_DB);
  assert.ok(uri, 'REPORTS_SALES_ATLAS_TESTS=1 requiere MONGODB_URI');
  assert.equal(new URL(uri).pathname, `/${REPORTS_SALES_ATLAS_DB}`);
  return uri;
}

function assertIsolatedConnection() {
  assert.equal(mongoose.connection.name, REPORTS_SALES_ATLAS_DB, 'conexión inesperada');
  assert.notEqual(REPORTS_SALES_ATLAS_DB, 'minimarket');
  assert.notEqual(REPORTS_SALES_ATLAS_DB, 'minimarket_test_06_sales_atlas');
}

export async function connectReportsSalesAtlasDb() {
  await mongoose.connect(derivedUri(), { serverSelectionTimeoutMS: 15000 });
  assertIsolatedConnection();
  await Promise.all([
    SaleModel.init(),
    StockMovementModel.init(),
    IdempotencyRecordModel.init(),
    ProductModel.init()
  ]);
}

export async function resetReportsSalesData() {
  assertIsolatedConnection();
  await Promise.all([
    SaleModel.deleteMany({}),
    StockMovementModel.deleteMany({}),
    IdempotencyRecordModel.deleteMany({}),
    ProductModel.deleteMany({})
  ]);
}

export async function collectionNames() {
  assertIsolatedConnection();
  const collections = await mongoose.connection.db.listCollections().toArray();
  return collections.map((item) => item.name).sort();
}

export { disconnectTestDb, assertIsolatedConnection };
