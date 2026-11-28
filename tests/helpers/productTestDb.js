import { ProductModel } from '../../src/models/product.model.js';
import { catalogDbAvailable, connectCatalogDb, resetCatalogData } from './catalogTestDb.js';

/** Misma política que 03: base distinta por suite, nunca la de desarrollo. */
export function productDbAvailable(dbName) {
  return catalogDbAvailable(dbName);
}

export async function connectProductDb(dbName) {
  const connected = await connectCatalogDb(dbName);
  if (connected) {
    await ProductModel.init();
  }
  return connected;
}

export async function resetProductData() {
  await ProductModel.deleteMany({});
  await resetCatalogData();
}
