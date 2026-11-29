import mongoose from 'mongoose';

import { ProductModel } from '../../src/models/product.model.js';
import { catalogDbAvailable, connectCatalogDb, resetCatalogData } from './catalogTestDb.js';

const LEGACY_GLOBAL_INDEX = 'barcodeNormalized_1';

/** Misma política que 03: base distinta por suite, nunca la de desarrollo. */
export function productDbAvailable(dbName) {
  return catalogDbAvailable(dbName);
}

/**
 * ADR-037: una base de prueba aislada puede conservar el índice global de
 * ADR-030 creado por ejecuciones anteriores. Se elimina solo aquí, nunca en
 * bases reales, y solo si la definición es exactamente la global esperada.
 * Así las pruebas de "varios productos sin código" no dependen de haber
 * ejecutado antes la migración manual de producción.
 */
export async function dropLegacyBarcodeIndex() {
  const collection = mongoose.connection.db.collection(ProductModel.collection.name);
  const indexes = await collection.indexes();
  const legacy = indexes.find((index) => (
    index.name === LEGACY_GLOBAL_INDEX &&
    index.unique === true &&
    index.key?.barcodeNormalized === 1 &&
    index.partialFilterExpression === undefined
  ));

  if (legacy) {
    await collection.dropIndex(LEGACY_GLOBAL_INDEX);
  }
  return Boolean(legacy);
}

export async function connectProductDb(dbName) {
  const connected = await connectCatalogDb(dbName);
  if (connected) {
    await ProductModel.init();
    await dropLegacyBarcodeIndex();
  }
  return connected;
}

export async function resetProductData() {
  await ProductModel.deleteMany({});
  await resetCatalogData();
}
