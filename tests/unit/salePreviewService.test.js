import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { TEST_JWT_SECRET } from '../helpers/buildAuthApp.js';
import { createSalePreviewService } from '../../src/services/salePreviewService.js';
import { validateSalePreviewRequest } from '../../src/validators/sale.validator.js';
import { canonicalizeJsonValue } from '../../src/utils/inventoryIdempotency.js';
import { buildSalesPreviewFingerprint } from '../../src/utils/salesFingerprint.js';
import {
  derivePreviewKey,
  SALES_PREVIEW_TTL_MS,
  verifyRevisionToken
} from '../../src/utils/revisionToken.js';

const A = '507f1f77bcf86cd799439011';
const B = '507f1f77bcf86cd799439012';
const MISSING = '507f1f77bcf86cd799439099';
const USER_ID = '507f1f77bcf86cd7994390aa';
const WRITE_METHODS = [
  'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate',
  'findByIdAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete',
  'deleteOne', 'deleteMany', 'bulkWrite', 'save'
];

function product(id, overrides = {}) {
  return {
    _id: id,
    name: `Producto ${id.slice(-3)}`,
    barcode: `BC-${id.slice(-3)}`,
    isActive: true,
    salePriceCents: 1000,
    stock: 8,
    priceRevision: 0,
    stockRevision: 0,
    ...overrides
  };
}

function serviceFor(products, overrides = {}) {
  const readFilters = [];
  const writeCalls = [];
  const ProductModel = {
    find(filter) {
      readFilters.push(filter);
      return products;
    }
  };
  for (const method of WRITE_METHODS) {
    ProductModel[method] = () => {
      writeCalls.push(method);
      throw new Error(`No se debe llamar ${method} en el preview`);
    };
  }

  const service = createSalePreviewService({
    ProductModel,
    jwtSecret: TEST_JWT_SECRET,
    now: 1700000000000,
    ...overrides
  });
  return { service, ProductModel, readFilters, writeCalls };
}

function dto(overrides = {}) {
  return validateSalePreviewRequest({
    items: [
      { productId: B, quantity: 5 },
      { productId: A, quantity: 3 }
    ],
    discount: { type: 'percentage', value: 10 },
    paymentMethod: 'cash',
    acceptsNegativeStock: true,
    ...overrides
  });
}

function payloadOf(token) {
  const encoded = token.split('.')[0];
  return { encoded, payload: JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) };
}

async function capture(promise) {
  try {
    return { result: await promise };
  } catch (error) {
    return { error };
  }
}

