import { BusinessSettingsModel } from '../../src/models/businessSettings.model.js';
import { catalogDbAvailable, connectCatalogDb, resetCatalogData } from './catalogTestDb.js';

/** Base distinta por suite, derivada de MONGODB_URI; nunca la de desarrollo. */
export function businessSettingsDbAvailable(dbName) {
  return catalogDbAvailable(dbName);
}

export async function connectBusinessSettingsDb(dbName) {
  const connected = await connectCatalogDb(dbName);
  if (connected) {
    await BusinessSettingsModel.init();
  }
  return connected;
}

export async function resetBusinessSettingsData() {
  await BusinessSettingsModel.deleteMany({});
  await resetCatalogData();
}
