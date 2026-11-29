import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createSellerDashboardService } from '../../src/services/sellerDashboardService.js';

const SELLER_A = '507f1f77bcf86cd799439088';
const SELLER_B = '507f1f77bcf86cd799439089';
const PRODUCT = '507f1f77bcf86cd799439011';
const NOW = new Date('2026-11-28T15:30:00.000Z');
const FROM = Date.parse('2026-11-28T03:00:00.000Z');
const TO = Date.parse('2026-11-29T03:00:00.000Z');

function sale({ id, sellerId = SELLER_A, at = '2026-11-28T12:00:00.000Z', status = 'confirmed', totalCents = 1000 }) {
  const createdAt = new Date(at);
  return {
    _id: id,
    saleNumber: `S-${id}`,
    sellerId: new mongoose.Types.ObjectId(sellerId),
    items: [{
      productId: PRODUCT,
      name: 'Leche',
      barcode: '7790000000011',
      quantity: 1,
      unitPriceCents: totalCents,
      subtotalCents: totalCents
    }],
    totalCents,
    paymentMethod: 'cash',
    status,
    businessSnapshot: { name: 'MiniMarket', address: 'Calle 1', phone: '123' },
    cancellation: status === 'cancelled' ? { userId: SELLER_B, at: createdAt, reason: 'x', deltas: [] } : undefined,
    createdAt,
    updatedAt: createdAt,
    confirmation: { token: 'no publicar' },
    __v: 1
  };
}

