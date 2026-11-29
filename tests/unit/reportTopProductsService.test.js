import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildTopProductsPipeline,
  createReportTopProductsService
} from '../../src/services/reportTopProductsService.js';
import { validateTopProductsReportQuery } from '../../src/validators/report.validator.js';

const FROM = '2026-11-23T00:00:00Z';
const TO = '2026-11-25T00:00:00Z';

const query = (overrides = {}) => validateTopProductsReportQuery(overrides);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function item(productId, { name = 'Producto', barcode = 'BC', quantity = 1, subtotalCents = 1000 } = {}) {
  return { productId, name, barcode, quantity, subtotalCents };
}

function sale({ id, at, status = 'confirmed', items }) {
  return { _id: id, createdAt: new Date(at), status, items };
}

/**
 * Doble que ejecuta el pipeline real del servicio. No devuelve filas
 * prefabricadas: interpreta $match, $unwind, el orden de snapshot, el $group
 * y las dos facetas, de modo que un cambio en la agregación rompe la prueba.
 */
function createAggregateDouble(sales = []) {
  const pipelines = [];

  function assertPipeline(pipeline) {
    assert.equal(pipeline.length, 5, 'Pipeline: $match, $unwind, $sort, $group, $facet');
    assert.deepEqual(Object.keys(pipeline[0]), ['$match']);
    assert.deepEqual(Object.keys(pipeline[1]), ['$unwind']);
    assert.deepEqual(Object.keys(pipeline[2]), ['$sort']);
    assert.deepEqual(Object.keys(pipeline[3]), ['$group']);
    assert.deepEqual(Object.keys(pipeline[4]), ['$facet']);

    assert.equal(pipeline[0].$match.status, 'confirmed');
    assert.ok(pipeline[1].$unwind.includeArrayIndex, 'La posición de línea desempata el snapshot');
    assert.deepEqual(pipeline[2].$sort, { createdAt: 1, _id: 1, lineIndex: 1 });
    const group = pipeline[3].$group;
    assert.equal(group._id, '$items.productId');
    assert.deepEqual(group.unitsSold, { $sum: '$items.quantity' });
    assert.deepEqual(group.grossLineAmountCents, { $sum: '$items.subtotalCents' });
    assert.deepEqual(group.name, { $last: '$items.name' });
    assert.deepEqual(group.barcode, { $last: '$items.barcode' });

    const facets = pipeline[4].$facet;
    assert.deepEqual(Object.keys(facets).sort(), ['ranking', 'total']);
    assert.deepEqual(facets.ranking[0].$sort, { unitsSold: -1, _id: 1 });
    assert.ok(facets.ranking[1].$skip >= 0);
    assert.equal(facets.ranking[2].$limit > 0, true);
    assert.deepEqual(facets.total, [{ $count: 'total' }]);

    const text = JSON.stringify(pipeline);
    for (const forbidden of ['$out', '$merge', '$lookup', '$project']) {
      assert.equal(text.includes(forbidden), false, `El pipeline no debe usar ${forbidden}`);
    }
  }

  function runPipeline(pipeline) {
    assertPipeline(pipeline);
    const match = pipeline[0].$match;
    const fromMs = match.createdAt?.$gte?.getTime();
    const toMs = match.createdAt?.$lt?.getTime();

    const rows = [];
    for (const row of sales) {
      if (row.status !== match.status) continue;
      const at = row.createdAt.getTime();
      if (fromMs !== undefined && (at < fromMs || at >= toMs)) continue;
      row.items.forEach((entry, lineIndex) => {
        rows.push({ createdAt: at, _id: row._id, lineIndex, entry });
      });
    }

    // Mismo criterio que el $sort previo al $group: snapshot de la venta más
    // reciente, desempatado por venta y posición de línea.
    rows.sort((a, b) =>
      a.createdAt - b.createdAt || cmp(a._id, b._id) || a.lineIndex - b.lineIndex
    );

    const groups = new Map();
    for (const row of rows) {
      const productId = String(row.entry.productId);
      const acc = groups.get(productId) ?? {
        _id: productId,
        unitsSold: 0,
        grossLineAmountCents: 0,
        name: row.entry.name,
        barcode: row.entry.barcode
      };
      acc.unitsSold += row.entry.quantity;
      acc.grossLineAmountCents += row.entry.subtotalCents;
      acc.name = row.entry.name;
      acc.barcode = row.entry.barcode;
      groups.set(productId, acc);
    }

    const grouped = [...groups.values()].sort(
      (a, b) => b.unitsSold - a.unitsSold || cmp(a._id, b._id)
    );
    const facets = pipeline[4].$facet;
    const skip = facets.ranking[1].$skip;
    const limit = facets.ranking[2].$limit;
    return [{
      ranking: grouped.slice(skip, skip + limit),
      total: grouped.length ? [{ total: grouped.length }] : []
    }];
  }

  const SaleModel = {
    aggregate(pipeline) {
      pipelines.push(pipeline);
      return Promise.resolve(runPipeline(pipeline));
    },
    create() { throw new Error('ESCRITURA_NO_PERMITIDA'); },
    updateOne() { throw new Error('ESCRITURA_NO_PERMITIDA'); },
    bulkWrite() { throw new Error('ESCRITURA_NO_PERMITIDA'); },
    deleteMany() { throw new Error('ESCRITURA_NO_PERMITIDA'); }
  };

  return { SaleModel, pipelines };
}

