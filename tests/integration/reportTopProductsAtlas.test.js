import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import {
  REPORTS_TOP_PRODUCTS_ATLAS_DB,
  assertIsolatedTopProductsConnection,
  collectionNames,
  connectReportsTopProductsAtlasDb,
  disconnectTestDb,
  reportsTopProductsAtlasEnabled,
  resetReportsTopProductsData
} from '../helpers/reportTopProductsAtlasTestDb.js';
import { validateTopProductsReportQuery } from '../../src/validators/report.validator.js';
import { createReportTopProductsService } from '../../src/services/reportTopProductsService.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { ProductModel } from '../../src/models/product.model.js';

const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-25T00:00:00Z';

// Ids fijos: el desempate por productId ASC es verificable sin depender del orden de inserción.
const IDS = {
  a: 'a'.repeat(24),
  b: 'b'.repeat(24),
  c: 'c'.repeat(24),
  d: 'd'.repeat(24),
  e: 'e'.repeat(24),
  f: 'f'.repeat(24),
  // ObjectId válido en hexadecimal; la letra g no es hexadecimal.
  g: '0'.repeat(24)
};

function line(productId, name, barcode, quantity, subtotalCents) {
  return { productId, name, barcode, quantity, unitPriceCents: subtotalCents, subtotalCents };
}

function makeSale({ number, at, totalCents, subtotals, discountAmount = 0, status = 'confirmed' }) {
  return new SaleModel({
    saleNumber: number,
    sellerId: new mongoose.Types.ObjectId(),
    status,
    createdAt: new Date(at),
    items: subtotals,
    discount: { type: 'fixed', value: discountAmount, amountCents: discountAmount },
    totalCents,
    paymentMethod: 'cash',
    businessSnapshot: { name: 'MiniMarket', address: 'Calle 1', phone: '123456' }
  });
}

async function seedSales() {
  await SaleModel.create([
    makeSale({
      number: 'TP-001', at: FROM, totalCents: 21000, discountAmount: 2000,
      subtotals: [
        line(IDS.a, 'Café viejo', 'CAFE-OLD', 3, 15000),
        line(IDS.b, 'Leche vieja', 'LECHE-OLD', 2, 8000)
      ]
    }),
    makeSale({
      number: 'TP-002', at: '2026-11-23T12:00:00Z', totalCents: 47000,
      subtotals: [
        line(IDS.a, 'Café nuevo', 'CAFE-NEW', 2, 12000),
        line(IDS.c, 'Pan', 'PAN-1', 7, 35000)
      ]
    }),
    makeSale({
      number: 'TP-003', at: '2026-11-24T12:00:00Z', totalCents: 10000,
      subtotals: [
        line(IDS.b, 'Bebida', 'BEBIDA', 3, 9000),
        line(IDS.d, 'Azúcar', 'AZUCAR', 1, 1000)
      ]
    }),
    // Fuera del rango por el límite superior abierto.
    makeSale({
      number: 'TP-004', at: TO, totalCents: 99999,
      subtotals: [line(IDS.e, 'Fuera', 'FUERA', 99, 99999)]
    }),
    // Fuera del rango por el límite inferior cerrado.
    makeSale({
      number: 'TP-005', at: '2026-11-22T23:59:59.999Z', totalCents: 88888,
      subtotals: [line(IDS.g, 'Anterior', 'ANTES', 88, 88888)]
    }),
    // Cancelada dentro del rango: no aporta unidades ni importes.
    makeSale({
      number: 'TP-006', at: '2026-11-23T18:00:00Z', totalCents: 77777, status: 'cancelled',
      subtotals: [line(IDS.f, 'Cancelada', 'CANCEL', 77, 77777)]
    }),
    // Fuera del rango: cambia el snapshot representativo del ranking histórico.
    makeSale({
      number: 'TP-007', at: '2026-11-26T00:00:00Z', totalCents: 5000,
      subtotals: [line(IDS.a, 'Café histórico', 'CAFE-HIST', 1, 5000)]
    })
  ]);
}

const enabled = reportsTopProductsAtlasEnabled();

