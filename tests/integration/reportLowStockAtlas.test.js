import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import {
  REPORTS_LOW_STOCK_ATLAS_DB,
  assertIsolatedLowStockConnection,
  collectionNames,
  connectReportsLowStockAtlasDb,
  disconnectTestDb,
  reportsLowStockAtlasEnabled,
  resetReportsLowStockData
} from '../helpers/reportLowStockAtlasTestDb.js';
import { validateLowStockReportQuery } from '../../src/validators/report.validator.js';
import { createReportLowStockService } from '../../src/services/reportLowStockService.js';
import { ProductModel } from '../../src/models/product.model.js';
import { PurchaseOrderModel } from '../../src/models/purchaseOrder.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { CounterModel } from '../../src/models/counter.model.js';

const IDS = {
  a: 'a'.repeat(24),
  b: 'b'.repeat(24),
  c: 'c'.repeat(24),
  d: 'd'.repeat(24),
  e: 'e'.repeat(24),
  f: 'f'.repeat(24),
  // Hexadecimal válido: no existe en el catálogo sembrado.
  missing: '1'.repeat(24)
};
const CATEGORY_ID = new mongoose.Types.ObjectId();
const SUPPLIER_ID = new mongoose.Types.ObjectId();
const CREATED_BY = new mongoose.Types.ObjectId();
const MAX = Number.MAX_SAFE_INTEGER;

function makeProduct(id, name, barcode, stock, minStock, isActive = true) {
  return new ProductModel({
    _id: id,
    name,
    barcode,
    categoryId: CATEGORY_ID,
    suppliers: [SUPPLIER_ID],
    primarySupplier: SUPPLIER_ID,
    pricingMode: 'MANUAL',
    salePriceCents: 1000,
    stock,
    minStock,
    isActive,
    version: 1
  });
}

function line(productId, ordered, received) {
  return { productId, ordered, received };
}

function makeOrder(orderNumber, status, items) {
  const extra = status === 'received'
    ? { closureReason: 'Cierre administrativo', closureOutcome: 'complete' }
    : {};
  return new PurchaseOrderModel({
    orderNumber,
    supplierId: SUPPLIER_ID,
    status,
    items,
    createdBy: CREATED_BY,
    originRef: `i3-atlas-seed-${orderNumber}`,
    ...extra
  });
}

async function seed() {
  await ProductModel.create([
    makeProduct(IDS.a, 'Cafe A', 'P-A', 3, 10),
    makeProduct(IDS.b, 'Cafe B', 'P-B', -5, 10),
    makeProduct(IDS.c, 'Cafe C', 'P-C', 12, 10),
    makeProduct(IDS.d, 'Cafe D', 'P-D', 20, 0),
    makeProduct(IDS.e, 'Cafe E', 'P-E', 0, 50, false),
    makeProduct(IDS.f, 'Cafe F', 'P-F', 85, 90)
  ]);

  await PurchaseOrderModel.create([
    makeOrder(1001, 'pending', [
      line(IDS.a, 10, 4),
      line(IDS.b, 8, 3)
    ]),
    makeOrder(1002, 'pending', [
      line(IDS.a, 5, 1),
      line(IDS.c, 5, 9)
    ]),
    makeOrder(1003, 'pending', [
      line(IDS.e, 9, 0),
      line(IDS.missing, 7, 2)
    ]),
    makeOrder(1004, 'draft', [line(IDS.f, 20, 0)]),
    makeOrder(1005, 'received', [line(IDS.f, 30, 0)]),
    makeOrder(1006, 'cancelled', [line(IDS.f, 40, 0)]),
    makeOrder(1007, 'pending', [line(IDS.d, 3, 3)])
  ]);
}

const service = () => createReportLowStockService({
  ProductModel,
  PurchaseOrderModel
});
const enabled = reportsLowStockAtlasEnabled();

