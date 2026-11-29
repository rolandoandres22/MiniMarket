import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';

const response = await request(buildApp()).get('/api/docs.json');
assert.equal(response.status, 200);
const spec = response.body;
const schemas = spec.components.schemas;

const GET_SECURITY = [{ sessionCookie: [] }];
const MUTATION_SECURITY = [{ sessionCookie: [], csrfToken: [] }];

function operation(method, path) {
  const found = spec.paths[path]?.[method];
  assert.ok(found, `Falta ${method.toUpperCase()} ${path}`);
  return found;
}

function paramNames(method, path) {
  return (operation(method, path).parameters ?? []).map((parameter) => parameter.name);
}

function responseCodes(method, path) {
  return Object.keys(operation(method, path).responses)
    .map(Number)
    .sort((a, b) => a - b);
}

function declaredPropertyNames(node, found = new Set()) {
  if (!node || typeof node !== 'object') {
    return found;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      declaredPropertyNames(item, found);
    }
    return found;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const name of Object.keys(value)) {
        found.add(name);
      }
    }
    if (['properties', 'items', 'allOf', 'oneOf', 'anyOf', 'not', 'additionalProperties'].includes(key)) {
      declaredPropertyNames(value, found);
    }
  }
  return found;
}

function integerAccepts(schema, value) {
  if (schema?.type !== 'integer' || !Number.isSafeInteger(value)) {
    return false;
  }
  if (schema.minimum !== undefined && value < schema.minimum) {
    return false;
  }
  if (schema.maximum !== undefined && value > schema.maximum) {
    return false;
  }
  return true;
}

function stringAccepts(schema, value) {
  if (schema?.type !== 'string' || typeof value !== 'string') {
    return false;
  }
  const length = [...value].length;
  if (schema.minLength !== undefined && length < schema.minLength) {
    return false;
  }
  if (schema.maxLength !== undefined && length > schema.maxLength) {
    return false;
  }
  if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
    return false;
  }
  return true;
}

const productSchemas = [
  'ProductCreateCalculated',
  'ProductCreateManual',
  'CreateProductRequest',
  'ProductUpdateCalculated',
  'ProductUpdateManual',
  'ProductUpdateToCalculated',
  'ProductUpdateToManual',
  'UpdateProductRequest',
  'ProductStatusRequest',
  'ProductCalculated',
  'ProductManual',
  'Product',
  'ProductList'
];

test('GET /api/docs.json publica las siete operaciones de productos', () => {
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(spec.tags.some((tag) => tag.name === 'Productos'));

  const expected = [
    ['post', '/api/products', 'createProduct', 201],
    ['get', '/api/products', 'listProducts', 200],
    ['get', '/api/products/search', 'searchProducts', 200],
    ['get', '/api/products/barcode/{code}', 'getProductByBarcode', 200],
    ['get', '/api/products/{id}', 'getProduct', 200],
    ['patch', '/api/products/{id}', 'updateProduct', 200],
    ['patch', '/api/products/{id}/status', 'setProductStatus', 200]
  ];

  for (const [method, path, operationId, successCode] of expected) {
    const candidate = operation(method, path);
    assert.equal(candidate.operationId, operationId);
    assert.deepEqual(candidate.tags, ['Productos']);
    assert.deepEqual(
      candidate.security,
      method === 'get' ? GET_SECURITY : MUTATION_SECURITY,
      `${method} ${path}`
    );
    assert.ok(candidate.responses[successCode], `${method} ${path} -> ${successCode}`);
  }
});

