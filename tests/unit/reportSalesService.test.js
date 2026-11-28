import test from 'node:test';
import assert from 'node:assert/strict';

import { createReportSalesService } from '../../src/services/reportSalesService.js';
import { validateSalesReportQuery } from '../../src/validators/report.validator.js';

const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-25T00:00:00Z';

function query(overrides = {}) {
  return validateSalesReportQuery({ from: FROM, to: TO, ...overrides });
}

function sale({ at, totalCents, status = 'confirmed', subtotalCents = totalCents }) {
  return {
    status,
    createdAt: new Date(at),
    totalCents,
    // Los renglones tienen importes distintos a propósito: el reporte debe
    // usar totalCents (ya neto de descuentos), nunca items.subtotalCents.
    items: [{ subtotalCents: subtotalCents + 9999 }]
  };
}

function utcDay(value) {
  return new Date(value).toISOString().slice(0, 10);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * Doble de SaleModel.aggregate: interpreta el pipeline real devuelto por el
 * servicio en lugar de devolver una respuesta prefabricada. Cualquier stage
 * inesperado (otra zona horaria, otro orden, otro filtro) falla la prueba.
 */
function createAggregateDouble(sales = []) {
  const pipelines = [];

  function assertPipeline(pipeline) {
    assert.equal(pipeline.length, 2, 'El pipeline debe ser $match + $facet');
    const [matchStage, facetStage] = pipeline;
    assert.deepEqual(Object.keys(matchStage), ['$match']);
    assert.deepEqual(Object.keys(facetStage), ['$facet']);
    assert.equal(matchStage.$match.status, 'confirmed');
    assert.ok(matchStage.$match.createdAt.$gte instanceof Date);
    assert.ok(matchStage.$match.createdAt.$lt instanceof Date);

    const facets = facetStage.$facet;
    assert.deepEqual(Object.keys(facets).sort(), ['dailyTotals', 'days', 'summary', 'total']);
    for (const stages of Object.values(facets)) {
      for (const stage of stages) {
        if (stage.$match) {
          assert.fail('Cada faceta debe heredar el único $match inicial');
        }
      }
    }
    for (const stage of facets.days) {
      if (stage.$group) {
        const dateExpression = stage.$group._id?.$dateToString;
        assert.equal(dateExpression?.timezone, 'UTC', 'La agrupación debe ser UTC');
        assert.equal(dateExpression?.format, '%Y-%m-%d');
      }
      if (stage.$sort) {
        assert.deepEqual(stage.$sort, { _id: 1 }, 'Orden ascendente por día');
      }
    }
  }

  function runPipeline(pipeline) {
    assertPipeline(pipeline);
    const { $match: match } = pipeline[0];
    const fromMs = match.createdAt.$gte.getTime();
    const toMs = match.createdAt.$lt.getTime();
    const matched = sales.filter((row) => {
      const at = new Date(row.createdAt).getTime();
      return row.status === match.status && at >= fromMs && at < toMs;
    });

    const byDay = new Map();
    for (const row of matched) {
      const day = utcDay(row.createdAt);
      const bucket = byDay.get(day) ?? { _id: day, salesCount: 0, revenueCents: 0 };
      bucket.salesCount += 1;
      bucket.revenueCents += row.totalCents;
      byDay.set(day, bucket);
    }
    const dailyRows = [...byDay.values()].sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));

    const facets = pipeline[1].$facet;
    const daysStage = facets.days.find((stage) => Object.hasOwn(stage, '$skip'));
    const limitStage = facets.days.find((stage) => Object.hasOwn(stage, '$limit'));

    return [
      {
        summary: matched.length
          ? [
              {
                _id: null,
                salesCount: matched.length,
                revenueCents: sum(matched.map((row) => row.totalCents))
              }
            ]
          : [],
        dailyTotals: matched.length
          ? [
              {
                _id: null,
                salesCount: sum(dailyRows.map((row) => row.salesCount)),
                revenueCents: sum(dailyRows.map((row) => row.revenueCents))
              }
            ]
          : [],
        total: matched.length ? [{ total: dailyRows.length }] : [],
        days: dailyRows.slice(daysStage.$skip, daysStage.$skip + limitStage.$limit)
      }
    ];
  }

  const SaleModel = {
    aggregate(pipeline) {
      pipelines.push(pipeline);
      return Promise.resolve(runPipeline(pipeline));
    },
    // El reporte es de solo lectura: cualquier acceso de escritura debe fallar.
    create() {
      throw new Error('ESCRITURA_NO_PERMITIDA');
    },
    updateOne() {
      throw new Error('ESCRITURA_NO_PERMITIDA');
    },
    bulkWrite() {
      throw new Error('ESCRITURA_NO_PERMITIDA');
    },
    deleteMany() {
      throw new Error('ESCRITURA_NO_PERMITIDA');
    }
  };

  return { SaleModel, pipelines };
}

function sampleSales() {
  return [
    sale({ at: '2026-11-22T23:59:59.999Z', totalCents: 1000 }),
    sale({ at: '2026-11-23T00:00:00.000Z', totalCents: 12000 }),
    sale({ at: '2026-11-23T23:59:59.999Z', totalCents: 10000 }),
    sale({ at: '2026-11-24T00:00:00.000Z', totalCents: 15500 }),
    sale({ at: '2026-11-25T00:00:00.000Z', totalCents: 77777 }),
    sale({ at: '2026-11-23T12:00:00.000Z', totalCents: 999999, status: 'cancelled' })
  ];
}

