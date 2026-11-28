import { ProductModel } from '../../src/models/product.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import {
  catalogDbAvailable,
  connectCatalogDb,
  resetCatalogData
} from './catalogTestDb.js';

/** Base distinta por suite, nunca la de desarrollo ni producción. */
export function purchaseOrderDbAvailable(dbName) {
  return catalogDbAvailable(dbName);
}

export async function connectPurchaseOrderDb(dbName) {
  const connected = await connectCatalogDb(dbName);
  if (!connected) {
    return false;
  }

  await Promise.all([
    ProductModel.init(),
    CounterModel.init(),
    PurchaseOrderModel.init(),
    StockMovementModel.init(),
    IdempotencyRecordModel.init(),
    SaleModel.init()
  ]);
  return connected;
}

export async function resetPurchaseOrderData() {
  await Promise.all([
    PurchaseOrderModel.deleteMany({}),
    CounterModel.deleteMany({}),
    StockMovementModel.deleteMany({}),
    IdempotencyRecordModel.deleteMany({}),
    SaleModel.deleteMany({}),
    ProductModel.deleteMany({})
  ]);
  await resetCatalogData();
}
