import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { ProductModel } from '../../src/models/product.model.js';
import { createProductController } from '../../src/controllers/product.controller.js';
import { createProductRouter } from '../../src/routes/product.routes.js';
import { authorize } from '../../src/middlewares/authorize.js';
import { notFound } from '../../src/middlewares/notFound.js';
import { createErrorHandler } from '../../src/middlewares/errorHandler.js';
import { createLogger } from '../../src/config/logger.js';
import {
  validateCommercialPatch,
  validateCreateProduct,
  validateStatusPatch
} from '../../src/validators/product.validator.js';
import {
  issueRevisionToken,
  tokenRevisionsMatch,
  verifyRevisionToken
} from '../../src/utils/revisionToken.js';
import { buildApp } from '../helpers/buildApp.js';
import {
  CATEGORY_ID,
  PRODUCT_ID,
  makeProductService,
  validProduct
} from '../helpers/productServiceDoubles.js';

const BASE = {
  name: 'Pan',
  barcode: 'PAN1',
  categoryId: CATEGORY_ID,
  pricingMode: 'MANUAL',
  salePriceCents: 2500
};

test('Product.priceRevision nace en 0, es seguro y queda oculto en JSON', async () => {
  const product = new ProductModel(BASE);
  assert.equal(product.priceRevision, 0);
  assert.equal(product.toJSON().priceRevision, undefined);
  assert.equal(ProductModel.schema.path('priceRevision').options.min, 0);
  assert.equal(ProductModel.schema.path('priceRevision').options.required, true);

  for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      () => new ProductModel({ ...BASE, priceRevision: value }).validate(),
      (error) => Boolean(error.errors?.priceRevision)
    );
  }
});

test('un cambio efectivo de precio incrementa priceRevision junto a version', async () => {
  const { service, ProductModel: Model } = makeProductService();
  await service.update(PRODUCT_ID, { expectedVersion: 1, salePriceCents: 2600 });

  const update = Model.calls.updates[0];
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$inc.priceRevision, 1);
  assert.equal(update.update.$set.salePriceCents, 2600);
  assert.equal('priceRevision' in update.update.$set, false);
});

test('no-op y cambio de precio que redondea al mismo centavo no incrementan priceRevision', async () => {
  const noop = makeProductService();
  await noop.service.update(PRODUCT_ID, { expectedVersion: 1, name: '  Pan  ' });
  assert.equal(noop.ProductModel.calls.updates.length, 0);

  const calculated = validProduct({
    pricingMode: 'CALCULATED',
    costPriceCents: 1,
    profitPercentage: 1,
    salePriceCents: 1,
    priceRevision: 0
  });
  const ctx = makeProductService({ product: calculated });
  await ctx.service.update(PRODUCT_ID, { expectedVersion: 1, profitPercentage: 2 });

  const update = ctx.ProductModel.calls.updates[0];
  assert.equal(update.update.$set.profitPercentage, 2);
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$inc.priceRevision, undefined);
});

test('transición de modalidad incrementa solo si el precio final cambia', async () => {
  const calculated = validProduct({
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20,
    salePriceCents: 1200,
    priceRevision: 0
  });
  const toManual = makeProductService({ product: calculated });
  await toManual.service.update(PRODUCT_ID, {
    expectedVersion: 1,
    pricingMode: 'MANUAL',
    salePriceCents: 1500
  });
  assert.equal(toManual.ProductModel.calls.updates[0].update.$inc.priceRevision, 1);
  assert.equal(toManual.ProductModel.calls.updates[0].update.$set.salePriceCents, 1500);

  const manual = validProduct({
    pricingMode: 'MANUAL',
    costPriceCents: 1000,
    profitPercentage: null,
    salePriceCents: 1200,
    priceRevision: 3
  });
  const toCalculated = makeProductService({ product: manual });
  await toCalculated.service.update(PRODUCT_ID, {
    expectedVersion: 1,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20
  });
  assert.equal(toCalculated.ProductModel.calls.updates[0].update.$inc.version, 1);
  assert.equal(toCalculated.ProductModel.calls.updates[0].update.$inc.priceRevision, undefined);
});

test('PATCH mixto nombre+precio hace una sola escritura con revisión única', async () => {
  const { service, ProductModel: Model } = makeProductService();
  await service.update(PRODUCT_ID, {
    expectedVersion: 1,
    name: 'Pan integral',
    salePriceCents: 2700
  });

  assert.equal(Model.calls.updates.length, 1);
  const update = Model.calls.updates[0];
  assert.equal(update.update.$set.name, 'Pan integral');
  assert.equal(update.update.$set.salePriceCents, 2700);
  assert.ok(update.update.$set.updatedAt instanceof Date);
  assert.equal(update.update.$inc.version, 1);
  assert.equal(update.update.$inc.priceRevision, 1);
});

