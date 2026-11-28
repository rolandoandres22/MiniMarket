import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { disconnectTestDb, testMongoUri } from './buildAuthApp.js';
import { UserModel } from '../../src/models/user.model.js';
import { SessionModel } from '../../src/models/session.model.js';
import { AdminIntegrityModel } from '../../src/models/adminIntegrity.model.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';

/** Las suites 04 usan siempre una base derivada y distinta de la configurada. */
export function transactionDbAvailable(dbName) {
  return Boolean(testMongoUri(dbName));
}

export async function assertSafeTransactionDb(dbName) {
  assert.equal(mongoose.connection.name, dbName, 'la suite debe usar su propia base derivada');
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName, 'las transacciones requieren replica set');
  assert.equal(hello.isWritablePrimary, true, 'la suite debe escribir en el primario');
}

export async function connectTransactionDb(dbName) {
  const uri = testMongoUri(dbName);
  if (!uri) {
    return false;
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  await Promise.all([
    UserModel.init(),
    SessionModel.init(),
    AdminIntegrityModel.init(),
    CategoryModel.init(),
    SupplierModel.init(),
    ProductModel.init()
  ]);
  await assertSafeTransactionDb(dbName);
  return true;
}

export async function resetTransactionData() {
  await Promise.all([
    ProductModel.deleteMany({}),
    CategoryModel.deleteMany({}),
    SupplierModel.deleteMany({}),
    UserModel.deleteMany({}),
    SessionModel.deleteMany({}),
    AdminIntegrityModel.deleteMany({})
  ]);
}

export { disconnectTestDb };