test('los filtros, la búsqueda y el envelope paginado están documentados', () => {
  assert.deepEqual(paramNames('get', '/api/products'), [
    'page',
    'limit',
    'categoryId',
    'supplierId',
    'isActive'
  ]);
  assert.deepEqual(paramNames('get', '/api/products/search'), [
    'page',
    'limit',
    'categoryId',
    'supplierId',
    'isActive',
    'q'
  ]);

  const searchQuery = operation('get', '/api/products/search').parameters.find(
    (parameter) => parameter.name === 'q'
  );
  assert.equal(searchQuery.required, true);
  assert.equal(searchQuery.schema.minLength, 1);
  assert.equal(searchQuery.schema.maxLength, 100);
  assert.equal(paramNames('get', '/api/products').includes('q'), false);

  const listSchema = schemas.ProductList;
  assert.deepEqual(listSchema.required, ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.equal(listSchema.properties.items.items.$ref, '#/components/schemas/Product');

  for (const path of ['/api/products', '/api/products/search']) {
    const ok = operation('get', path).responses[200].content['application/json'];
    assert.equal(ok.schema.$ref, '#/components/schemas/ProductList');
    assert.deepEqual(ok.examples.emptyPage.value, {
      items: [],
      page: 9007199254740991,
      limit: 100,
      total: 0,
      totalPages: 0
    });
  }
});

test('profitPercentage es numérico, con dos decimales y nullable solo en MANUAL', () => {
  const calculatedNames = [
    'ProductCreateCalculated',
    'ProductUpdateCalculated',
    'ProductCalculated'
  ];
  const manualNames = ['ProductCreateManual', 'ProductUpdateManual', 'ProductManual'];

  for (const name of calculatedNames) {
    const schema = schemas[name].properties.profitPercentage;
    assert.equal(schema.type, 'number', name);
    assert.equal(schema.minimum, 0, name);
    assert.equal(schema.maximum, 1000, name);
    assert.equal(schema.multipleOf, 0.01, name);
    assert.notEqual(schema.nullable, true, name);
    assert.match(schema.description, /nunca cadena/, name);
  }

  for (const name of manualNames) {
    const schema = schemas[name].properties.profitPercentage;
    assert.equal(schema.type, 'number', name);
    assert.equal(schema.minimum, 0, name);
    assert.equal(schema.maximum, 1000, name);
    assert.equal(schema.multipleOf, 0.01, name);
    assert.equal(schema.nullable, true, name);
    assert.match(schema.description, /null en MANUAL/, name);
  }

  assert.match(calculatedNames[0] && schemas.ProductCreateCalculated.properties.profitPercentage.description, /no preserva ceros decimales finales/);
});

test('salePriceCents es entrada prohibida en CALCULATED y precio calculado en la respuesta', () => {
  const create = schemas.ProductCreateCalculated;
  assert.equal(create.properties.salePriceCents, undefined);
  assert.equal(JSON.stringify(create).includes('"salePriceCents"'), false);
  assert.deepEqual(create.required, [
    'name',
    'categoryId',
    'pricingMode',
    'costPriceCents',
    'profitPercentage'
  ]);
  assert.equal(create.properties.barcode.nullable, true);

  const response = schemas.ProductCalculated;
  assert.equal(response.properties.salePriceCents.type, 'integer');
  assert.equal(response.properties.salePriceCents.minimum, 0);
  assert.equal(response.properties.salePriceCents.maximum, 999999999);
  assert.ok(response.required.includes('salePriceCents'));
  assert.match(response.properties.salePriceCents.description, /calculado y persistido por el servidor/);
  assert.equal(integerAccepts(response.properties.salePriceCents, 1200), true);

  for (const name of ['ProductCreateManual', 'ProductUpdateManual', 'ProductManual']) {
    assert.equal(schemas[name].properties.salePriceCents.type, 'integer', name);
    assert.deepEqual(schemas[name].properties.pricingMode.enum, ['MANUAL'], name);
  }
  assert.deepEqual(schemas.ProductCreateManual.required, [
    'name',
    'categoryId',
    'pricingMode',
    'salePriceCents'
  ]);
  assert.equal(schemas.ProductCreateManual.properties.barcode.nullable, true);
});

test('PATCH documenta recálculo, edición ordinaria y transiciones sin campos rechazados', () => {
  assert.deepEqual(
    schemas.UpdateProductRequest.anyOf.map((branch) => branch.$ref),
    [
      '#/components/schemas/ProductUpdateCalculated',
      '#/components/schemas/ProductUpdateManual',
      '#/components/schemas/ProductUpdateToCalculated',
      '#/components/schemas/ProductUpdateToManual'
    ]
  );

  const schemasByMode = {
    ProductUpdateCalculated: schemas.ProductUpdateCalculated,
    ProductUpdateManual: schemas.ProductUpdateManual,
    ProductUpdateToCalculated: schemas.ProductUpdateToCalculated,
    ProductUpdateToManual: schemas.ProductUpdateToManual
  };

  for (const [name, schema] of Object.entries(schemasByMode)) {
    assert.equal(schema.additionalProperties, false, name);
    assert.ok(schema.required.includes('expectedVersion'), name);
    assert.equal(schema.properties.stock, undefined, name);
    assert.equal(schema.properties.isActive, undefined, name);
  }

  assert.deepEqual(schemas.ProductUpdateCalculated.required, ['expectedVersion']);
  assert.equal(schemas.ProductUpdateCalculated.properties.salePriceCents, undefined);
  assert.equal(JSON.stringify(schemas.ProductUpdateCalculated).includes('"salePriceCents"'), false);
  assert.deepEqual(schemas.ProductUpdateCalculated.properties.pricingMode.enum, ['CALCULATED']);
  assert.equal(integerAccepts(schemas.ProductUpdateCalculated.properties.costPriceCents, 1500), true);

  assert.deepEqual(schemas.ProductUpdateManual.required, ['expectedVersion']);
  assert.deepEqual(schemas.ProductUpdateManual.properties.pricingMode.enum, ['MANUAL']);
  assert.equal(schemas.ProductUpdateManual.properties.salePriceCents.type, 'integer');

  assert.deepEqual(schemas.ProductUpdateToCalculated.required, [
    'expectedVersion',
    'pricingMode',
    'costPriceCents',
    'profitPercentage'
  ]);
  assert.equal(schemas.ProductUpdateToCalculated.properties.salePriceCents, undefined);
  assert.equal(JSON.stringify(schemas.ProductUpdateToCalculated).includes('"salePriceCents"'), false);
  assert.deepEqual(schemas.ProductUpdateToCalculated.properties.pricingMode.enum, ['CALCULATED']);

  assert.deepEqual(schemas.ProductUpdateToManual.required, [
    'expectedVersion',
    'pricingMode',
    'salePriceCents'
  ]);
  assert.deepEqual(schemas.ProductUpdateToManual.properties.pricingMode.enum, ['MANUAL']);
  assert.equal(schemas.ProductUpdateToManual.properties.profitPercentage.nullable, true);
});

test('stock de alta acotado y stock persistido sin límites inventados', () => {
  for (const name of ['ProductCreateCalculated', 'ProductCreateManual']) {
    const stock = schemas[name].properties.stock;
    assert.equal(integerAccepts(stock, 0), true, name);
    assert.equal(integerAccepts(stock, 999999999), true, name);
    assert.equal(integerAccepts(stock, -1), false, name);
    assert.equal(integerAccepts(stock, 1000000000), false, name);
    assert.equal(stock.default, 0, name);
  }

  for (const name of ['ProductCalculated', 'ProductManual']) {
    const stock = schemas[name].properties.stock;
    assert.equal(stock.type, 'integer', name);
    assert.equal(stock.minimum, undefined, name);
    assert.equal(stock.maximum, undefined, name);
    assert.equal(integerAccepts(stock, -1), true, name);
  }

  const respuestaConceptual = { pricingMode: 'CALCULATED', stock: -1, salePriceCents: 1200 };
  assert.equal(integerAccepts(schemas.ProductCalculated.properties.stock, respuestaConceptual.stock), true);
  assert.equal(integerAccepts(schemas.ProductCreateCalculated.properties.stock, respuestaConceptual.stock), false);

  for (const name of [
    'ProductUpdateCalculated',
    'ProductUpdateManual',
    'ProductUpdateToCalculated',
    'ProductUpdateToManual',
    'ProductStatusRequest'
  ]) {
    assert.equal(JSON.stringify(schemas[name]).includes('"stock"'), false, name);
  }

  for (const name of [
    'ProductCreateCalculated',
    'ProductCreateManual',
    'ProductUpdateCalculated',
    'ProductUpdateManual'
  ]) {
    const minStock = schemas[name].properties.minStock;
    assert.equal(minStock.minimum, 0, name);
    assert.equal(minStock.maximum, 999999999, name);
  }
  assert.equal(schemas.ProductStatusRequest.properties.minStock, undefined);
});

test('los campos base de ADR-036 reflejan tipos, límites, defaults y ausencia en PATCH', () => {
  for (const name of ['ProductCreateCalculated', 'ProductCreateManual']) {
    const properties = schemas[name].properties;
    assert.equal(schemas[name].additionalProperties, false, name);
    assert.ok(schemas[name].required.includes('name'), name);
    assert.equal(properties.name.type, 'string', name);
    assert.equal(properties.name.minLength, 1, name);
    assert.equal(properties.name.maxLength, 150, name);
    assert.equal(properties.description.type, 'string', name);
    assert.equal(properties.description.default, '', name);
    assert.equal(properties.description.maxLength, 500, name);
    for (const field of ['stock', 'minStock']) {
      assert.equal(properties[field].type, 'integer', `${name}.${field}`);
      assert.equal(properties[field].minimum, 0, `${name}.${field}`);
      assert.equal(properties[field].maximum, 999999999, `${name}.${field}`);
      assert.equal(properties[field].default, 0, `${name}.${field}`);
    }
  }

  for (const name of ['ProductUpdateCalculated', 'ProductUpdateManual', 'ProductStatusRequest']) {
    const raw = JSON.stringify(schemas[name]);
    assert.equal(raw.includes('"stock"'), false, name);
    assert.equal(schemas[name].additionalProperties, false, name);
  }

  for (const name of ['ProductUpdateCalculated', 'ProductUpdateManual']) {
    assert.deepEqual(schemas[name].required, ['expectedVersion'], name);
    assert.equal(schemas[name].properties.expectedVersion.type, 'integer', name);
    assert.equal(schemas[name].properties.isActive, undefined, name);
  }

  assert.deepEqual(schemas.ProductStatusRequest.required, ['expectedVersion', 'isActive']);
  assert.equal(schemas.ProductStatusRequest.properties.isActive.type, 'boolean');
});

test('barcode normalizable en entrada y patrón conservado en valor persistido', () => {
  const barcodeParam = operation('get', '/api/products/barcode/{code}').parameters[0];
  assert.equal(barcodeParam.name, 'code');
  assert.equal(barcodeParam.schema.type, 'string');
  assert.equal(barcodeParam.schema.pattern, undefined);
  assert.deepEqual(barcodeParam.schema['x-normalized'], {
    type: 'string',
    minLength: 1,
    maxLength: 64,
    pattern: '^[A-Z0-9_-]{1,64}$'
  });
  assert.match(barcodeParam.description, /NFKC/);
  assert.match(barcodeParam.description, /exacta/);

  const recibido = ' leche-001 ';
  assert.equal(stringAccepts(barcodeParam.schema, recibido), true);
  const normalizado = recibido.trim().normalize('NFKC').toUpperCase();
  assert.equal(normalizado, 'LECHE-001');
  assert.equal(stringAccepts(barcodeParam.schema['x-normalized'], normalizado), true);
  assert.equal(stringAccepts(schemas.ProductCalculated.properties.barcode, normalizado), true);
  assert.equal(stringAccepts(barcodeParam.schema, 'AB CD'), true, 'la regla rechaza el resultado, no el crudo');
  assert.equal(stringAccepts(barcodeParam.schema['x-normalized'], 'AB CD'.trim().normalize('NFKC').toUpperCase()), false);

  for (const name of [
    'ProductCreateCalculated',
    'ProductCreateManual',
    'ProductUpdateCalculated',
    'ProductUpdateManual',
    'ProductUpdateToCalculated',
    'ProductUpdateToManual'
  ]) {
    assert.equal(schemas[name].properties.barcode.pattern, undefined, name);
    assert.match(schemas[name].properties.barcode.description, /NFKC/, name);
  }

  for (const name of ['ProductCalculated', 'ProductManual']) {
    assert.equal(schemas[name].properties.barcode.pattern, '^[A-Z0-9_-]{1,64}$', name);
  }
});

test('barcode, relaciones y estado se documentan sin campos derivados', () => {
  for (const name of ['ProductCalculated', 'ProductManual']) {
    const properties = schemas[name].properties;
    assert.ok(properties.categoryId, name);
    assert.equal(properties.suppliers.type, 'array', name);
    assert.equal(properties.primarySupplier.nullable, true, name);
    assert.equal(properties.isActive.type, 'boolean', name);
    assert.equal(properties.version.type, 'integer', name);
  }

  const raw = JSON.stringify(productSchemas.map((name) => schemas[name]));
  for (const hidden of [
    'barcodeNormalized',
    'profitPercentageScaled',
    'pendingOrderGuardRevision',
    'guardRevision',
    '_id',
    '__v'
  ]) {
    assert.equal(raw.includes(hidden), false, `El documento expone ${hidden}`);
  }
});

test('ningún esquema declara campos técnicos de 04 ni secretos de 02', () => {
  const names = declaredPropertyNames(schemas);
  for (const hidden of [
    'barcodeNormalized',
    'profitPercentageScaled',
    'pendingOrderGuardRevision',
    'guardRevision',
    'passwordHash',
    'jti',
    '_id',
    '__v'
  ]) {
    assert.equal(names.has(hidden), false, `El documento declara ${hidden}`);
  }
});

test('los errores usan el sobre de ADR-008, sin 422, y documentan CSRF y conflictos', () => {
  const expectedCodes = {
    'post /api/products': [201, 400, 401, 403, 404, 409, 429, 500],
    'get /api/products': [200, 400, 401, 403, 429, 500],
    'get /api/products/search': [200, 400, 401, 403, 429, 500],
    'get /api/products/barcode/{code}': [200, 400, 401, 403, 404, 429, 500],
    'get /api/products/{id}': [200, 400, 401, 403, 404, 429, 500],
    'patch /api/products/{id}': [200, 400, 401, 403, 404, 409, 429, 500],
    'patch /api/products/{id}/status': [200, 400, 401, 403, 404, 409, 429, 500]
  };

  for (const [key, codes] of Object.entries(expectedCodes)) {
    const [method, path] = key.split(' ');
    assert.deepEqual(responseCodes(method, path), codes, key);
  }

  assert.equal(schemas.ErrorResponse.required[0], 'error');
  assert.deepEqual(schemas.ErrorResponse.properties.error.required, ['code', 'message', 'details']);
  assert.equal(
    JSON.stringify(spec).includes('422'),
    false,
    'El documento OpenAPI no debe anunciar respuestas 422'
  );

  const validation = operation('post', '/api/products').responses[400].content['application/json'];
  assert.equal(validation.example.error.code, 'VALIDATION_ERROR');
  assert.equal(validation.example.error.details[0].field, 'categoryId');

  const conflicts = operation('patch', '/api/products/{id}/status').responses[409].content[
    'application/json'
  ].examples;
  assert.equal(conflicts.version.value.error.code, 'CONFLICT');
  assert.equal(conflicts.pendingOrder.value.error.code, 'CONFLICT');
  assert.match(
    operation('patch', '/api/products/{id}/status').description,
    /por defecto bloquea la baja/
  );
});