test('documento legacy sin priceRevision: filtro con $or y $inc lo inicializa en 1', async () => {
  const legacy = validProduct();
  assert.equal('priceRevision' in legacy, false);

  const { service, ProductModel: Model } = makeProductService({ product: legacy });
  await service.update(PRODUCT_ID, { expectedVersion: 1, salePriceCents: 2600 });

  const filter = Model.calls.updates[0].filter;
  assert.equal(filter.version, 1);
  assert.deepEqual(filter.$or, [
    { priceRevision: { $exists: false } },
    { priceRevision: { $lt: Number.MAX_SAFE_INTEGER } }
  ]);
  assert.equal(Model.calls.updates[0].update.$inc.priceRevision, 1);
});

test('overflow de priceRevision responde 500 sin escrituras', async () => {
  const product = validProduct({ priceRevision: Number.MAX_SAFE_INTEGER });
  const { service, ProductModel: Model } = makeProductService({ product });

  await assert.rejects(
    () => service.update(PRODUCT_ID, { expectedVersion: 1, salePriceCents: 2600 }),
    (error) => error.status === 500 && error.code === 'INTERNAL_ERROR'
  );
  assert.equal(Model.calls.updates.length, 0);
});

test('A→B→A incrementa 0→1→2 y un token de revisión 0 deja de coincidir', async () => {
  const initial = validProduct({ priceRevision: 0, salePriceCents: 1000 });
  const ctx = makeProductService({ product: initial });

  await ctx.service.update(PRODUCT_ID, { expectedVersion: 1, salePriceCents: 1100 });
  assert.equal(ctx.ProductModel.calls.updates[0].update.$inc.priceRevision, 1);

  ctx.setProduct({ ...initial, version: 2, priceRevision: 1, salePriceCents: 1100 });
  await ctx.service.update(PRODUCT_ID, { expectedVersion: 2, salePriceCents: 1000 });
  assert.equal(ctx.ProductModel.calls.updates[1].update.$inc.priceRevision, 1);

  const token = issueRevisionToken({
    jwtSecret: 'clave-de-prueba-con-al-menos-32-caracteres',
    now: 1800000000000,
    payload: {
      sub: '507f1f77bcf86cd799439001',
      items: [{
        productId: PRODUCT_ID,
        quantity: 1,
        unitPriceCents: 1000,
        priceRevision: 0,
        stockRevision: 0,
        deficitFinal: 0
      }],
      discount: { type: 'fixed', value: 0 },
      paymentMethod: 'cash',
      acceptsNegativeStock: false,
      previewFingerprint: 'a'.repeat(64)
    }
  });
  const verified = verifyRevisionToken(token, {
    jwtSecret: 'clave-de-prueba-con-al-menos-32-caracteres',
    now: 1800000000000
  });

  assert.equal(
    tokenRevisionsMatch(verified, {
      [PRODUCT_ID]: { priceRevision: 2, stockRevision: 0 }
    }),
    false
  );
});

function buildHttpApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  const productService = {
    async create(body) {
      validateCreateProduct(body);
      return { ok: true };
    },
    async update(id, body) {
      validateCommercialPatch(body);
      return { ok: true };
    },
    async setStatus(id, body) {
      validateStatusPatch(body);
      return { ok: true };
    }
  };
  const productController = createProductController({ productService });
  const authenticate = (req, res, next) => {
    req.user = { role: 'seller' };
    next();
  };
  const csrf = (req, res, next) => next();

  app.use('/api/products', createProductRouter({ productController, authenticate, authorize, csrf }));
  app.use(notFound);
  app.use(createErrorHandler(createLogger({ level: 'silent' })));
  return app;
}

test('priceRevision se rechaza como desconocido en altas, PATCH y /status (HTTP)', async () => {
  const app = buildHttpApp();
  const createBody = {
    name: 'Pan',
    barcode: 'PAN1',
    categoryId: CATEGORY_ID,
    pricingMode: 'MANUAL',
    salePriceCents: 1000,
    profitPercentage: null,
    costPriceCents: null,
    suppliers: [],
    primarySupplier: null,
    stock: 0,
    minStock: 0,
    isActive: true
  };

  const responses = [
    await request(app).post('/api/products').send({ ...createBody, priceRevision: 1 }),
    await request(app).patch(`/api/products/${PRODUCT_ID}`).send({ expectedVersion: 1, priceRevision: 1 }),
    await request(app).patch(`/api/products/${PRODUCT_ID}/status`).send({
      expectedVersion: 1,
      isActive: false,
      priceRevision: 1
    })
  ];

  for (const response of responses) {
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(response.body.error.details));
    assert.ok(response.body.error.details.some((detail) => detail.field === 'priceRevision'));
  }
});

test('OpenAPI no publica priceRevision como propiedad', async () => {
  const response = await request(buildApp()).get('/api/docs.json');
  assert.equal(response.status, 200);
  assert.equal(JSON.stringify(response.body).includes('priceRevision'), false);
});
