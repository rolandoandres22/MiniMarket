import mongoose from 'mongoose';

import { resetAuthData, testMongoUri } from './buildAuthApp.js';
import { UserModel } from '../../src/models/user.model.js';
import { SessionModel } from '../../src/models/session.model.js';
import { AdminIntegrityModel } from '../../src/models/adminIntegrity.model.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';

/** Deriva una base distinta por suite; nunca se usa la base de desarrollo. */
export function catalogDbAvailable(dbName) {
  return Boolean(testMongoUri(dbName));
}

export async function connectCatalogDb(dbName) {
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
    SupplierModel.init()
  ]);
  return true;
}

export async function resetCatalogData() {
  await Promise.all([CategoryModel.deleteMany({}), SupplierModel.deleteMany({})]);
  await resetAuthData();
}