/** Doble de aggregate que aplica las etapas relevantes del pipeline real. */
function makeModel(sales = []) {
  const calls = [];
  return {
    calls,
    async aggregate(pipeline) {
      calls.push(pipeline);
      const sellerId = pipeline[0].$match.sellerId;
      const facets = pipeline[1].$facet;
      const summaryMatch = facets.summary[0].$match;
      const limit = facets.items.find((stage) => stage.$limit)?.$limit ?? 5;
      // MongoDB no compara un string con BSON ObjectId: el doble reproduce
      // esa semántica estricta para detectar el error del pipeline real.
      const owned = sellerId instanceof mongoose.Types.ObjectId
        ? sales.filter((doc) => doc.sellerId.equals(sellerId))
        : [];
      const confirmedToday = owned.filter(
        (doc) =>
          doc.status === summaryMatch.status &&
          doc.createdAt >= summaryMatch.createdAt.$gte &&
          doc.createdAt < summaryMatch.createdAt.$lt
      );
      const items = [...owned]
        .sort((a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          String(b._id).localeCompare(String(a._id))
        )
        .slice(0, limit)
        .map((doc) => ({ ...doc }));

      return [{
        summary: confirmedToday.length
          ? [{
              salesCount: confirmedToday.length,
              revenueCents: confirmedToday.reduce((sum, doc) => sum + doc.totalCents, 0)
            }]
          : [],
        items
      }];
    }
  };
}

function stubModel(result) {
  return { aggregate: async () => result };
}

test('ADR-038: una sola agregación produce resumen diario y últimas ventas públicas', async () => {
  const model = makeModel([
    sale({ id: 'a1', at: '2026-11-28T04:00:00.000Z', totalCents: 1500 }),
    sale({ id: 'a2', at: '2026-11-28T20:00:00.000Z', totalCents: 2500 }),
    sale({ id: 'a3', at: '2026-11-27T20:00:00.000Z', totalCents: 9000 }),
    sale({ id: 'a4', at: '2026-11-28T10:00:00.000Z', status: 'cancelled', totalCents: 7777 })
  ]);
  const result = await createSellerDashboardService({ SaleModel: model }).mine({ userId: SELLER_A, now: NOW });

  assert.equal(model.calls.length, 1, 'la operación usa una sola lectura');
  const [match, facetStage] = model.calls[0];
  assert.ok(match.$match.sellerId instanceof mongoose.Types.ObjectId);
  assert.equal(match.$match.sellerId._bsontype, 'ObjectId');
  assert.equal(String(match.$match.sellerId), SELLER_A);
  assert.deepEqual(facetStage.$facet.summary[0].$match, {
    status: 'confirmed',
    createdAt: { $gte: new Date(FROM), $lt: new Date(TO) }
  });
  assert.deepEqual(facetStage.$facet.items[0].$sort, { createdAt: -1, _id: -1 });
  assert.equal(facetStage.$facet.items[1].$limit, 5);
  assert.equal(facetStage.$facet.items[2].$project.confirmation, undefined);
  assert.equal(facetStage.$facet.items[2].$project._id, 1);

  assert.deepEqual(result.summary, {
    salesCount: 2,
    revenueCents: 4000,
    from: '2026-11-28T03:00:00.000Z',
    to: '2026-11-29T03:00:00.000Z',
    timezone: 'America/Argentina/Buenos_Aires'
  });
  assert.deepEqual(result.items.map((item) => item.id), ['a2', 'a4', 'a1', 'a3']);
  assert.equal(result.items.find((item) => item.id === 'a4').status, 'cancelled');
  assert.ok(result.items.find((item) => item.id === 'a4').cancellation);
  const json = JSON.stringify(result);
  for (const hidden of ['confirmation', 'token', '__v']) {
    assert.equal(json.includes(hidden), false, `La respuesta filtra ${hidden}`);
  }
});

test('ADR-038: Seller A y Seller B están aislados y B no modifica las cifras de A', async () => {
  const sales = [
    sale({ id: 'a1', sellerId: SELLER_A, totalCents: 1250 }),
    sale({ id: 'b1', sellerId: SELLER_B, at: '2026-11-28T13:00:00.000Z', totalCents: 9900 })
  ];
  const model = makeModel(sales);
  const service = createSellerDashboardService({ SaleModel: model });

  const firstA = await service.mine({ userId: SELLER_A, now: NOW });
  const b = await service.mine({ userId: SELLER_B, now: NOW });
  sales.push(sale({ id: 'b2', sellerId: SELLER_B, at: '2026-11-28T14:00:00.000Z', totalCents: 5000 }));
  const secondA = await service.mine({ userId: SELLER_A, now: NOW });

  assert.equal(firstA.summary.revenueCents, 1250);
  assert.deepEqual(firstA.items.map((item) => item.sellerId), [SELLER_A]);
  assert.equal(b.summary.revenueCents, 9900);
  assert.deepEqual(b.items.map((item) => item.sellerId), [SELLER_B]);
  assert.deepEqual(secondA, firstA, 'una venta de B no altera el resultado de A');
  assert.ok(model.calls.every((call) => call[0].$match.sellerId instanceof mongoose.Types.ObjectId));
  assert.deepEqual(model.calls.map((pipeline) => String(pipeline[0].$match.sellerId)), [
    SELLER_A, SELLER_B, SELLER_A
  ]);
});

test('ADR-038: los límites del día ART excluyen ambos extremos externos', async () => {
  const model = makeModel([
    sale({ id: 'antes', at: new Date(FROM - 1).toISOString(), totalCents: 5000 }),
    sale({ id: 'inicio', at: new Date(FROM).toISOString(), totalCents: 1000 }),
    sale({ id: 'fin', at: new Date(TO - 1).toISOString(), totalCents: 2000 }),
    sale({ id: 'despues', at: new Date(TO).toISOString(), totalCents: 4000 })
  ]);

  const result = await createSellerDashboardService({ SaleModel: model }).mine({ userId: SELLER_A, now: NOW });

  assert.equal(result.summary.salesCount, 2);
  assert.equal(result.summary.revenueCents, 3000);
  assert.equal(result.items.length, 4, 'el historial no se limita al día');
});

test('ADR-038: las últimas cinco ventas pueden ser de varios días y del mismo vendedor', async () => {
  const model = makeModel([
    sale({ id: 'a1', at: '2026-11-20T15:00:00.000Z' }),
    sale({ id: 'a2', at: '2026-11-21T15:00:00.000Z' }),
    sale({ id: 'a3', at: '2026-11-22T15:00:00.000Z' }),
    sale({ id: 'a4', at: '2026-11-23T15:00:00.000Z', status: 'cancelled' }),
    sale({ id: 'a5', at: '2026-11-24T15:00:00.000Z' }),
    sale({ id: 'a6', at: '2026-11-25T15:00:00.000Z' }),
    sale({ id: 'a7', at: '2026-11-26T15:00:00.000Z' }),
    sale({ id: 'b1', sellerId: SELLER_B, at: '2026-11-28T16:00:00.000Z' })
  ]);

  const result = await createSellerDashboardService({ SaleModel: model }).mine({ userId: SELLER_A, now: NOW });

  assert.deepEqual(result.items.map((item) => item.id), ['a7', 'a6', 'a5', 'a4', 'a3']);
  assert.ok(result.items.every((item) => item.sellerId === SELLER_A));
  assert.equal(result.items[3].status, 'cancelled');
});

test('ADR-038: sin ventas propias el resumen y el listado están vacíos', async () => {
  const result = await createSellerDashboardService({
    SaleModel: makeModel([sale({ id: 'b1', sellerId: SELLER_B })])
  }).mine({ userId: SELLER_A, now: NOW });

  assert.equal(result.summary.salesCount, 0);
  assert.equal(result.summary.revenueCents, 0);
  assert.deepEqual(result.items, []);
});

test('ADR-038: datos agregados mal formados fallan con 500 sin exponerlos', async () => {
  const service = (result) => createSellerDashboardService({ SaleModel: stubModel(result) });
  const bad = [
    null,
    [{ summary: [{ salesCount: '2', revenueCents: 0 }], items: [] }],
    [{ summary: [{ salesCount: 1, revenueCents: -1 }], items: [] }],
    [{ summary: [], items: {} }],
    [{ summary: [], items: [] }, { summary: [], items: [] }]
  ];

  for (const result of bad) {
    await assert.rejects(
      () => service(result).mine({ userId: SELLER_A, now: NOW }),
      (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
    );
  }
});

test('ADR-038: una identidad que no es ObjectId no ejecuta la agregación', async () => {
  let called = false;
  const service = createSellerDashboardService({
    SaleModel: {
      async aggregate() {
        called = true;
        return [];
      }
    }
  });

  for (const userId of ['', 'no-es-objectid', `${SELLER_A}extra`, SELLER_A.slice(1)]) {
    await assert.rejects(
      () => service.mine({ userId, now: NOW }),
      (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
    );
  }
  assert.equal(called, false);
});