describe(
  'I3: stock bajo contra MongoDB real (base aislada)',
  { skip: enabled ? false : 'Requiere REPORTS_LOW_STOCK_ATLAS_TESTS=1 y MONGODB_URI' },
  () => {
    before(async () => {
      await connectReportsLowStockAtlasDb();
      assert.equal(mongoose.connection.name, REPORTS_LOW_STOCK_ATLAS_DB);
    });

    after(async () => {
      await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetReportsLowStockData();
      await seed();
    });

    test('I3-ATLAS-01: incluye solo activos con stock <= mínimo, calcula shortage y separa pendientes', async () => {
      const report = await service().getLowStockReport(validateLowStockReportQuery());

      assert.deepEqual(report.items.map((row) => row.productId), [
        IDS.b, IDS.a, IDS.f
      ]);
      assert.deepEqual(report.items[0], {
        productId: IDS.b, name: 'Cafe B', barcode: 'P-B',
        stock: -5, minStock: 10, shortage: 15, pendingInOrder: 5
      });
      assert.deepEqual(report.items[1], {
        productId: IDS.a, name: 'Cafe A', barcode: 'P-A',
        stock: 3, minStock: 10, shortage: 7, pendingInOrder: 10
      });
      assert.deepEqual(report.items[2], {
        productId: IDS.f, name: 'Cafe F', barcode: 'P-F',
        stock: 85, minStock: 90, shortage: 5, pendingInOrder: 0
      });
      const ids = new Set(report.items.map((row) => row.productId));
      assert.equal(ids.has(IDS.c), false, 'Stock superior al mínimo queda excluido');
      assert.equal(ids.has(IDS.d), false, 'Stock superior al mínimo queda excluido');
      assert.equal(report.page, 1);
      assert.equal(report.limit, 20);
      assert.equal(report.total, 3);
      assert.equal(report.totalPages, 1);
    });

    test('I3-ATLAS-02: suma pedidos pendientes y excluye productos con stock superior', async () => {
      const report = await service().getLowStockReport(validateLowStockReportQuery());
      const byId = new Map(report.items.map((row) => [row.productId, row]));

      assert.equal(byId.get(IDS.a).pendingInOrder, (10 - 4) + (5 - 1));
      assert.equal(byId.get(IDS.b).pendingInOrder, 8 - 3);
      assert.equal(byId.get(IDS.f).pendingInOrder, 0, 'Pedidos terminales no aportan pendiente');
      assert.equal(byId.has(IDS.c), false, 'Excedente recibido no crea fila con stock superior');
      assert.equal(byId.has(IDS.d), false, 'Pedido pending totalmente recibido no crea fila');
      assert.equal(new Set(report.items.map((row) => row.productId)).size, report.items.length);
    });

    test('I3-ATLAS-03: excluye inactivos, superiores al mínimo, inexistentes y estados terminales', async () => {
      const report = await service().getLowStockReport(validateLowStockReportQuery());
      const ids = new Set(report.items.map((row) => row.productId));

      assert.equal(ids.has(IDS.e), false, 'El producto inactivo no se lista');
      assert.equal(ids.has(IDS.c), false, 'Stock 12/10 no se lista');
      assert.equal(ids.has(IDS.d), false, 'Stock 20/0 no se lista');
      assert.equal(ids.has(IDS.missing), false, 'Un pedido no crea productos');
      assert.equal(report.items.find((row) => row.productId === IDS.f).pendingInOrder, 0);
      assert.equal(report.total, 3);
    });

    test('I3-ATLAS-04: stock negativo no se acota ni se descuenta el pendiente', async () => {
      const before = await ProductModel.findOne({ _id: IDS.b }).lean();
      const report = await service().getLowStockReport(validateLowStockReportQuery());
      const row = report.items.find((item) => item.productId === IDS.b);
      const after = await ProductModel.findOne({ _id: IDS.b }).lean();

      assert.equal(row.stock, -5);
      assert.equal(row.minStock, 10);
      assert.equal(row.shortage, 15);
      assert.equal(row.pendingInOrder, 5);
      assert.equal(JSON.stringify(before), JSON.stringify(after));
    });

    test('I3-ATLAS-05: orden determinista, paginación y página fuera de rango', async () => {
      const first = await service().getLowStockReport(validateLowStockReportQuery({ page: '1', limit: '2' }));
      const second = await service().getLowStockReport(validateLowStockReportQuery({ page: '2', limit: '2' }));
      const beyond = await service().getLowStockReport(validateLowStockReportQuery({ page: '9', limit: '2' }));

      assert.deepEqual(first.items.map((row) => row.productId), [IDS.b, IDS.a]);
      assert.deepEqual(second.items.map((row) => row.productId), [IDS.f]);
      assert.deepEqual(beyond.items, []);
      for (const report of [first, second, beyond]) {
        assert.equal(report.total, 3);
        assert.equal(report.totalPages, 2);
      }
    });

    test('I3-ATLAS-06: no escribe, no crea colecciones ni altera contadores', async () => {
      const before = {
        products: JSON.stringify(await ProductModel.find({}).sort({ _id: 1 }).lean()),
        orders: JSON.stringify(await PurchaseOrderModel.find({}).sort({ _id: 1 }).lean()),
        sales: await SaleModel.countDocuments({}),
        movements: await StockMovementModel.countDocuments({}),
        idempotency: await IdempotencyRecordModel.countDocuments({}),
        counters: JSON.stringify(await CounterModel.find({}).sort({ key: 1 }).lean()),
        collections: await collectionNames()
      };

      await service().getLowStockReport(validateLowStockReportQuery({ page: '2', limit: '2' }));

      assertIsolatedLowStockConnection();
      assert.equal(JSON.stringify(await ProductModel.find({}).sort({ _id: 1 }).lean()), before.products);
      assert.equal(JSON.stringify(await PurchaseOrderModel.find({}).sort({ _id: 1 }).lean()), before.orders);
      assert.equal(await SaleModel.countDocuments({}), before.sales);
      assert.equal(await StockMovementModel.countDocuments({}), before.movements);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), before.idempotency);
      assert.equal(JSON.stringify(await CounterModel.find({}).sort({ key: 1 }).lean()), before.counters);
      assert.deepEqual(await collectionNames(), before.collections);
    });

    test('I3-ATLAS-07: agregado no seguro respondido por doble con 500 controlado', async () => {
      const invalid = createReportLowStockService({
        ProductModel,
        PurchaseOrderModel,
        collectPendingByProduct: () => [{ productId: IDS.a, quantity: MAX + 1 }]
      });
      await assert.rejects(
        () => invalid.getLowStockReport(validateLowStockReportQuery()),
        (error) => {
          assert.equal(error.status, 500);
          assert.equal(error.code, 'INTERNAL_ERROR');
          assert.ok(!error.message.includes('MONGODB_URI'));
          return true;
        }
      );
      assertIsolatedLowStockConnection();
    });

    test('I3-ATLAS-08: enteros seguros sobre el conjunto filtrado', async () => {
      const report = await service().getLowStockReport(validateLowStockReportQuery({ limit: '3' }));
      for (const value of [report.page, report.limit, report.total, report.totalPages]) {
        assert.ok(Number.isSafeInteger(value));
      }
      for (const row of report.items) {
        for (const field of ['stock', 'minStock', 'shortage', 'pendingInOrder']) {
          assert.ok(Number.isSafeInteger(row[field]), `${field} no seguro`);
          assert.ok(row[field] >= 0 || field === 'stock');
        }
        assert.ok(row.stock <= row.minStock, 'Toda fila publicada cumple stock <= minStock');
      }
      assert.equal(report.total, 3);
      assert.equal(report.items.length, 3);
      assert.equal(report.totalPages, 1);
    });
  }
);
