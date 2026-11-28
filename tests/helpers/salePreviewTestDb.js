import { BusinessSettingsModel } from '../../src/models/businessSettings.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { catalogDbAvailable, connectCatalogDb, resetCatalogData } from './catalogTestDb.js';

/** Base propia de la suite HTTP de preview; nunca la base de desarrollo. */
export function salePreviewDbAvailable(dbName) {
  return catalogDbAvailable(dbName);
}

export async function connectSalePreviewDb(dbName) {
  const connected = await connectCatalogDb(dbName);
  if (connected) {
    await Promise.all([
      ProductModel.init(),
      SaleModel.init(),
      CounterModel.init(),
      IdempotencyRecordModel.init(),
      StockMovementModel.init(),
      BusinessSettingsModel.init()
    ]);
  }
  return connected;
}

export async function resetSalePreviewData() {
  await Promise.all([
    ProductModel.deleteMany({}),
    SaleModel.deleteMany({}),
    CounterModel.deleteMany({}),
    IdempotencyRecordModel.deleteMany({}),
    StockMovementModel.deleteMany({}),
    BusinessSettingsModel.deleteMany({})
  ]);
  await resetCatalogData();
}