describe(
  'I2: ranking de productos contra MongoDB real (base aislada)',
  { skip: enabled ? false : 'Requiere REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 y MONGODB_URI' },
  () => {
    before(async () => {
      await connectReportsTopProductsAtlasDb();
      assert.equal(mongoose.connection.name, REPORTS_TOP_PRODUCTS_ATLAS_DB);
    });

    after(async () => {
      await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetReportsTopProductsData();
      await seedSales();
    });

    test('I2-ATLAS-01: agrupación, descuento bruto, canceladas y límites semicerrados', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const report = await service.getTopProductsReport(validateTopProductsReportQuery({ from: FROM, to: TO }));

      assert.deepEqual(report.items.map((row) => row.productId), [IDS.c, IDS.a, IDS.b, IDS.d]);
      assert.deepEqual(report.items[0], {
        productId: IDS.c, name: 'Pan', barcode: 'PAN-1', unitsSold: 7, grossLineAmountCents: 35000
      });
      assert.deepEqual(report.items[1], {
        productId: IDS.a, name: 'Café nuevo', barcode: 'CAFE-NEW', unitsSold: 5, grossLineAmountCents: 27000
      });
      assert.deepEqual(report.items[2], {
        productId: IDS.b, name: 'Bebida', barcode: 'BEBIDA', unitsSold: 5, grossLineAmountCents: 17000
      });
      assert.equal(report.items[3].unitsSold, 1);
      assert.equal(report.page, 1);
      assert.equal(report.limit, 10);
      assert.equal(report.total, 4);
      assert.equal(report.totalPages, 1);
      // El descuento general de 2000 ya está neteado en totalCents; aquí no se prorratea.
      assert.equal(report.items[1].grossLineAmountCents, 15000 + 12000);
    });

    test('I2-ATLAS-02: desempate por productId y paginación sin duplicar productos', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const base = await service.getTopProductsReport(validateTopProductsReportQuery({ from: FROM, to: TO }));
      const pageTwo = await service.getTopProductsReport(
        validateTopProductsReportQuery({ from: FROM, to: TO, page: '2', limit: '2' })
      );
      const beyond = await service.getTopProductsReport(
        validateTopProductsReportQuery({ from: FROM, to: TO, page: '9', limit: '2' })
      );

      assert.deepEqual(base.items.slice(0, 2).map((row) => row.productId), [IDS.c, IDS.a]);
      assert.deepEqual(pageTwo.items.map((row) => row.productId), [IDS.b, IDS.d]);
      assert.deepEqual(beyond.items, []);
      assert.equal(new Set([...base.items].map((row) => row.productId)).size, 4);
      for (const report of [base, pageTwo, beyond]) {
        assert.equal(report.total, 4);
        // Cada consulta tiene su propio limit: base=10 -> 1 página; las otras, 2.
        assert.equal(report.totalPages, Math.ceil(report.total / report.limit));
      }
      assert.equal(base.totalPages, 1);
      assert.equal(pageTwo.totalPages, 2);
      assert.equal(beyond.totalPages, 2);
    });

    test('I2-ATLAS-03: ranking histórico sin catálogo y snapshot de la venta más reciente', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const catalogCount = await ProductModel.countDocuments({});
      const report = await service.getTopProductsReport(validateTopProductsReportQuery());

      assert.equal(catalogCount, 0, 'El ranking no depende de documentos de Product');
      assert.equal(report.total, 6);
      const coffee = report.items.find((row) => row.productId === IDS.a);
      assert.equal(coffee.name, 'Café histórico');
      assert.equal(coffee.barcode, 'CAFE-HIST');
      assert.equal(coffee.unitsSold, 6);
      assert.equal(coffee.grossLineAmountCents, 32000);
      assert.equal(report.items.some((row) => row.productId === IDS.f), false, 'La cancelada sigue excluida');
    });

    test('I2-ATLAS-04: offsets horarios se normalizan antes de filtrar en UTC', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const report = await service.getTopProductsReport(validateTopProductsReportQuery({
        from: '2026-11-23T03:00:00-03:00',
        to: '2026-11-24T03:00:00-03:00'
      }));

      assert.deepEqual(report.items.map((row) => row.productId), [IDS.c, IDS.a]);
      assert.equal(report.items[1].name, 'Café nuevo');
      assert.equal(report.items[1].unitsSold, 2);
      assert.equal(report.total, 2);
    });

    test('I2-ATLAS-05: rango sin ventas devuelve envelope vacío', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const report = await service.getTopProductsReport(validateTopProductsReportQuery({
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-02T00:00:00Z'
      }));
      assert.deepEqual(report.items, []);
      assert.equal(report.total, 0);
      assert.equal(report.totalPages, 0);
    });

    test('I2-ATLAS-06: no escribe, no crea colecciones ni altera snapshots', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const sample = await SaleModel.findOne({ saleNumber: 'TP-001' }).lean();
      const before = {
        sales: await SaleModel.countDocuments({}),
        products: await ProductModel.countDocuments({}),
        movements: await StockMovementModel.countDocuments({}),
        idempotency: await IdempotencyRecordModel.countDocuments({}),
        collections: await collectionNames()
      };

      await service.getTopProductsReport(validateTopProductsReportQuery({ from: FROM, to: TO }));

      assertIsolatedTopProductsConnection();
      assert.equal(await SaleModel.countDocuments({}), before.sales);
      assert.equal(await ProductModel.countDocuments({}), before.products);
      assert.equal(await StockMovementModel.countDocuments({}), before.movements);
      assert.equal(await IdempotencyRecordModel.countDocuments({}), before.idempotency);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
      assert.deepEqual(await collectionNames(), before.collections);
      assert.deepEqual(await SaleModel.findOne({ saleNumber: 'TP-001' }).lean(), sample);
    });

    test('I2-ATLAS-07: agregados no seguros responden 500 controlado (doble)', async () => {
      const service = createReportTopProductsService({
        SaleModel: {
          aggregate: async () => [{
            ranking: [{
              _id: IDS.a, name: 'A', barcode: 'A',
              unitsSold: Number.MAX_SAFE_INTEGER + 1,
              grossLineAmountCents: 1
            }],
            total: [{ total: 1 }]
          }]
        }
      });
      await assert.rejects(
        () => service.getTopProductsReport(validateTopProductsReportQuery()),
        (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
      );
      assertIsolatedTopProductsConnection();
    });

    test('I2-ATLAS-08: enteros seguros y coherencia entre filas y total', async () => {
      const service = createReportTopProductsService({ SaleModel });
      const report = await service.getTopProductsReport(validateTopProductsReportQuery({ from: FROM, to: TO }));

      for (const number of [report.page, report.limit, report.total, report.totalPages]) {
        assert.ok(Number.isSafeInteger(number));
      }
      for (const row of report.items) {
        assert.ok(Number.isSafeInteger(row.unitsSold) && row.unitsSold > 0);
        assert.ok(Number.isSafeInteger(row.grossLineAmountCents) && row.grossLineAmountCents > 0);
      }
      assert.equal(report.items.length, report.total);
    });
  }
);
