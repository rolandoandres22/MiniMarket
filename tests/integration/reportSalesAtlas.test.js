import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import {
  REPORTS_SALES_ATLAS_DB,
  assertIsolatedConnection,
  collectionNames,
  connectReportsSalesAtlasDb,
  disconnectTestDb,
  reportsSalesAtlasEnabled,
  resetReportsSalesData
} from '../helpers/reportSalesAtlasTestDb.js';
import { validateSalesReportQuery } from '../../src/validators/report.validator.js';
import { createReportSalesService } from '../../src/services/reportSalesService.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';

const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-25T00:00:00Z';

function makeSale({ number, at, totalCents, status = 'confirmed', subtotalCents = totalCents, discountAmount = 0 }) {
  return new SaleModel({
    saleNumber: number,
    sellerId: new mongoose.Types.ObjectId(),
    status,
    createdAt: new Date(at),
    items: [
      {
        productId: new mongoose.Types.ObjectId(),
        name: 'Producto de prueba',
        barcode: `条码-${number}`,
        quantity: 1,
        unitPriceCents: subtotalCents,
        subtotalCents
      }
    ],
    discount: { type: 'fixed', value: discountAmount, amountCents: discountAmount },
    totalCents,
    paymentMethod: 'cash',
    businessSnapshot: { name: 'MiniMarket', address: 'Calle 1', phone: '123456' }
  });
}

async function seedSales() {
  await SaleModel.create([
    // Fuera del rango: inmediatamente antes de from.
    makeSale({ number: 'RS-000', at: '2026-11-22T23:59:59.999Z', totalCents: 9999 }),
    // Límite inferior inclusive, con descuento general ya neteado en totalCents.
    makeSale({
      number: 'RS-001',
      at: FROM,
      totalCents: 12000,
      subtotalCents: 12500,
      discountAmount: 500
    }),
    makeSale({ number: 'RS-002', at: '2026-11-23T23:59:59.999Z', totalCents: 10000 }),
    makeSale({ number: 'RS-003', at: '2026-11-24T00:00:00.000Z', totalCents: 15500 }),
    // Límite superior exclusivo.
    makeSale({ number: 'RS-004', at: TO, totalCents: 77777 }),
    // Canceladas: no pueden inflar el resumen ni las agrupaciones.
    makeSale({ number: 'RS-005', at: '2026-11-23T12:00:00.000Z', totalCents: 999999, status: 'cancelled' }),
    makeSale({ number: 'RS-006', at: '2026-11-24T12:00:00.000Z', totalCents: 888888, status: 'cancelled' })
  ]);
}

const enabled = reportsSalesAtlasEnabled();