function rawDouble(rows) {
  return { aggregate: async () => [rows] };
}

async function expectInternal(service, parsedQuery) {
  await assert.rejects(
    () => service.getTopProductsReport(parsedQuery),
    (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.code, 'INTERNAL_ERROR');
      return true;
    }
  );
}

test('T-01: ranking vacío devuelve envelope con ceros', async () => {
  const { SaleModel } = createAggregateDouble([]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.deepEqual(report, { items: [], page: 1, limit: 10, total: 0, totalPages: 0 });
});

test('T-02: una venta con varios productos ordena por unidades y desempata por id', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({
      id: 's1', at: FROM,
      items: [
        item('b', { quantity: 3, subtotalCents: 3000 }),
        item('a', { quantity: 5, subtotalCents: 5000 }),
        item('c', { quantity: 5, subtotalCents: 7000 })
      ]
    })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.deepEqual(report.items.map((row) => row.productId), ['a', 'c', 'b']);
  assert.deepEqual(report.items[0], {
    productId: 'a', name: 'Producto', barcode: 'BC', unitsSold: 5, grossLineAmountCents: 5000
  });
  assert.equal(report.total, 3);
  assert.equal(report.totalPages, 1);
});

test('T-03/T-06: mismo productId se agrupa_sumando cantidades e importes brutos', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({ id: 's1', at: FROM, items: [item('a', { quantity: 2, subtotalCents: 2000 })] }),
    sale({ id: 's2', at: '2026-11-24T01:00:00Z', items: [item('a', { quantity: 4, subtotalCents: 4100 })] })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.equal(report.total, 1);
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].unitsSold, 6);
  assert.equal(report.items[0].grossLineAmountCents, 6100);
});

test('T-05/T-24: ventas canceladas no aportan; producto ausente del catálogo sigue visible', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({ id: 's1', at: FROM, items: [item('a', { quantity: 2 })] }),
    sale({ id: 's2', at: FROM, status: 'cancelled', items: [item('z', { quantity: 999 })] })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.deepEqual(report.items.map((row) => row.productId), ['a']);
  assert.equal(report.items[0].unitsSold, 2);
});

test('T-07/T-08/T-15: descuento general no se prorratea y no se publica como neto', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({
      id: 's1', at: FROM,
      items: [
        item('a', { quantity: 1, subtotalCents: 12000 }),
        item('b', { quantity: 1, subtotalCents: 8000 })
      ]
    })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.deepEqual(report.items.map((row) => row.grossLineAmountCents), [12000, 8000]);
  assert.equal(JSON.stringify(report).includes('discount'), false);
  assert.equal(JSON.stringify(report).includes('net'), false);
});

