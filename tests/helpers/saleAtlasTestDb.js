import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { disconnectTestDb, testMongoUri } from './buildAuthApp.js';
import { UserModel } from '../../src/models/user.model.js';
import { SessionModel } from '../../src/models/session.model.js';
import { AdminIntegrityModel } from '../../src/models/adminIntegrity.model.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { BusinessSettingsModel } from '../../src/models/businessSettings.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';

export const SALES_ATLAS_DB = 'minimarket_test_06_sales_atlas';

export function salesAtlasEnabled() {
  return process.env.SALES_ATLAS_TESTS === '1' && Boolean(testMongoUri(SALES_ATLAS_DB));
}

/** Verifica que la URI derivada no pueda apuntar a desarrollo ni producción. */
export function assertIsolatedName() {
  const uri = testMongoUri(SALES_ATLAS_DB);
  assert.ok(uri, 'debe existir MONGODB_URI de prueba');
  const url = new URL(uri);
  assert.equal(url.pathname, `/${SALES_ATLAS_DB}`, 'la suite solo usa su base derivada');
  assert.equal(mongoose.connection.name, SALES_ATLAS_DB, 'conexión inesperada');
  assert.notEqual(SALES_ATLAS_DB, 'minimarket');
}

export async function connectSaleAtlasDb() {
  const uri = testMongoUri(SALES_ATLAS_DB);
  if (!uri) return false;
  assert.equal(new URL(uri).pathname, `/${SALES_ATLAS_DB}`);

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  assertIsolatedName();
  await Promise.all([
    UserModel.init(),
    SessionModel.init(),
    AdminIntegrityModel.init(),
    CategoryModel.init(),
    SupplierModel.init(),
    ProductModel.init(),
    BusinessSettingsModel.init(),
    CounterModel.init(),
    SaleModel.init(),
    StockMovementModel.init(),
    IdempotencyRecordModel.init()
  ]);

  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName, 'las transacciones requieren replica set');
  assert.equal(hello.isWritablePrimary, true, 'la suite debe conectarse al primario');
  return true;
}

export async function resetSaleAtlasData() {
  assertIsolatedName();
  await Promise.all([
    SaleModel.deleteMany({}),
    StockMovementModel.deleteMany({}),
    IdempotencyRecordModel.deleteMany({}),
    CounterModel.deleteMany({}),
    BusinessSettingsModel.deleteMany({}),
    ProductModel.deleteMany({}),
    CategoryModel.deleteMany({}),
    SupplierModel.deleteMany({})
  ]);
}

export { disconnectTestDb };