test('V17: el resumen global y total no dependen de page ni limit', async () => {
  const { SaleModel } = createAggregateDouble(sampleSales());
  const service = createReportSalesService({ SaleModel });

  const first = await service.getSalesReport(query());
  const second = await service.getSalesReport(query({ page: '2', limit: '1' }));

  assert.deepEqual(second.summary, first.summary);
  assert.equal(second.total, first.total);
  assert.equal(second.totalPages, 2);
  assert.equal(first.totalPages, 1);
  assert.deepEqual(first.items.map((row) => row.date), ['2026-11-23', '2026-11-24']);
  assert.deepEqual(second.items.map((row) => row.date), ['2026-11-24']);
});

test('V18: los importes son Sale.totalCents en centavos enteros seguros', async () => {
  const { SaleModel } = createAggregateDouble(sampleSales());
  const service = createReportSalesService({ SaleModel });
  const report = await service.getSalesReport(query());

  assert.equal(report.summary.salesCount, 3);
  assert.equal(report.summary.revenueCents, 37500);
  assert.ok(Number.isSafeInteger(report.summary.revenueCents));
  assert.equal(report.items[0].revenueCents, 22000);
  assert.equal(report.items[1].revenueCents, 15500);
  for (const item of report.items) {
    assert.ok(Number.isSafeInteger(item.revenueCents));
    assert.ok(Number.isSafeInteger(item.salesCount));
  }
});

test('V19: se excluyen cancelaciones y ventas fuera del intervalo semicerrado', async () => {
  const { SaleModel, pipelines } = createAggregateDouble(sampleSales());
  const service = createReportSalesService({ SaleModel });
  const report = await service.getSalesReport(query());

  assert.equal(report.summary.salesCount, 3);
  assert.equal(report.summary.revenueCents, 37500);
  const match = pipelines[0][0].$match;
  assert.equal(match.status, 'confirmed');
  assert.equal(match.createdAt.$gte.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(match.createdAt.$lt.toISOString(), '2026-11-25T00:00:00.000Z');
});

test('V20: un overflow numérico se convierte en 500 INTERNAL_ERROR, nunca en cero', async () => {
  const big = Number.MAX_SAFE_INTEGER - 10;
  const { SaleModel } = createAggregateDouble([
    sale({ at: '2026-11-23T01:00:00Z', totalCents: big }),
    sale({ at: '2026-11-23T02:00:00Z', totalCents: big })
  ]);
  const service = createReportSalesService({ SaleModel });

  await assert.rejects(service.getSalesReport(query()), (error) => {
    assert.equal(error.status, 500);
    assert.equal(error.code, 'INTERNAL_ERROR');
    return true;
  });
});

test('V20b: un importe fraccionario también se rechaza con 500', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({ at: '2026-11-23T01:00:00Z', totalCents: 100.5 })
  ]);
  const service = createReportSalesService({ SaleModel });

  await assert.rejects(service.getSalesReport(query()), (error) => {
    assert.equal(error.status, 500);
    assert.equal(error.code, 'INTERNAL_ERROR');
    return true;
  });
});

test('V21: un período sin ventas devuelve ceros, items vacíos y totalPages cero', async () => {
  const { SaleModel } = createAggregateDouble([]);
  const service = createReportSalesService({ SaleModel });
  const report = await service.getSalesReport(query());

  assert.deepEqual(report, {
    summary: {
      from: '2026-11-23T00:00:00.000Z',
      to: '2026-11-25T00:00:00.000Z',
      salesCount: 0,
      revenueCents: 0
    },
    items: [],
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0
  });
});

test('V22: el orden cronológico UTC es estable en varias páginas y el resumen coincide con los días', async () => {
  const { SaleModel } = createAggregateDouble(sampleSales());
  const service = createReportSalesService({ SaleModel });

  for (const pageValue of ['1', '2']) {
    const report = await service.getSalesReport(query({ limit: '1', page: pageValue }));
    assert.equal(report.items.length, 1);
    assert.equal(report.page, Number(pageValue));
    assert.equal(report.limit, 1);
    assert.ok(Number.isSafeInteger(report.summary.revenueCents));
  }

  const complete = await service.getSalesReport(query());
  assert.ok(
    complete.items.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date)),
    'Cada día debe expresarse en formato UTC'
  );
  assert.equal(
    sum(complete.items.map((row) => row.revenueCents)),
    complete.summary.revenueCents
  );
  assert.equal(sum(complete.items.map((row) => row.salesCount)), complete.summary.salesCount);
});

test('I1: el servicio solo invoca aggregate y no realiza escrituras', async () => {
  const { SaleModel, pipelines } = createAggregateDouble(sampleSales());
  const service = createReportSalesService({ SaleModel });
  await service.getSalesReport(query());
  assert.equal(pipelines.length, 1);
  assert.ok(!JSON.stringify(pipelines).includes('$out'));
  assert.ok(!JSON.stringify(pipelines).includes('$merge'));
});
