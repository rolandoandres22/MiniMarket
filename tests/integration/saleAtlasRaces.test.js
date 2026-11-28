import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';

import { createServices } from '../../src/services/index.js';
import { createInventoryService } from '../../src/services/inventoryService.js';
import { ensureCounter } from '../../src/services/counterService.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { BusinessSettingsModel, BUSINESS_SETTINGS_ID } from '../../src/models/businessSettings.model.js';
import { CounterModel } from '../../src/models/counter.model.js';
import { SaleModel } from '../../src/models/sale.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../../src/models/idempotencyRecord.model.js';
import { issueRevisionToken } from '../../src/utils/revisionToken.js';
import {
  connectSaleAtlasDb,
  disconnectTestDb,
  resetSaleAtlasData,
  salesAtlasEnabled
} from '../helpers/saleAtlasTestDb.js';

const JWT_SECRET = 'test-secret-for-06-sales-atlas-32-caracteres';
const SELLER = '507f1f77bcf86cd799439088';
const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const REPLAY_RACE_KEY = 'atlas-replay-after-race';
const INJECTED_RACE_KEY = 'atlas-replay-after-injected-write-conflict';
const REPLAY_TOKEN_TTL_MS = 1800;
const injectedVictim = new AsyncLocalStorage();

/** Causas legítimas y distinguibles de un 409; nunca se tratan como equivalentes. */
const CONFLICT_CAUSES = {
  stale: 'preview obsoleto',
  keyPayload: 'La Idempotency-Key ya fue usada con una carga distinta',
  writeConflict: 'Conflicto de concurrencia',
  stockUpdate: 'Conflicto de concurrencia al actualizar stock',
  version: 'La versión indicada no coincide',
  settings: 'configuración del comercio no disponible',
  alreadyCancelled: 'La venta ya fue cancelada'
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function injectedWriteConflict() {
  const error = new Error('WriteConflict inyectado por I6 en una sola solicitud');
  error.code = 112;
  error.codeName = 'WriteConflict';
  error.errorLabels = ['TransientTransactionError'];
  return error;
}

/** Barrera con vencimiento: ambas transacciones leen antes de escribir. */
function barrier(size, timeoutMs = 5000) {
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(release, timeoutMs);
  timer.unref?.();
  let arrived = 0;
  return async function arrive() {
    arrived += 1;
    if (arrived >= size) {
      clearTimeout(timer);
      release();
    }
    await ready;
  };
}

function productData(id, barcode, stock = 20) {
  return {
    _id: id,
    name: `Producto ${barcode}`,
    description: '',
    barcode,
    categoryId: null,
    suppliers: [],
    primarySupplier: null,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1000,
    stock,
    minStock: 0,
    isActive: true,
    version: 1,
    priceRevision: 1,
    stockRevision: 0
  };
}

async function seed({ ids = [A, B], stock = 20 } = {}) {
  const category = await CategoryModel.create({ name: 'Categoría Atlas 06', isActive: true });
  const supplier = await SupplierModel.create({ businessName: 'Proveedor Atlas 06', isActive: true });
  await ProductModel.create(
    ids.map((id, index) => ({
      ...productData(id, `ATLAS-${index + 1}`, stock),
      categoryId: category._id,
      suppliers: [supplier._id],
      primarySupplier: supplier._id
    }))
  );
  await BusinessSettingsModel.create({
    _id: BUSINESS_SETTINGS_ID,
    name: 'MiniMarket Atlas',
    address: 'Av. Prueba 1',
    phone: '555-0000'
  });
  await ensureCounter(CounterModel);
  return { category, supplier };
}

function makeServices() {
  return createServices({ connection: mongoose.connection, jwtSecret: JWT_SECRET });
}

function previewFor(services, productId, quantity = 1) {
  return services.salePreviewService.preview({
    items: [{ productId, quantity }],
    discount: { type: 'fixed', value: 0 },
    paymentMethod: 'cash',
    acceptsNegativeStock: false,
    userId: SELLER
  });
}

async function tokenFor(services, productId, quantity = 1) {
  const result = await previewFor(services, productId, quantity);
  return result.revisionToken;
}

/** Misma carga firmada, TTL corto: válido al confirmar y vencido al hacer replay. */
function shortLivedTokenFrom(token, ttlMs) {
  const [payloadSegment] = token.split('.');
  const payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'));
  return issueRevisionToken({
    jwtSecret: JWT_SECRET,
    now: Date.now(),
    ttlMs,
    payload: {
      sub: payload.sub,
      items: payload.items,
      discount: payload.discount,
      paymentMethod: payload.paymentMethod,
      acceptsNegativeStock: payload.acceptsNegativeStock,
      previewFingerprint: payload.previewFingerprint
    }
  });
}

function confirm(services, { productId = A, quantity = 1, key, token } = {}) {
  return services.saleConfirmationService.confirm({
    dto: {
      items: [{ productId, quantity }],
      discount: { type: 'fixed', value: 0 },
      paymentMethod: 'cash',
      acceptsNegativeStock: false,
      revisionToken: token
    },
    idempotencyKey: key,
    userId: SELLER
  });
}

function statusOf(result) {
  if (result.status === 'rejected') return result.reason?.status;
  return Number.isInteger(result.value?.status) ? result.value.status : 200;
}

/** Resultado, causa y datos de la operación; sin tokens ni secretos. */
function outcomeOf(result) {
  if (result.status === 'rejected') {
    const error = result.reason;
    return {
      status: statusOf(result),
      source: 'rechazo',
      code: error?.code,
      message: error?.message,
      details: error?.details?.map((detail) => detail.field)
    };
  }
  return {
    status: statusOf(result),
    source: 'resolución',
    replayed: Boolean(result.value?.replayed),
    saleNumber: result.value?.body?.saleNumber
  };
}

function assertOutcome(result, { allowed, messages = [], label }) {
  const outcome = outcomeOf(result);
  assert.ok(
    allowed.includes(outcome.status),
    `${label}: status ${outcome.status} no permitido (${JSON.stringify(outcome)})`
  );
  if (outcome.status === 409) {
    assert.equal(outcome.code, 'CONFLICT', `${label}: 409 sin código CONFLICT`);
    assert.ok(
      messages.includes(outcome.message),
      `${label}: 409 por causa no prevista "${outcome.message}". Causas permitidas: ${messages.join(' | ')}`
    );
  }
  return outcome;
}

/** Estado observable después de cada carrera: Sale, Counter, stock, movimientos e idempotencia. */
async function stateEvidence(productIds = [A, B]) {
  const [sales, counter, products, movements, records] = await Promise.all([
    SaleModel.find({}).lean(),
    CounterModel.findOne({ key: 'saleNumber' }).lean(),
    ProductModel.find({ _id: { $in: productIds } }).lean(),
    StockMovementModel.find({}).lean(),
    IdempotencyRecordModel.find({}).lean()
  ]);
  return {
    sales: sales.map((sale) => ({
      id: String(sale._id),
      saleNumber: sale.saleNumber,
      status: sale.status
    })),
    counter: counter ? { key: counter.key, sequence: counter.sequence } : null,
    stock: products
      .map((product) => ({
        id: String(product._id),
        stock: product.stock,
        stockRevision: product.stockRevision
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    movements: {
      total: movements.length,
      byType: movements.reduce((counts, movement) => {
        counts[movement.type] = (counts[movement.type] ?? 0) + 1;
        return counts;
      }, {}),
      origins: [...new Set(movements.map((movement) => String(movement.originRef)))]
    },
    idempotency: {
      total: records.length,
      scopes: [...new Set(records.map((record) => record.scope))],
      withResult: records.filter((record) => record.resultStatus !== undefined).length
    }
  };
}

if (!salesAtlasEnabled()) {
  test('carreras Atlas de ventas omitidas: requiere SALES_ATLAS_TESTS=1 y MONGODB_URI', { skip: true }, () => {});
} else {
  describe('06-ventas I5.8/I6: carreras reales y trazabilidad en base Atlas aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectSaleAtlasDb();
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) await disconnectTestDb();
    });

    beforeEach(async () => {
      await resetSaleAtlasData();
    });

    test('I5.8: inicialización concurrente del Counter deja un solo documento', async (t) => {
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => ensureCounter(CounterModel))
      );
      assert.ok(results.every((result) => result.status === 'fulfilled'), JSON.stringify(results));
      assert.equal(await CounterModel.countDocuments({ key: 'saleNumber' }), 1);
      const counter = await CounterModel.findOne({ key: 'saleNumber' }).lean();
      assert.equal(counter.sequence, 0);
      t.diagnostic(
        JSON.stringify({
          carrera: 'inicialización de Counter',
          resultados: results.map((result) => result.status),
          counter: { key: counter.key, sequence: counter.sequence },
          observacion: 'sin Sale, stock, movimientos ni IdempotencyRecord'
        })
      );
    });

    test('I5.8: N ventas concurrentes obtienen números únicos y un movimiento por producto', async (t) => {
      const ids = [
        '507f1f77bcf86cd799439011',
        '507f1f77bcf86cd799439012',
        '507f1f77bcf86cd799439013',
        '507f1f77bcf86cd799439014',
        '507f1f77bcf86cd799439015'
      ];
      await seed({ ids });
      const services = makeServices();
      const tokens = await Promise.all(ids.map((id) => tokenFor(services, id)));
      const results = await Promise.allSettled(
        ids.map((id, index) =>
          confirm(services, { productId: id, key: `atlas-unique-${index}`, token: tokens[index] })
        )
      );

      // Bajo contención real en Counter, un WriteConflict agotado puede dar 409;
      // aquí no hay cambios de precio/stock, así que "preview obsoleto" sería un defecto.
      const outcomes = results.map((result) =>
        assertOutcome(result, {
          allowed: [201, 409],
          messages: [CONFLICT_CAUSES.writeConflict],
          label: 'N ventas concurrentes'
        })
      );
      const confirmedCount = outcomes.filter((outcome) => outcome.status === 201).length;
      assert.ok(confirmedCount >= 1, 'al menos una venta debe confirmarse');
      const state = await stateEvidence(ids);
      assert.equal(state.sales.length, confirmedCount);
      assert.equal(new Set(state.sales.map((sale) => sale.saleNumber)).size, confirmedCount);
      assert.equal(state.counter.sequence, confirmedCount);
      assert.equal(state.idempotency.total, confirmedCount);
      assert.equal(state.idempotency.withResult, confirmedCount);
      assert.equal(state.movements.byType.sale ?? 0, confirmedCount);
      const confirmedIds = new Set(
        ids.filter((id, index) => outcomes[index].status === 201)
      );
      assert.ok(
        state.stock.every((item) => {
          const confirmed = confirmedIds.has(item.id);
          return item.stock === (confirmed ? 19 : 20) && item.stockRevision === (confirmed ? 1 : 0);
        }),
        'solo los productos confirmados descuentan stock e incrementan stockRevision'
      );
      t.diagnostic(
        JSON.stringify({
          carrera: 'N ventas con claves distintas',
          resultados: outcomes,
          estado: state,
          efectosParciales: false
        })
      );
    });

    test('I5.8: misma clave en carrera y misma clave con payload distinto', async (t) => {
      await seed();
      const services = makeServices();
      const token = await tokenFor(services, A, 2);
      const run = () => confirm(services, { productId: A, quantity: 2, key: 'atlas-same-key', token });
      const firstRace = await Promise.allSettled([run(), run()]);

      // Con la misma clave y huella, el 409 solo puede ser WriteConflict agotado.
      const outcomes = firstRace.map((result) =>
        assertOutcome(result, {
          allowed: [201, 409],
          messages: [CONFLICT_CAUSES.writeConflict],
          label: 'misma clave en carrera'
        })
      );
      const winners = firstRace.filter((result) => result.status === 'fulfilled' && result.value.status === 201);
      assert.ok(winners.length >= 1, 'al menos una operación debe quedar confirmada');
      if (winners.length === 2) {
        assert.equal(
          new Set(winners.map((winner) => winner.value.replayed)).size,
          2,
          'una crea y la otra recupera por idempotencia'
        );
        assert.deepEqual(winners[0].value.body, winners[1].value.body);
        assert.equal(winners[0].value.status, winners[1].value.status);
      }
      const state = await stateEvidence();
      assert.equal(state.sales.length, 1);
      assert.equal(state.idempotency.total, 1);
      assert.equal(state.idempotency.withResult, 1);
      assert.equal(state.movements.byType.sale ?? 0, 1);
      assert.equal(state.counter.sequence, 1);

      const otherToken = await tokenFor(services, A, 3);
      await assert.rejects(
        confirm(services, { productId: A, quantity: 3, key: 'atlas-same-key', token: otherToken }),
        (error) =>
          error.status === 409 &&
          error.code === 'CONFLICT' &&
          error.message === CONFLICT_CAUSES.keyPayload
      );
      const afterKeyConflict = await stateEvidence();
      assert.deepEqual(afterKeyConflict, state, 'el conflicto por otra carga no cambia el estado');
      t.diagnostic(
        JSON.stringify({
          carrera: 'misma clave, payload idéntico',
          resultados: outcomes,
          conflictoPosterior: { status: 409, causa: CONFLICT_CAUSES.keyPayload },
          estado: afterKeyConflict,
          efectosParciales: false
        })
      );
    });

    test('I6: replay posterior a una carrera con conflicto recupera el original con token vencido', async (t) => {
      await seed({ ids: [A] });
      const services = makeServices();
      const preview = await previewFor(services, A, 2);
      const token = shortLivedTokenFrom(preview.revisionToken, REPLAY_TOKEN_TTL_MS);
      const run = () => confirm(services, { productId: A, quantity: 2, key: REPLAY_RACE_KEY, token });
      const race = await Promise.allSettled([run(), run()]);

      // El 409 temporal permitido es WriteConflict agotado: no hay cambios
      // comerciales que justifiquen "preview obsoleto".
      const outcomes = race.map((result) =>
        assertOutcome(result, {
          allowed: [201, 409],
          messages: [CONFLICT_CAUSES.writeConflict],
          label: 'replay posterior a carrera'
        })
      );
      const winner = race.find((result) => result.status === 'fulfilled' && result.value.status === 201);
      assert.ok(winner, 'al menos una solicitud debe quedar confirmada');
      const state = await stateEvidence([A]);
      assert.equal(state.sales.length, 1);
      assert.equal(state.counter.sequence, 1);
      assert.equal(state.idempotency.total, 1);
      assert.equal(state.idempotency.withResult, 1);
      assert.equal(state.movements.byType.sale ?? 0, 1);
      assert.ok(state.stock.every((item) => item.stock === 18 && item.stockRevision === 1));

      await sleep(REPLAY_TOKEN_TTL_MS + 250);
      // Prueba de que el token ya venció: una operación nueva con clave distinta
      // responde "preview obsoleto" y no escribe.
      await assert.rejects(
        confirm(services, { productId: A, quantity: 2, key: 'atlas-expired-after-race', token }),
        (error) => error.status === 409 && error.message === CONFLICT_CAUSES.stale
      );

      const replay = await confirm(services, { productId: A, quantity: 2, key: REPLAY_RACE_KEY, token });
      assert.equal(replay.replayed, true);
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.body, winner.value.body);
      assert.deepEqual(await stateEvidence([A]), state, 'el replay no agrega efectos');
      t.diagnostic(
        JSON.stringify({
          carrera: 'misma clave con token de TTL corto',
          resultados: outcomes,
          conflictosTemporales: outcomes.filter((outcome) => outcome.status === 409),
          tokenVencidoVerificado: true,
          replay: { status: replay.status, replayed: replay.replayed, bodyIgual: true },
          estado: state,
          efectosParciales: false
        })
      );
    });

    test('I6 inyectado: WriteConflict agotado en una solicitud y replay posterior con token vencido', async (t) => {
      await seed({ ids: [A] });
      const services = makeServices();
      const preview = await previewFor(services, A, 2);
      const token = shortLivedTokenFrom(preview.revisionToken, REPLAY_TOKEN_TTL_MS);
      const originalFindOne = IdempotencyRecordModel.findOne;
      const originalCreate = IdempotencyRecordModel.create;
      const arriveAtRead = barrier(2);
      let gatedReads = 0;

      // Ambas leen idempotencia antes de que cualquiera confirme, para que la
      // víctima no se convierta en un simple replay de la operación ganadora.
      IdempotencyRecordModel.findOne = function gatedFindOne(...args) {
        const model = this;
        if (gatedReads >= 2) return originalFindOne.apply(model, args);
        gatedReads += 1;
        return {
          session() {
            return this;
          },
          async then(resolve, reject) {
            try {
              await arriveAtRead();
              const query = originalFindOne.apply(model, args);
              return Promise.resolve(query).then(resolve, reject);
            } catch (error) {
              reject(error);
              return undefined;
            }
          }
        };
      };

      // Solo la solicitud etiquetada como víctima recibe WriteConflict al
      // reclamar la clave. Es una inyección de prueba, no un fallo natural.
      IdempotencyRecordModel.create = function withInjectedConflict(...args) {
        if (injectedVictim.getStore() === true) throw injectedWriteConflict();
        return originalCreate.apply(this, args);
      };

      let race;
      try {
        race = await Promise.allSettled([
          injectedVictim.run(true, () =>
            confirm(services, { productId: A, quantity: 2, key: INJECTED_RACE_KEY, token })
          ),
          injectedVictim.run(false, () =>
            confirm(services, { productId: A, quantity: 2, key: INJECTED_RACE_KEY, token })
          )
        ]);
      } finally {
        IdempotencyRecordModel.findOne = originalFindOne;
        IdempotencyRecordModel.create = originalCreate;
      }

      const outcomes = race.map((result) =>
        assertOutcome(result, {
          allowed: [201, 409],
          messages: [CONFLICT_CAUSES.writeConflict],
          label: 'WriteConflict inyectado'
        })
      );
      assert.deepEqual(
        outcomes.map((outcome) => outcome.status).sort(),
        [201, 409],
        JSON.stringify(outcomes)
      );
      const winner = race.find((result) => result.status === 'fulfilled' && result.value.status === 201);
      assert.ok(winner, 'la solicitud no inyectada debe confirmar');
      const state = await stateEvidence([A]);
      assert.equal(state.sales.length, 1);
      assert.equal(state.counter.sequence, 1);
      assert.equal(state.idempotency.total, 1);
      assert.equal(state.movements.byType.sale ?? 0, 1);
      assert.equal(state.stock[0].stock, 18);
      assert.equal(state.stock[0].stockRevision, 1);

      await sleep(REPLAY_TOKEN_TTL_MS + 250);
      await assert.rejects(
        confirm(services, { productId: A, quantity: 2, key: 'atlas-expired-injected', token }),
        (error) => error.status === 409 && error.message === CONFLICT_CAUSES.stale
      );
      const replay = await confirm(services, { productId: A, quantity: 2, key: INJECTED_RACE_KEY, token });
      assert.equal(replay.replayed, true);
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.body, winner.value.body);
      assert.deepEqual(await stateEvidence([A]), state, 'el replay no agrega efectos');
      t.diagnostic(
        JSON.stringify({
          carrera: 'WriteConflict inyectado en una solicitud',
          resultados: outcomes,
          conflictoTemporal: outcomes.find((outcome) => outcome.status === 409),
          tokenVencidoVerificado: true,
          replay: { status: replay.status, replayed: replay.replayed, bodyIgual: true },
          estado: state,
          efectosParciales: false,
          origen: 'simulado por inyección, no fallo natural de Atlas'
        })
      );
    });

    test('I5.8: venta frente a ajuste de stock sin efectos parciales', async (t) => {
      await seed({ ids: [A], stock: 20 });
      const services = makeServices();
      const token = await tokenFor(services, A, 3);
      const arrive = barrier(2);
      const originalFindOneAndUpdate = ProductModel.findOneAndUpdate;

      ProductModel.findOneAndUpdate = function gated(...args) {
        const [filter, update, options] = args;
        if (options?.session && update?.$inc) {
          return {
            async then(resolve, reject) {
              try {
                await arrive();
                const query = originalFindOneAndUpdate.apply(ProductModel, args);
                return Promise.resolve(query).then(resolve, reject);
              } catch (error) {
                reject(error);
                return undefined;
              }
            }
          };
        }
        return originalFindOneAndUpdate.apply(this, args);
      };

      let results;
      try {
        results = await Promise.allSettled([
          confirm(services, { productId: A, quantity: 3, key: 'atlas-vs-adjustment', token }),
          createInventoryService({
            ProductModel,
            StockMovementModel,
            IdempotencyRecordModel,
            connection: mongoose.connection
          }).registerAdjustment({
            productId: A,
            quantityChange: 2,
            reason: 'Ajuste en carrera',
            userId: SELLER,
            idempotencyKey: 'atlas-adjustment-1'
          })
        ]);
      } finally {
        ProductModel.findOneAndUpdate = originalFindOneAndUpdate;
      }

      // La venta puede perder por revisión de stock cambiada (409 comercial)
      // o por WriteConflict; el ajuste solo por WriteConflict/incoherencia.
      const saleOutcome = assertOutcome(results[0], {
        allowed: [201, 409],
        messages: [CONFLICT_CAUSES.stale, CONFLICT_CAUSES.writeConflict, CONFLICT_CAUSES.stockUpdate],
        label: 'venta frente a ajuste'
      });
      const adjustmentOutcome = assertOutcome(results[1], {
        allowed: [201, 409],
        messages: [CONFLICT_CAUSES.writeConflict, CONFLICT_CAUSES.stockUpdate],
        label: 'ajuste en carrera'
      });
      const state = await stateEvidence([A]);
      const saleMovements = state.movements.byType.sale ?? 0;
      const adjustmentMovements = state.movements.byType.adjustment ?? 0;
      assert.equal(saleMovements, saleOutcome.status === 201 ? 1 : 0);
      assert.equal(adjustmentMovements, adjustmentOutcome.status === 201 ? 1 : 0);
      assert.equal(state.stock[0].stock, 20 - 3 * saleMovements + 2 * adjustmentMovements);
      assert.equal(state.stock[0].stockRevision, saleMovements + adjustmentMovements);
      assert.equal(
        await IdempotencyRecordModel.countDocuments({ scope: `sales.confirm:${SELLER}` }),
        saleMovements
      );
      assert.equal(
        await IdempotencyRecordModel.countDocuments({ scope: `inventory.adjustment:${SELLER}` }),
        adjustmentMovements
      );
      t.diagnostic(
        JSON.stringify({
          carrera: 'venta frente a ajuste de stock',
          resultados: [saleOutcome, adjustmentOutcome],
          estado: state,
          efectosParciales: false
        })
      );
    });

    test('I5.8: venta frente a edición de precio sin venta parcial', async (t) => {
      await seed({ ids: [A], stock: 20 });
      const services = makeServices();
      const token = await tokenFor(services, A, 1);
      const results = await Promise.allSettled([
        confirm(services, { productId: A, quantity: 1, key: 'atlas-vs-price', token }),
        services.productService.update(A, { expectedVersion: 1, salePriceCents: 1500 })
      ]);

      const saleOutcome = assertOutcome(results[0], {
        allowed: [201, 409],
        messages: [CONFLICT_CAUSES.stale, CONFLICT_CAUSES.writeConflict],
        label: 'venta frente a precio'
      });
      const updateOutcome = assertOutcome(results[1], {
        allowed: [200, 409],
        messages: [CONFLICT_CAUSES.version, CONFLICT_CAUSES.writeConflict],
        label: 'edición de precio'
      });
      const state = await stateEvidence([A]);
      const sales = state.sales.length;
      assert.equal(sales, saleOutcome.status === 201 ? 1 : 0);
      assert.equal(state.movements.byType.sale ?? 0, sales);
      assert.equal(state.idempotency.total, sales);
      const product = await ProductModel.findById(A).lean();
      assert.equal(product.stock, 20 - sales);
      assert.equal(product.stockRevision, 0, 'el precio no cambia la revisión de stock');
      assert.equal(product.priceRevision, updateOutcome.status === 200 ? 2 : 1);
      t.diagnostic(
        JSON.stringify({
          carrera: 'venta frente a edición de precio',
          resultados: [saleOutcome, updateOutcome],
          estado: state,
          precioRevision: product.priceRevision,
          efectosParciales: false
        })
      );
    });

    test('I5.8/R10-S03: dos cancelaciones concurrentes reponen una sola vez', async (t) => {
      await seed({ ids: [A], stock: 20 });
      const services = makeServices();
      const token = await tokenFor(services, A, 4);
      const sale = await confirm(services, { productId: A, quantity: 4, key: 'atlas-cancel-seed', token });
      assert.equal(sale.status, 201);
      const before = await ProductModel.findById(A).lean();

      const results = await Promise.allSettled([
        services.saleCancellationService.cancel({
          saleId: sale.body.id,
          reason: 'Carrera uno',
          userId: SELLER,
          role: 'seller'
        }),
        services.saleCancellationService.cancel({
          saleId: sale.body.id,
          reason: 'Carrera dos',
          userId: SELLER,
          role: 'admin'
        })
      ]);

      const outcomes = results.map((result) =>
        assertOutcome(result, {
          allowed: [200, 409],
          messages: [CONFLICT_CAUSES.alreadyCancelled, CONFLICT_CAUSES.writeConflict],
          label: 'cancelaciones concurrentes'
        })
      );
      assert.deepEqual(
        outcomes.map((outcome) => outcome.status).sort(),
        [200, 409],
        JSON.stringify(outcomes)
      );
      const state = await stateEvidence([A]);
      assert.equal(state.stock[0].stock, before.stock + 4);
      assert.equal(state.stock[0].stockRevision, before.stockRevision + 1);
      assert.equal(state.movements.byType.saleCancellation ?? 0, 1);
      assert.equal(state.sales[0].status, 'cancelled');
      assert.equal(state.idempotency.total, 1, 'la cancelación no crea IdempotencyRecord');
      t.diagnostic(
        JSON.stringify({
          carrera: 'dos cancelaciones concurrentes',
          resultados: outcomes,
          estado: state,
          efectosParciales: false
        })
      );
    });
  });
}