test('preview multiproducto: orden canónico, desglose, déficit y token vinculado (R02)', async () => {
  const products = [
    product(B, { salePriceCents: 500, stock: 2, priceRevision: 3, stockRevision: 4 }),
    product(A, { salePriceCents: 1200, stock: 8, priceRevision: 1, stockRevision: 2 })
  ];
  const { service, readFilters, writeCalls } = serviceFor(products);
  const input = dto();

  const result = await service.preview({ ...input, userId: USER_ID });

  assert.deepEqual(result.items.map((item) => item.productId), [A, B]);
  assert.deepEqual(readFilters, [{ _id: { $in: [A, B] } }]);
  assert.equal(result.subtotalCents, 6100);
  assert.deepEqual(result.discount, { type: 'percentage', value: 10, amountCents: 610 });
  assert.equal(result.totalCents, 5490);
  assert.deepEqual(result.items[0], {
    productId: A,
    name: product(A).name,
    barcode: product(A).barcode,
    quantity: 3,
    unitPriceCents: 1200,
    subtotalCents: 3600,
    stockActual: 8,
    stockResultante: 5,
    deficitFinal: 0,
    deficitInicial: 0,
    incrementoDeficit: 0,
    requiereAceptacionNegativo: false
  });
  assert.equal(result.items[1].deficitFinal, 3);
  assert.equal(result.items[1].deficitInicial, 0);
  assert.equal(result.items[1].incrementoDeficit, 3);
  assert.equal(result.items[1].requiereAceptacionNegativo, true);

  const publicJson = JSON.stringify(result);
  for (const hidden of ['priceRevision', 'stockRevision', 'acceptsNegativeStock']) {
    assert.equal(publicJson.includes(hidden), false, `la respuesta no debe publicar ${hidden}`);
  }

  const token = result.revisionToken;
  assert.equal(token.split('.').length, 3);
  const verified = verifyRevisionToken(token, { jwtSecret: TEST_JWT_SECRET, subject: USER_ID, now: 1700000000000 });
  assert.ok(verified, 'el token debe verificar round-trip');
  assert.equal(verified.v, 1);
  assert.equal(verified.op, 'sales.preview');
  assert.equal(verified.sub, USER_ID);
  assert.equal(verified.iat, 1700000000000);
  assert.equal(verified.exp, 1700000000000 + SALES_PREVIEW_TTL_MS);
  assert.equal(verified.discount.type, 'percentage');
  assert.equal(verified.paymentMethod, 'cash');
  assert.equal(verified.acceptsNegativeStock, true);

  const { encoded, payload } = payloadOf(token);
  assert.equal(canonicalizeJsonValue(payload), Buffer.from(encoded, 'base64url').toString('utf8'));
  assert.deepEqual(payload.items, [
    {
      productId: A, quantity: 3, unitPriceCents: 1200,
      priceRevision: 1, stockRevision: 2, deficitFinal: 0
    },
    {
      productId: B, quantity: 5, unitPriceCents: 500,
      priceRevision: 3, stockRevision: 4, deficitFinal: 3
    }
  ]);
  for (const item of payload.items) {
    assert.equal(item.deficitInicial, undefined);
    assert.equal(item.incrementoDeficit, undefined);
  }
  assert.equal(
    verified.previewFingerprint,
    buildSalesPreviewFingerprint(input).requestFingerprint
  );

  const [payloadSegment, expSegment] = token.split('.');
  const expectedSignature = createHmac('sha256', derivePreviewKey(TEST_JWT_SECRET))
    .update(`${payloadSegment}.${expSegment}`)
    .digest('hex');
  assert.equal(token.split('.')[2], expectedSignature);

  const tampered = `${payloadSegment}.${expSegment}.${expectedSignature.slice(0, 63)}0`;
  assert.equal(verifyRevisionToken(tampered, { jwtSecret: TEST_JWT_SECRET, subject: USER_ID, now: 1700000000000 }), null);
  assert.deepEqual(writeCalls, []);
});

test('aceptación explícita: se exige con negativo y se rechaza sin negativo (D14)', async () => {
  const negative = serviceFor([product(A, { stock: 2 })]);
  const withoutAcceptance = await capture(
    negative.service.preview({
      ...dto({ items: [{ productId: A, quantity: 5 }], acceptsNegativeStock: false }),
      userId: USER_ID
    })
  );
  assert.equal(withoutAcceptance.error?.status, 400);
  assert.equal(withoutAcceptance.error?.code, 'VALIDATION_ERROR');
  assert.ok(withoutAcceptance.error.details.some((detail) => detail.field === 'acceptsNegativeStock'));

  const positive = serviceFor([product(A, { stock: 8 })]);
  const unnecessary = await capture(
    positive.service.preview({
      ...dto({ items: [{ productId: A, quantity: 3 }], acceptsNegativeStock: true }),
      userId: USER_ID
    })
  );
  assert.equal(unnecessary.error?.status, 400);
  assert.ok(unnecessary.error.details.some((detail) => detail.field === 'acceptsNegativeStock'));

  const accepted = await positive.service.preview({
    ...dto({ items: [{ productId: A, quantity: 3 }], acceptsNegativeStock: false }),
    userId: USER_ID
  });
  const payload = payloadOf(accepted.revisionToken).payload;
  assert.equal(payload.acceptsNegativeStock, false);

  assert.deepEqual([...negative.writeCalls, ...positive.writeCalls], []);
});

test('producto inexistente e inactivo: 404/409 con detalle por índice y sin escrituras', async () => {
  const missingService = serviceFor([]);
  const missing = await capture(
    missingService.service.preview({
      ...dto({ items: [{ productId: MISSING, quantity: 1 }] }),
      userId: USER_ID
    })
  );
  assert.equal(missing.error?.status, 404);
  assert.equal(missing.error?.code, 'NOT_FOUND');
  assert.equal(missing.error.details[0].field, 'items[0].productId');

  const inactiveService = serviceFor([product(A, { isActive: false })]);
  const inactive = await capture(
    inactiveService.service.preview({
      ...dto({ items: [{ productId: A, quantity: 1 }] }),
      userId: USER_ID
    })
  );
  assert.equal(inactive.error?.status, 409);
  assert.equal(inactive.error?.code, 'CONFLICT');
  assert.equal(inactive.error?.message, 'producto no habilitado para venta');
  assert.equal(inactive.error.details[0].message, 'producto no habilitado para venta');

  assert.deepEqual([...missingService.writeCalls, ...inactiveService.writeCalls], []);
});