test('T-09/T-11/T-13: paginación, total independiente y página fuera de rango', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({
      id: 's1', at: FROM,
      items: [
        item('a', { quantity: 3 }),
        item('b', { quantity: 2 }),
        item('c', { quantity: 1 })
      ]
    })
  ]);
  const service = createReportTopProductsService({ SaleModel });
  const first = await service.getTopProductsReport(query({ limit: '2' }));
  const second = await service.getTopProductsReport(query({ page: '2', limit: '2' }));
  const beyond = await service.getTopProductsReport(query({ page: '5', limit: '2' }));

  assert.deepEqual(first.items.map((row) => row.productId), ['a', 'b']);
  assert.deepEqual(second.items.map((row) => row.productId), ['c']);
  assert.deepEqual(beyond.items, []);
  for (const report of [first, second, beyond]) {
    assert.equal(report.total, 3);
    assert.equal(report.totalPages, 2);
  }
  assert.deepEqual(first.items.map((row) => row.productId).concat(second.items.map((row) => row.productId)),
    ['a', 'b', 'c']);
});

test('T-14/T-16: sin rango consulta todo; con rango aplica [from, to)', async () => {
  const { SaleModel, pipelines } = createAggregateDouble([
    sale({ id: 's0', at: '2026-11-22T23:59:59.999Z', items: [item('old', { quantity: 9 })] }),
    sale({ id: 's1', at: FROM, items: [item('a', { quantity: 1 })] }),
    sale({ id: 's2', at: TO, items: [item('future', { quantity: 9 })] })
  ]);
  const service = createReportTopProductsService({ SaleModel });

  const historical = await service.getTopProductsReport(query());
  assert.deepEqual(historical.items.map((row) => row.productId), ['future', 'old', 'a']);
  assert.equal(pipelines[0][0].$match.createdAt, undefined);

  const ranged = await service.getTopProductsReport(query({ from: FROM, to: TO }));
  assert.deepEqual(ranged.items.map((row) => row.productId), ['a']);
  assert.equal(pipelines[1][0].$match.createdAt.$gte.toISOString(), '2026-11-23T00:00:00.000Z');
  assert.equal(pipelines[1][0].$match.createdAt.$lt.toISOString(), '2026-11-25T00:00:00.000Z');
});

test('T-25/T-26: snapshot de la venta más reciente, con desempate por venta y línea', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({ id: 's1', at: FROM, items: [item('a', { name: 'Viejo', barcode: 'OLD', quantity: 2 })] }),
    sale({ id: 's2', at: '2026-11-23T12:00:00Z', items: [item('a', { name: 'Nuevo', barcode: 'NEW', quantity: 3 })] }),
    sale({
      id: 's3', at: '2026-11-23T12:00:00Z',
      items: [item('a', { name: 'Mismo instante', barcode: 'TIE', quantity: 1 })]
    })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].name, 'Mismo instante');
  assert.equal(report.items[0].barcode, 'TIE');
  assert.equal(report.items[0].unitsSold, 6, 'La métrica suma todas las líneas, no solo el snapshot');

  const bounded = await createReportTopProductsService({
    SaleModel: createAggregateDouble([
      sale({ id: 's1', at: FROM, items: [item('a', { name: 'Viejo', barcode: 'OLD' })] }),
      sale({ id: 's2', at: '2026-11-26T00:00:00Z', items: [item('a', { name: 'Fuera', barcode: 'OUT' })] })
    ]).SaleModel
  }).getTopProductsReport(query({ from: FROM, to: TO }));
  assert.equal(bounded.items[0].name, 'Viejo');
  assert.equal(bounded.items[0].barcode, 'OLD');
});