describe(
  'I1: reporte de ventas contra MongoDB real (base aislada)',
  { skip: enabled ? false : 'Requiere REPORTS_SALES_ATLAS_TESTS=1 y MONGODB_URI' },
  () => {
    before(async () => {
      await connectReportsSalesAtlasDb();
      assert.equal(mongoose.connection.name, REPORTS_SALES_ATLAS_DB);
    });

    after(async () => {
      await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetReportsSalesData();
      await seedSales();
    });

    test('I1-ATLAS-01: totales globales, límites semicerrados y canceladas excluidas', async () => {
      const service = createReportSalesService({ SaleModel });
      const report = await service.getSalesReport(validateSalesReportQuery({ from: FROM, to: TO }));

      assert.equal(report.summary.salesCount, 3);
      assert.equal(report.summary.revenueCents, 37500);
      assert.equal(report.summary.from, '2026-11-23T00:00:00.000Z');
      assert.equal(report.summary.to, '2026-11-25T00:00:00.000Z');
      assert.deepEqual(report.items, [
        { date: '2026-11-23', salesCount: 2, revenueCents: 22000 },
        { date: '2026-11-24', salesCount: 1, revenueCents: 15500 }
      ]);
      assert.equal(report.total, 2);
      assert.equal(report.totalPages, 1);
      assert.equal(report.page, 1);
      assert.equal(report.limit, 20);
    });

    test('I1-ATLAS-02: la paginación no altera summary, total ni totalPages', async () => {
      const service = createReportSalesService({ SaleModel });
      const base = await service.getSalesReport(validateSalesReportQuery({ from: FROM, to: TO }));
      const pageTwo = await service.getSalesReport(
        validateSalesReportQuery({ from: FROM, to: TO, page: '2', limit: '1' })
      );

      assert.deepEqual(pageTwo.summary, base.summary);
      assert.equal(pageTwo.total, base.total);
      assert.equal(pageTwo.totalPages, 2);
      assert.deepEqual(pageTwo.items, [{ date: '2026-11-24', salesCount: 1, revenueCents: 15500 }]);
      assert.equal(pageTwo.items.length, 1);
    });

    test('I1-ATLAS-03: un rango sin ventas devuelve ceros sin días artificiales', async () => {
      const service = createReportSalesService({ SaleModel });
      const report = await service.getSalesReport(
        validateSalesReportQuery({ from: '2026-11-26T00:00:00Z', to: '2026-11-27T00:00:00Z' })
      );

      assert.equal(report.summary.salesCount, 0);
      assert.equal(report.summary.revenueCents, 0);
      assert.deepEqual(report.items, []);
      assert.equal(report.total, 0);
      assert.equal(report.totalPages, 0);
    });

    test('I1-ATLAS-04: el reporte no escribe ni crea colecciones intermedias', async () => {
      const service = createReportSalesService({ SaleModel });
      const before = {
        sales: await SaleModel.countDocuments({}),
        movements: await StockMovementModel.countDocuments({}),
        idempotency: await IdempotencyRecordModel.countDocuments({}),
        collections: await collectionNames()
      };

      await service.getSalesReport(validateSalesReportQuery({ from: FROM, to: TO }));

      assertIsolatedConnection();
      assert.equal(await SaleModel.countDocuments({}), before.sales);
      assert.equal(await StockMovementModel.countDocuments({}), before.movements);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), before.idempotency);
      assert.deepEqual(await collectionNames(), before.collections);
    });

    test('I1-ATLAS-05: el tope exacto de 366 días es válido e incluye ventas dentro del rango ampliado', async () => {
      const service = createReportSalesService({ SaleModel });
      const to = new Date(Date.parse('2026-11-23T00:00:00Z') + 366 * 24 * 60 * 60 * 1000).toISOString();
      const report = await service.getSalesReport(
        validateSalesReportQuery({ from: '2026-11-23T00:00:00Z', to })
      );

      // La venta de 2026-11-25 estaba fuera del rango de 2 días y ahora entra.
      assert.equal(report.summary.salesCount, 4);
      assert.equal(report.summary.revenueCents, 115277);
      assert.equal(report.summary.to, to);
      assert.equal(report.total, 3);
    });

    test('I1-ATLAS-06: offsets horarios se normalizan antes de agrupar en UTC', async () => {
      const service = createReportSalesService({ SaleModel });
      const report = await service.getSalesReport(
        validateSalesReportQuery({
          from: '2026-11-23T03:00:00-03:00',
          to: '2026-11-24T03:00:00-03:00'
        })
      );

      assert.equal(report.summary.from, '2026-11-23T06:00:00.000Z');
      assert.equal(report.summary.to, '2026-11-24T06:00:00.000Z');
      assert.equal(report.summary.salesCount, 2);
      assert.equal(report.summary.revenueCents, 25500);
      assert.deepEqual(report.items, [
        { date: '2026-11-23', salesCount: 1, revenueCents: 10000 },
        { date: '2026-11-24', salesCount: 1, revenueCents: 15500 }
      ]);
    });

    test('I1-ATLAS-07: página fuera de rango devuelve items vacío sin perder el resumen', async () => {
      const service = createReportSalesService({ SaleModel });
      const base = await service.getSalesReport(validateSalesReportQuery({ from: FROM, to: TO }));
      const beyond = await service.getSalesReport(
        validateSalesReportQuery({ from: FROM, to: TO, page: '5', limit: '2' })
      );

      assert.equal(beyond.page, 5);
      assert.equal(beyond.limit, 2);
      assert.deepEqual(beyond.items, []);
      assert.equal(beyond.total, 2);
      assert.equal(beyond.totalPages, 1);
      assert.deepEqual(beyond.summary, base.summary);
    });

    test('I1-ATLAS-08: sumas enteras seguras, coherencia diaria y snapshots intactos', async () => {
      const service = createReportSalesService({ SaleModel });
      const sample = await SaleModel.findOne({ saleNumber: 'RS-001' }).lean();
      const movementsBefore = await StockMovementModel.countDocuments({});
      const report = await service.getSalesReport(validateSalesReportQuery({ from: FROM, to: TO }));

      assert.ok(Number.isSafeInteger(report.summary.revenueCents));
      assert.ok(Number.isSafeInteger(report.summary.salesCount));
      assert.ok(report.items.every((item) => Number.isSafeInteger(item.revenueCents)));
      assert.equal(
        report.items.reduce((sum, item) => sum + item.revenueCents, 0),
        report.summary.revenueCents
      );
      assert.equal(
        report.items.reduce((sum, item) => sum + item.salesCount, 0),
        report.summary.salesCount
      );

      const after = await SaleModel.findOne({ saleNumber: 'RS-001' }).lean();
      assert.deepEqual(after, sample, 'snapshots e importes históricos no se reescriben');
      assert.equal(await StockMovementModel.countDocuments({}), movementsBefore);
      assert.equal(movementsBefore, 0, 'la consulta no genera movimientos de inventario');
    });
  }
);