test('precio y stock vigentes del servidor; descuento fijo y cuatro medios de pago', async () => {
  const products = [product(A, { salePriceCents: 250, stock: 8 })];
  const { service, writeCalls } = serviceFor(products);

  for (const paymentMethod of ['cash', 'debit', 'credit', 'transfer']) {
    const result = await service.preview({
      ...dto({
        items: [{ productId: A, quantity: 4 }],
        discount: { type: 'fixed', value: 100 },
        paymentMethod,
        acceptsNegativeStock: false
      }),
      userId: USER_ID
    });
    assert.equal(result.items[0].unitPriceCents, 250);
    assert.equal(result.subtotalCents, 1000);
    assert.deepEqual(result.discount, { type: 'fixed', value: 100, amountCents: 100 });
    assert.equal(result.totalCents, 900);
    assert.equal(payloadOf(result.revisionToken).payload.paymentMethod, paymentMethod);
  }
  assert.deepEqual(writeCalls, []);
});

test('revisiones ausentes en documentos legacy se publican como cero en el token', async () => {
  const legacy = product(A);
  delete legacy.priceRevision;
  delete legacy.stockRevision;
  const { service } = serviceFor([legacy]);

  const result = await service.preview({
    ...dto({ items: [{ productId: A, quantity: 1 }], acceptsNegativeStock: false }),
    userId: USER_ID
  });
  const [item] = payloadOf(result.revisionToken).payload.items;
  assert.equal(item.priceRevision, 0);
  assert.equal(item.stockRevision, 0);
});

test('límites monetarios y desbordamiento de saldo se rechazan sin escrituras', async () => {
  const priced = serviceFor([product(A, { salePriceCents: 999999999, stock: 8 })]);
  const outOfRange = await capture(
    priced.service.preview({
      ...dto({ items: [{ productId: A, quantity: 2 }], acceptsNegativeStock: false }),
      userId: USER_ID
    })
  );
  assert.equal(outOfRange.error?.status, 400);
  assert.ok(outOfRange.error.details.some((detail) => detail.field === 'items[0].subtotalCents'));

  const discounted = serviceFor([product(A, { salePriceCents: 1000, stock: 8 })]);
  const excessiveDiscount = await capture(
    discounted.service.preview({
      ...dto({
        items: [{ productId: A, quantity: 1 }],
        discount: { type: 'fixed', value: 1001 },
        acceptsNegativeStock: false
      }),
      userId: USER_ID
    })
  );
  assert.equal(excessiveDiscount.error?.status, 400);
  assert.ok(excessiveDiscount.error.details.some((detail) => detail.field === 'discount'));

  const corrupt = serviceFor([product(A, { stock: -Number.MAX_SAFE_INTEGER })]);
  const overflow = await capture(
    corrupt.service.preview({
      ...dto({ items: [{ productId: A, quantity: 1 }], acceptsNegativeStock: true }),
      userId: USER_ID
    })
  );
  assert.equal(overflow.error?.status, 500);
  assert.equal(overflow.error?.code, 'INTERNAL_ERROR');

  assert.deepEqual([...priced.writeCalls, ...discounted.writeCalls, ...corrupt.writeCalls], []);
});

test('ADR-037: el preview conserva barcode null para productos sin código', async () => {
  const noCode = product(A, { barcode: null });
  const absent = (({ barcode, ...rest }) => rest)(product(B));
  const { service, writeCalls } = serviceFor([noCode, absent]);

  const result = await service.preview({
    ...dto({ items: [{ productId: A, quantity: 1 }, { productId: B, quantity: 2 }], acceptsNegativeStock: false }),
    userId: USER_ID
  });

  assert.equal(result.items[0].barcode, null);
  assert.equal(result.items[1].barcode, null);
  assert.equal(JSON.stringify(result).includes('"barcode":null'), true);
  assert.deepEqual(writeCalls, []);
});