test('T-26b: dos líneas del mismo producto en una venta desempatan por posición', async () => {
  const { SaleModel } = createAggregateDouble([
    sale({
      id: 's1', at: FROM,
      items: [
        item('a', { name: 'Primera', barcode: 'LINE-0', quantity: 1 }),
        item('a', { name: 'Segunda', barcode: 'LINE-1', quantity: 2 })
      ]
    })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.equal(report.items[0].name, 'Segunda');
  assert.equal(report.items[0].barcode, 'LINE-1');
  assert.equal(report.items[0].unitsSold, 3);
});

test('T-27: el servicio solo agrega y no realiza escrituras', async () => {
  const { SaleModel, pipelines } = createAggregateDouble([
    sale({ id: 's1', at: FROM, items: [item('a')] })
  ]);
  await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());
  assert.equal(pipelines.length, 1);
  const pipeline = pipelines[0];
  assert.equal(pipeline.filter((stage) => Object.hasOwn(stage, '$match')).length, 1);
  assert.equal(pipeline.filter((stage) => Object.hasOwn(stage, '$group')).length, 1);
});

test('T-22/T-23: overflow de unidades, importes y total responde 500 controlado', async () => {
  const base = {
    _id: 'a', name: 'Producto', barcode: 'BC', unitsSold: 1, grossLineAmountCents: 1
  };
  for (const rows of [
    { ranking: [{ ...base, unitsSold: Number.MAX_SAFE_INTEGER + 1 }], total: [{ total: 1 }] },
    { ranking: [{ ...base, grossLineAmountCents: Infinity }], total: [{ total: 1 }] },
    { ranking: [], total: [{ total: -1 }] }
  ]) {
    await expectInternal(createReportTopProductsService({ SaleModel: rawDouble(rows) }), query());
  }
});

test('T-10/T-22: filas inconsistentes o duplicadas se rechazan sin devolver cero', async () => {
  const good = { _id: 'a', name: 'A', barcode: 'A', unitsSold: 1, grossLineAmountCents: 1 };
  for (const rows of [
    { ranking: [{ ...good, name: null }], total: [{ total: 1 }] },
    { ranking: [good, { ...good }], total: [{ total: 2 }] },
    { ranking: [good], total: [] },
    { ranking: 'no-es-arreglo', total: [] }
  ]) {
    await expectInternal(createReportTopProductsService({ SaleModel: rawDouble(rows) }), query());
  }
});

test('T-20: parámetros internos inválidos del servicio responden 500', async () => {
  const service = createReportTopProductsService({ SaleModel: rawDouble({ ranking: [], total: [] }) });
  for (const bad of [
    { from: FROM, to: null, page: 1, limit: 10 },
    { from: null, to: TO, page: 1, limit: 10 },
    { from: null, to: null, page: 0, limit: 10 },
    undefined
  ]) {
    await expectInternal(service, bad);
  }
});

test('T-12: el pipeline exportado no contiene etapas de escritura', () => {
  const pipeline = buildTopProductsPipeline({ from: null, to: null, page: 1, limit: 10 });
  assert.equal(pipeline[0].$match.createdAt, undefined);
  assert.equal(JSON.stringify(pipeline).includes('$out'), false);
  assert.equal(JSON.stringify(pipeline).includes('$merge'), false);
});

test('ADR-037: el ranking informa barcode null sin alterar unidades ni importes', async () => {
  const withoutCode = item('a', { barcode: null, quantity: 3, subtotalCents: 3300 });
  const absent = (({ barcode, ...rest }) => rest)(item('b', { quantity: 2, subtotalCents: 2200 }));
  const { SaleModel } = createAggregateDouble([
    sale({ id: 's1', at: FROM, items: [withoutCode, absent] })
  ]);
  const report = await createReportTopProductsService({ SaleModel }).getTopProductsReport(query());

  assert.deepEqual(report.items.map((item) => item.barcode), [null, null]);
  assert.deepEqual(report.items.map((item) => item.unitsSold), [3, 2]);
  assert.deepEqual(report.items.map((item) => item.grossLineAmountCents), [3300, 2200]);
});
