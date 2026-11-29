import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { openApiSpec } from '../../src/docs/openapi.js';

const source = readFileSync(new URL('../../src/docs/openapi.js', import.meta.url), 'utf8');
const methods = ['get', 'post', 'patch', 'put', 'delete'];

function operations(spec = openApiSpec) {
  const found = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of methods) {
      if (item[method]) found.push({ key: `${method.toUpperCase()} ${path}`, path, method, operation: item[method] });
    }
  }
  return found;
}

function securityKeys(operation) {
  return [...new Set((operation.security ?? []).flatMap((entry) => Object.keys(entry)))].sort();
}

function requiresSessionAndCsrf(operation) {
  const requirements = operation.security ?? [];
  return (
    requirements.length === 1 &&
    Object.keys(requirements[0]).sort().join(',') === 'csrfToken,sessionCookie' &&
    Array.isArray(requirements[0].sessionCookie) &&
    Array.isArray(requirements[0].csrfToken)
  );
}

function responseCodes(operation) {
  return Object.keys(operation.responses).map(Number).sort((a, b) => a - b);
}

function declaredProperties(node, found = new Set()) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const item of node) declaredProperties(item, found);
    return found;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const name of Object.keys(value)) found.add(name);
    }
    if (['properties', 'items', 'allOf', 'oneOf', 'anyOf', 'not', 'additionalProperties'].includes(key)) {
      declaredProperties(value, found);
    }
  }
  return found;
}

// Contratos de 01 a 04 congelados antes del Incremento 3 de 05. Cualquier
// eliminación o degradación de estos contratos rompe esta prueba.
const BASELINE = [
  ['GET /api/health', [], [200, 429, 500], [], false],
  ['POST /api/auth/login', [], [200, 400, 401, 429, 500], [], true],
  ['POST /api/auth/logout', ['csrfToken', 'sessionCookie'], [200, 401, 403, 429, 500], [], false],
  ['GET /api/auth/me', ['sessionCookie'], [200, 401, 429, 500], [], false],
  ['PATCH /api/auth/me', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 429, 500], [], true],
  ['PATCH /api/auth/change-password', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 429, 500], [], true],
  ['GET /api/users', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit'], false],
  ['POST /api/users', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 409, 429, 500], [], true],
  ['GET /api/users/{id}', ['sessionCookie'], [200, 401, 403, 404, 429, 500], [], false],
  ['PATCH /api/users/{id}', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['PATCH /api/users/{id}/password', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 429, 500], [], true],
  ['PATCH /api/users/{id}/status', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['GET /api/categories', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit', 'query:isActive', 'query:q'], false],
  ['POST /api/categories', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 409, 429, 500], [], true],
  ['GET /api/categories/{id}', ['sessionCookie'], [200, 400, 401, 403, 404, 429, 500], [], false],
  ['PATCH /api/categories/{id}', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['PATCH /api/categories/{id}/status', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['GET /api/suppliers', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit', 'query:isActive', 'query:q'], false],
  ['POST /api/suppliers', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 409, 429, 500], [], true],
  ['GET /api/suppliers/{id}', ['sessionCookie'], [200, 400, 401, 403, 404, 429, 500], [], false],
  ['PATCH /api/suppliers/{id}', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['PATCH /api/suppliers/{id}/status', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['GET /api/products', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit', 'query:categoryId', 'query:supplierId', 'query:isActive'], false],
  ['POST /api/products', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['GET /api/products/search', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit', 'query:categoryId', 'query:supplierId', 'query:isActive', 'query:q'], false],
  ['GET /api/products/barcode/{code}', ['sessionCookie'], [200, 400, 401, 403, 404, 429, 500], ['path:code'], false],
  ['GET /api/products/{id}', ['sessionCookie'], [200, 400, 401, 403, 404, 429, 500], [], false],
  ['PATCH /api/products/{id}', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['PATCH /api/products/{id}/status', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], [], true]
];

// 13-stock-busqueda-productos: única ruta aditiva, sin tocar los contratos de ADR-034.
const PRODUCT_BARCODE_SEARCH = [
  ['GET /api/products/search/barcode', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit', 'query:categoryId', 'query:supplierId', 'query:isActive', 'query:barcode'], false]
];

const INVENTORY = [
  ['POST /api/inventory/entries', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 404, 409, 500], ['header:Idempotency-Key'], true],
  ['POST /api/inventory/adjustments', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 404, 409, 500], ['header:Idempotency-Key'], true],
  ['GET /api/inventory/stock', ['sessionCookie'], [200, 400, 401, 404, 500], ['query:productId'], false],
  ['GET /api/inventory/movements', ['sessionCookie'], [200, 400, 401, 404, 500], ['query:productId', 'query:page', 'query:limit'], false]
];

// I2 de 06-ventas: la configuración comercial no agrega rutas de venta ni ticket.
const BUSINESS_SETTINGS = [
  ['GET /api/business-settings', ['sessionCookie'], [200, 401, 404, 429, 500], [], false],
  ['PATCH /api/business-settings', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 429, 500], [], true]
];

// I3 de 06-ventas: única ruta de ventas autorizada en este incremento.
const SALES_PREVIEW = [
  [
    'POST /api/sales/preview',
    ['csrfToken', 'sessionCookie'],
    [200, 400, 401, 403, 404, 409, 429, 500],
    [],
    true
  ]
];

// I4 de 06-ventas: única ruta nueva autorizada en este incremento.
const SALES_CONFIRM = [
  [
    'POST /api/sales',
    ['csrfToken', 'sessionCookie'],
    [201, 400, 401, 403, 404, 409, 429, 500],
    ['header:Idempotency-Key'],
    true
  ]
];

// I5 de 06-ventas: detalle para reconciliar y cancelación sin idempotencia.
const SALES_I5 = [
  [
    'GET /api/sales/{id}',
    ['sessionCookie'],
    [200, 401, 403, 404, 429, 500],
    ['path:id'],
    false
  ],
  [
    'PATCH /api/sales/{id}/cancel',
    ['csrfToken', 'sessionCookie'],
    [200, 400, 401, 403, 404, 409, 429, 500],
    ['path:id'],
    true
  ]
];

// I4 de 07-tickets: lectura binaria del ticket histórico, sin CSRF ni cuerpo.
const SALES_TICKET = [
  [
    'GET /api/sales/{id}/ticket',
    ['sessionCookie'],
    [200, 400, 401, 403, 404, 429, 500],
    ['path:id'],
    false
  ]
];

// D32: lectura paginada de `/api/sales`, sin CSRF y sin filtros nuevos.
const SALES_LIST = [
  [
    'GET /api/sales',
    ['sessionCookie'],
    [200, 400, 401, 403, 429, 500],
    ['query:page', 'query:limit'],
    false
  ]
];

// ADR-038: lectura agregada individual del seller, sin parámetros de consulta.
const SALES_DASHBOARD = [
  [
    'GET /api/sales/mine',
    ['sessionCookie'],
    [200, 400, 401, 403, 429, 500],
    [],
    false
  ]
];

// P7 de 08-pedidos: siete rutas canónicas (03:33-39) como nueve operaciones HTTP.
// GET con sesión; POST/PATCH con sesión + CSRF. Solo recepciones exige Idempotency-Key.
const PURCHASE_ORDERS = [
  ['GET /api/purchase-orders/suggestions', ['sessionCookie'], [200, 401, 403, 429, 500], [], false],
  ['POST /api/purchase-orders', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 404, 409, 429, 500], [], true],
  ['GET /api/purchase-orders', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:supplierId', 'query:status', 'query:page', 'query:limit'], false],
  ['GET /api/purchase-orders/{id}', ['sessionCookie'], [200, 400, 401, 403, 404, 429, 500], ['path:id'], false],
  ['PATCH /api/purchase-orders/{id}', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], ['path:id'], true],
  ['PATCH /api/purchase-orders/{id}/confirm', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], ['path:id'], false],
  ['POST /api/purchase-orders/{id}/receipts', ['csrfToken', 'sessionCookie'], [201, 400, 401, 403, 404, 409, 429, 500], ['path:id', 'header:Idempotency-Key'], true],
  ['PATCH /api/purchase-orders/{id}/close', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], ['path:id'], true],
  ['PATCH /api/purchase-orders/{id}/cancel', ['csrfToken', 'sessionCookie'], [200, 400, 401, 403, 404, 409, 429, 500], ['path:id'], true]
];

// I1, I2 e I3 de 09-reportes: únicos endpoints nuevos autorizados.
const SALES_REPORT = [
  ['GET /api/reports/sales', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:from', 'query:to', 'query:page', 'query:limit'], false]
];
const TOP_PRODUCTS_REPORT = [
  ['GET /api/reports/top-products', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:from', 'query:to', 'query:page', 'query:limit'], false]
];
const LOW_STOCK_REPORT = [
  ['GET /api/reports/low-stock', ['sessionCookie'], [200, 400, 401, 403, 429, 500], ['query:page', 'query:limit'], false]
];

const PREVIOUS_OPERATIONS =
  BASELINE.length + INVENTORY.length + BUSINESS_SETTINGS.length + SALES_PREVIEW.length;
const OPERATIONS_THROUGH_I5 = PREVIOUS_OPERATIONS + SALES_CONFIRM.length + SALES_I5.length;
const OPERATIONS_THROUGH_07 = OPERATIONS_THROUGH_I5 + SALES_TICKET.length;
// P7 amplía el total a 49; I1 de 09 agrega una operación (50), I2 otra (51),
// I3 otra (52), D32 el listado de ventas (53), ADR-038 el resumen del seller (54) y
// 13-stock-busqueda-productos la búsqueda por prefijo (55), con 42 rutas.
const TOTAL_OPERATIONS =
  OPERATIONS_THROUGH_07 + SALES_LIST.length + SALES_DASHBOARD.length + PURCHASE_ORDERS.length +
  SALES_REPORT.length + TOP_PRODUCTS_REPORT.length + LOW_STOCK_REPORT.length +
  PRODUCT_BARCODE_SEARCH.length;

function assertContracts(entries) {
  const found = operations();
  for (const [key, security, codes, params, hasBody] of entries) {
    const match = found.find((candidate) => candidate.key === key);
    assert.ok(match, `Falta el contrato previo ${key}`);
    assert.deepEqual(securityKeys(match.operation), security, `Seguridad de ${key}`);
    assert.deepEqual(responseCodes(match.operation), codes, `Respuestas de ${key}`);
    assert.deepEqual(
      (match.operation.parameters ?? []).map((parameter) => `${parameter.in}:${parameter.name}`),
      params,
      `Parámetros de ${key}`
    );
    assert.equal(Boolean(match.operation.requestBody), hasBody, `Cuerpo de ${key}`);
  }
}

test('OpenAPI conserva los 29 contratos de 01-base a 04-productos', () => {
  assert.equal(openApiSpec.openapi, '3.0.3');
  assert.deepEqual(openApiSpec.servers, [{ url: 'http://localhost:3000', description: 'Desarrollo local' }]);
  for (const tag of ['Sistema', 'Autenticación', 'Usuarios', 'Categorías', 'Proveedores', 'Productos']) {
    assert.ok(openApiSpec.tags.some((item) => item.name === tag), `Falta tag ${tag}`);
  }
  assertContracts(BASELINE);
});

test('OpenAPI conserva los contratos previos de 01 a 05 sin borrarlos', () => {
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Inventario'));
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assert.equal(operations().length, TOTAL_OPERATIONS);
});

test('OpenAPI publica los contratos de configuración comercial de I2', () => {
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Configuración'));
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assertContracts(BUSINESS_SETTINGS);
  assert.equal(operations().length, TOTAL_OPERATIONS);
});

test('OpenAPI publica el preview de I3 con token, TTL y campos de déficit', () => {
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Ventas'), 'Falta tag Ventas');
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assertContracts(BUSINESS_SETTINGS);
  assertContracts(SALES_PREVIEW);

  const operation = operations().find(({ key }) => key === 'POST /api/sales/preview').operation;
  const documented = JSON.stringify(operation);
  for (const text of ['10 minutos', 'HMAC-SHA256', 'Base64URL', 'Idempotency-Key', 'no cifrado']) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  const schemas = openApiSpec.components.schemas;
  const request = schemas.SalePreviewRequest;
  const response = schemas.SalePreviewResponse;
  const item = schemas.SalePreviewItemResponse;

  assert.equal(request.additionalProperties, false);
  assert.equal(response.additionalProperties, false);
  assert.equal(item.additionalProperties, false);
  assert.equal(request.properties.items.maxItems, 100);
  assert.deepEqual(request.properties.paymentMethod.enum, ['cash', 'debit', 'credit', 'transfer']);
  assert.ok(response.properties.revisionToken.description.includes('10 minutos'));

  for (const field of [
    'productId', 'name', 'barcode', 'quantity', 'unitPriceCents', 'subtotalCents',
    'stockActual', 'stockResultante', 'deficitFinal', 'deficitInicial',
    'incrementoDeficit', 'requiereAceptacionNegativo'
  ]) {
    assert.ok(item.properties[field], `Falta el campo público ${field}`);
  }
  for (const hidden of [
    'priceRevision', 'stockRevision', 'acceptsNegativeStock', 'faltanteVenta', 'minStock'
  ]) {
    assert.equal(item.properties[hidden], undefined, `El preview publica ${hidden}`);
    assert.equal(response.properties[hidden], undefined, `La respuesta publica ${hidden}`);
  }
});

test('OpenAPI publica la confirmación de I4 con idempotencia y sin campos técnicos', () => {
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assertContracts(BUSINESS_SETTINGS);
  assertContracts(SALES_PREVIEW);
  assertContracts(SALES_CONFIRM);

  const operation = operations().find(({ key }) => key === 'POST /api/sales').operation;
  const documented = JSON.stringify(operation);
  for (const text of [
    'Idempotency-Key', 'sales.confirm', 'revisionToken', 'A→B→A', 'estado de confirmación'
  ]) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  const schemas = openApiSpec.components.schemas;
  const request = schemas.SaleConfirmRequest;
  const response = schemas.SaleConfirmationResponse;
  const item = schemas.SalePublicItem;
  const snapshot = schemas.SalePublicBusinessSnapshot;

  assert.equal(request.additionalProperties, false);
  assert.deepEqual(request.required, ['items', 'discount', 'paymentMethod', 'revisionToken']);
  assert.equal(response.additionalProperties, false);
  assert.equal(item.additionalProperties, false);
  assert.equal(snapshot.additionalProperties, false);
  assert.deepEqual(schemas.StockMovement.properties.type.enum, [
    'entry', 'adjustment', 'sale', 'saleCancellation', 'purchaseOrderReceipt'
  ]);

  for (const hidden of [
    'confirmation', 'priceRevision', 'stockRevision', 'requestFingerprint', 'resultBody'
  ]) {
    assert.equal(item.properties[hidden], undefined, `El renglón público declara ${hidden}`);
    assert.equal(response.properties[hidden], undefined, `La venta pública declara ${hidden}`);
  }
});

test('OpenAPI publica el detalle y la cancelación de I5 sin Idempotency-Key', () => {
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assertContracts(BUSINESS_SETTINGS);
  assertContracts(SALES_PREVIEW);
  assertContracts(SALES_CONFIRM);
  assertContracts(SALES_I5);
  assert.equal(operations().length, TOTAL_OPERATIONS);

  const cancel = operations().find(({ key }) => key === 'PATCH /api/sales/{id}/cancel').operation;
  const documented = JSON.stringify(cancel);
  for (const text of [
    'confirmed → cancelled',
    'sales.cancel:<id>',
    'saleCancellation',
    'Idempotency-Key',
    'GET /api/sales/{id}',
    'replay'
  ]) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  const schemas = openApiSpec.components.schemas;
  const request = schemas.SaleCancellationRequest;
  const response = schemas.SaleCancelledResponse;
  const detail = schemas.SaleDetailResponse;
  const audit = schemas.SaleCancellationAudit;
  assert.equal(request.additionalProperties, false);
  assert.deepEqual(request.required, ['reason']);
  assert.equal(request.properties.reason.maxLength, 500);
  assert.equal(response.additionalProperties, false);
  assert.deepEqual(response.properties.status.enum, ['cancelled']);
  assert.ok(response.properties.cancellation);
  assert.equal(detail.additionalProperties, false);
  assert.deepEqual(detail.properties.status.enum, ['confirmed', 'cancelled']);
  assert.equal(audit.additionalProperties, false);
  assert.deepEqual(audit.required, ['userId', 'at', 'reason', 'deltas']);
});

test('OpenAPI publica el ticket de 07-I4 como PDF binario y sin CSRF', () => {
  assertContracts(BASELINE);
  assertContracts(INVENTORY);
  assertContracts(BUSINESS_SETTINGS);
  assertContracts(SALES_PREVIEW);
  assertContracts(SALES_CONFIRM);
  assertContracts(SALES_I5);
  assertContracts(SALES_TICKET);
  assert.equal(operations().length, TOTAL_OPERATIONS);

  const operation = operations().find(({ key }) => key === 'GET /api/sales/{id}/ticket').operation;
  const documented = JSON.stringify(operation);
  for (const text of [
    'minimarket_session',
    'revocada',
    'seller solo de las propias',
    'no exige CSRF',
    'Idempotency-Key',
    'snapshots persistidos',
    'CANCELADA',
    '58 mm',
    'saleNumber',
    '500 INTERNAL_ERROR'
  ]) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  const success = operation.responses[200];
  assert.equal(
    success.headers['Content-Disposition'].$ref,
    '#/components/headers/ContentDisposition'
  );
  assert.deepEqual(success.content['application/pdf'].schema, { type: 'string', format: 'binary' });
  assert.equal(success.content['application/json'], undefined);

  assert.deepEqual(
    operation.responses[400].content['application/json'].example.error.details[0].field,
    'saleId'
  );
  assert.equal(responseCodes(operation).includes(422), false);
  assert.equal(JSON.stringify(operation).includes('422'), false);

  assert.equal(operation.parameters.length, 1);
  assert.equal(operation.parameters[0].name, 'id');
  assert.equal(operation.parameters[0].in, 'path');
  assert.equal(operation.parameters[0].required, true);
  assert.equal(operation.security.length, 1);
  assert.deepEqual(operation.security, [{ sessionCookie: [] }]);
  assert.ok(openApiSpec.components.headers.ContentDisposition);
});

test('OpenAPI documenta los modelos Sale y Counter sin exponer campos técnicos', () => {
  const schemas = openApiSpec.components.schemas;
  const sale = schemas.Sale;
  const counter = schemas.Counter;

  assert.ok(sale, 'Falta el esquema del modelo Sale');
  assert.equal(sale.additionalProperties, false);
  assert.deepEqual(sale.properties.status.enum, ['confirmed', 'cancelled']);
  assert.ok(sale.properties.cancellation, 'La auditoría de cancelación es pública');
  for (const hidden of ['confirmation', 'priceRevision', 'stockRevision', 'requestFingerprint']) {
    assert.equal(sale.properties[hidden], undefined, `Sale publica ${hidden}`);
  }

  assert.ok(counter, 'Falta el esquema del modelo Counter');
  assert.equal(counter.additionalProperties, false);
  assert.deepEqual(counter.properties.key.enum, ['saleNumber']);
  assert.equal(counter.properties.sequence.type, 'integer');
  assert.equal(
    JSON.stringify(operations().map(({ operation }) => operation)).includes('#/components/schemas/Counter'),
    false,
    'Counter es documentación interna y no debe aparecer en respuestas de operaciones'
  );
});

test('el documento no contiene rutas, esquemas ni claves duplicadas', () => {
  const specSource = source.slice(source.indexOf('export const openApiSpec'));
  const section = (start, end) => {
    const from = specSource.indexOf(start);
    const to = specSource.indexOf(end, from);
    assert.ok(from >= 0 && to > from, `No se encontró la sección ${start}`);
    return specSource.slice(from, to);
  };
  const repeated = (values) => values.filter((value, index) => values.indexOf(value) !== index);

  const topLevel = [...specSource.matchAll(/^  ([A-Za-z][A-Za-z0-9]*):/gm)].map((match) => match[1]);
  const paths = [...section('  paths: {', '  components: {').matchAll(/^    '([^']+)':/gm)].map((match) => match[1]);
  const schemas = [...section('    schemas: {', '    responses: {').matchAll(/^      ([A-Za-z][A-Za-z0-9]*):/gm)].map((match) => match[1]);

  assert.deepEqual(repeated(topLevel), [], 'Claves duplicadas en la raíz del documento');
  assert.deepEqual(repeated(paths), [], 'Rutas duplicadas');
  assert.deepEqual(repeated(schemas), [], 'Esquemas duplicados');
  assert.equal(paths.length, 42);
});

test('todas las referencias $ref del documento se resuelven', () => {
  const refs = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.$ref === 'string') refs.push(node.$ref);
    for (const value of Object.values(node)) walk(value);
  };
  walk(openApiSpec);
  assert.ok(refs.length > 200);
  for (const ref of refs) {
    assert.match(ref, /^#\/components\//);
    let cursor = openApiSpec;
    for (const part of ref.slice(2).split('/')) {
      assert.ok(cursor && part in cursor, `$ref no resuelto: ${ref}`);
      cursor = cursor[part];
    }
  }
  const ids = operations().map(({ operation }) => operation.operationId).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, 'operationId repetido');
});

test('el documento no declara campos técnicos, secretos ni respuestas 422', () => {
  const properties = declaredProperties(openApiSpec.components.schemas);
  for (const hidden of [
    'stockRevision',
    'priceRevision',
    'confirmation',
    'requestFingerprint',
    'fingerprintVersion',
    'resultStatus',
    'resultBody',
    'pendingOrderGuardRevision',
    'guardRevision',
    'barcodeNormalized',
    'profitPercentageScaled',
    'passwordHash',
    'jti',
    '_id',
    '__v'
  ]) {
    assert.equal(properties.has(hidden), false, `El documento declara ${hidden}`);
  }
  assert.equal(JSON.stringify(openApiSpec).includes('422'), false);
  for (const name of [
    'ErrorResponse', 'HealthResponse', 'BusinessSettings', 'BusinessSettingsPatch',
    'UserPublic', 'UserList', 'Session',
    'Category', 'CategoryList', 'Supplier', 'SupplierList', 'StatusRequest',
    'ProductCalculated', 'ProductManual', 'Product', 'ProductList',
    'StockMovement', 'InventoryEntryRequest', 'InventoryAdjustmentRequest',
    'InventoryMutationResponse', 'InventoryStockResponse', 'InventoryMovementsResponse',
    'SalePreviewRequest', 'SalePreviewItemRequest', 'SaleDiscount', 'SaleAppliedDiscount',
    'SalePreviewItemResponse', 'SalePreviewResponse',
    'Sale', 'Counter',
    'SaleConfirmRequest', 'SalePublicItem', 'SalePublicBusinessSnapshot',
    'SaleConfirmationResponse', 'SaleCancellationRequest', 'SaleCancellationDelta',
    'SaleCancellationAudit', 'SaleCancelledResponse', 'SaleDetailResponse', 'SaleList'
  ]) {
    assert.ok(openApiSpec.components.schemas[name], `Falta esquema ${name}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────
// P7 de 08-pedidos: 20 verificaciones nuevas del contrato OpenAPI de pedidos.
// Amplían la suite sin alterar los contratos congelados de 01–07.
// ─────────────────────────────────────────────────────────────────────────
function purchaseOrderOperations() {
  return operations().filter(({ path }) => path.startsWith('/api/purchase-orders'));
}

test('P7-01: OpenAPI publica los nueve contratos de pedidos de 08', () => {
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Pedidos'), 'Falta tag Pedidos');
  assertContracts(PURCHASE_ORDERS);
  assert.equal(purchaseOrderOperations().length, 9);
  assert.equal(operations().length, TOTAL_OPERATIONS);
});

test('P7-02: las siete rutas canónicas de purchase-orders son exactas', () => {
  const canonical = [
    '/api/purchase-orders',
    '/api/purchase-orders/suggestions',
    '/api/purchase-orders/{id}',
    '/api/purchase-orders/{id}/confirm',
    '/api/purchase-orders/{id}/receipts',
    '/api/purchase-orders/{id}/close',
    '/api/purchase-orders/{id}/cancel'
  ];
  const found = [...new Set(purchaseOrderOperations().map(({ path }) => path))].sort();
  assert.deepEqual(found, [...canonical].sort());
  assert.equal(found.length, 7);
});

test('P7-03: GET de pedidos sin CSRF; mutaciones con sesión y CSRF; solo admin', () => {
  for (const { method, operation } of purchaseOrderOperations()) {
    if (method === 'get') {
      assert.deepEqual(securityKeys(operation), ['sessionCookie']);
    } else {
      assert.deepEqual(securityKeys(operation), ['csrfToken', 'sessionCookie']);
    }
    assert.ok(operation.description.includes('Solo admin'), `${method} no documenta admin`);
  }
});

test('P7-04: Idempotency-Key solo en recepciones, como cabecera obligatoria', () => {
  for (const { key, operation } of purchaseOrderOperations()) {
    const keyParams = (operation.parameters ?? []).filter((p) => p.name === 'Idempotency-Key');
    if (key === 'POST /api/purchase-orders/{id}/receipts') {
      assert.equal(keyParams.length, 1);
      assert.equal(keyParams[0].in, 'header');
      assert.equal(keyParams[0].required, true);
    } else {
      assert.equal(keyParams.length, 0, `${key} no debe exigir Idempotency-Key`);
    }
  }
  const schemas = openApiSpec.components.schemas;
  for (const name of ['PurchaseOrderCreateRequest', 'PurchaseOrderUpdateRequest', 'PurchaseOrderReceiveRequest', 'PurchaseOrderCloseRequest', 'PurchaseOrderCancelRequest']) {
    assert.equal(schemas[name].properties.idempotencyKey, undefined, `${name} declara idempotencyKey en cuerpo`);
  }
});

test('P7-05: la cabecera Idempotency-Key de recepción tiene formato 1..255', () => {
  const receipts = purchaseOrderOperations().find(({ key }) => key === 'POST /api/purchase-orders/{id}/receipts').operation;
  const header = receipts.parameters.find((p) => p.name === 'Idempotency-Key');
  assert.equal(header.schema.minLength, 1);
  assert.equal(header.schema.maxLength, 255);
  assert.equal(header.schema.pattern, '^[A-Za-z0-9._:-]+$');
});

test('P7-06: los cinco request de pedidos son DTO estrictos', () => {
  const schemas = openApiSpec.components.schemas;
  for (const name of ['PurchaseOrderCreateRequest', 'PurchaseOrderUpdateRequest', 'PurchaseOrderReceiveRequest', 'PurchaseOrderCloseRequest', 'PurchaseOrderCancelRequest']) {
    assert.equal(schemas[name].additionalProperties, false, `${name} no es estricto`);
  }
  assert.equal(schemas.PurchaseOrderCreateRequest.properties.items.items.additionalProperties, false);
});

test('P7-07: creación exige supplierId e items con cantidad entera positiva', () => {
  const request = openApiSpec.components.schemas.PurchaseOrderCreateRequest;
  assert.deepEqual(request.required, ['supplierId', 'items']);
  assert.equal(request.properties.items.minItems, 1);
  const item = request.properties.items.items;
  assert.deepEqual(item.required, ['productId', 'quantity']);
  assert.equal(item.properties.quantity.type, 'integer');
  assert.equal(item.properties.quantity.minimum, 1);
});

test('P7-08: edición exige version vigente y misma composición que el alta', () => {
  const request = openApiSpec.components.schemas.PurchaseOrderUpdateRequest;
  assert.deepEqual(request.required, ['supplierId', 'items', 'version']);
  assert.equal(request.properties.version.type, 'integer');
  assert.equal(request.properties.version.minimum, 1);
  assert.ok(request.properties.version.description.includes('409'));
});

test('P7-09: recepción solo items y note; idempotencyKey/originRef van fuera del cuerpo', () => {
  const request = openApiSpec.components.schemas.PurchaseOrderReceiveRequest;
  assert.deepEqual(request.required, ['items']);
  assert.equal(request.properties.note.maxLength, 500);
  assert.equal(request.properties.idempotencyKey, undefined);
  assert.equal(request.properties.originRef, undefined);
  assert.ok(request.description.includes('cabecera'));
});

test('P7-10: cierre exige reason y rechaza closureOutcome del cliente', () => {
  const request = openApiSpec.components.schemas.PurchaseOrderCloseRequest;
  assert.deepEqual(request.required, ['reason']);
  assert.equal(request.properties.reason.minLength, 1);
  assert.equal(request.properties.reason.maxLength, 500);
  assert.equal(request.properties.closureOutcome, undefined);
});

test('P7-11: cancelación con motivo opcional y cuerpo no obligatorio', () => {
  const request = openApiSpec.components.schemas.PurchaseOrderCancelRequest;
  assert.equal(request.additionalProperties, false);
  assert.equal(request.required, undefined);
  assert.equal(request.properties.reason.maxLength, 500);
  const cancel = purchaseOrderOperations().find(({ key }) => key === 'PATCH /api/purchase-orders/{id}/cancel').operation;
  assert.equal(cancel.requestBody.required, false);
});

test('P7-12: DTO público de pedidos sin campos técnicos', () => {
  const schemas = openApiSpec.components.schemas;
  const hidden = ['idempotencyKey', '_id', '__v', 'pendingOrderGuardRevision', 'stockRevision', 'guardRevision', 'requestFingerprint', 'resultBody', 'passwordHash', 'jti'];
  for (const name of ['PurchaseOrderPublic', 'PurchaseOrderItemPublic', 'PurchaseOrderReceiptPublic']) {
    for (const field of hidden) {
      assert.equal(schemas[name].properties[field], undefined, `${name} publica ${field}`);
    }
  }
});

test('P7-13: pending derivado y excedente conservado en el ítem público', () => {
  const item = openApiSpec.components.schemas.PurchaseOrderItemPublic;
  assert.ok(item.required.includes('pending'));
  assert.ok(item.properties.pending.description.includes('max(0, ordered - received)'));
  assert.equal(item.properties.pending.minimum, 0);
  assert.ok(item.properties.received.description.includes('puede superar ordered'));
  assert.equal(item.properties.ordered.minimum, 1);
});

test('P7-14: recepciones append-only con originRef y sin idempotencyKey', () => {
  const receipt = openApiSpec.components.schemas.PurchaseOrderReceiptPublic;
  assert.deepEqual(receipt.required, ['createdBy', 'createdAt', 'originRef', 'lines']);
  assert.ok(receipt.description.includes('append-only'));
  assert.ok(receipt.properties.originRef.description.includes('purchaseOrders.receipt:'));
  assert.equal(receipt.properties.idempotencyKey, undefined);
  assert.equal(receipt.properties.lines.minItems, 1);
});

test('P7-15: P08-D documentada en sugerencias (no descontar pendingInOrder)', () => {
  const item = openApiSpec.components.schemas.PurchaseOrderSuggestionItem;
  assert.ok(item.properties.faltante.description.includes('max(0, minStock - stock)'));
  assert.ok(item.properties.faltante.description.includes('No se descuenta pendingInOrder'));
  assert.ok(item.properties.pendingInOrder.description.includes('no se suma al stock disponible ni se resta del faltante'));
  assert.equal(item.properties.faltante.minimum, 1);
});

test('P7-16: sugerencias admiten stock negativo y proveedor principal nullable', () => {
  const schemas = openApiSpec.components.schemas;
  const item = schemas.PurchaseOrderSuggestionItem;
  assert.equal(item.properties.stock.type, 'integer');
  assert.equal(item.properties.stock.minimum, undefined);
  assert.equal(item.properties.primarySupplierId.nullable, true);
  assert.equal(item.properties.alternativeSuppliers.type, 'array');
  assert.equal(schemas.PurchaseOrderSuggestionGroup.properties.supplierId.nullable, true);
  assert.ok(item.required.includes('faltante'));
  assert.ok(item.required.includes('pendingInOrder'));
});

test('P7-17: estados, closureOutcome y cancellationReason del pedido público', () => {
  const order = openApiSpec.components.schemas.PurchaseOrderPublic;
  assert.deepEqual(order.properties.status.enum, ['draft', 'pending', 'received', 'cancelled']);
  assert.deepEqual(order.properties.closureOutcome.enum, ['none', 'short', 'complete']);
  assert.ok(order.properties.cancellationReason);
  assert.equal(order.properties.cancellationReason.maxLength, 500);
  assert.equal(order.required.includes('cancellationReason'), false);
  assert.equal(order.required.includes('closureReason'), false);
});

test('P7-18: ninguna operación de pedidos declara 422', () => {
  for (const { key, operation } of purchaseOrderOperations()) {
    assert.equal(responseCodes(operation).includes(422), false, `${key} declara 422`);
    assert.equal(JSON.stringify(operation).includes('422'), false, `${key} contiene 422`);
  }
});

test('P7-19: las nueve operaciones de pedidos documentan 429', () => {
  for (const { key, operation } of purchaseOrderOperations()) {
    assert.ok(responseCodes(operation).includes(429), `${key} no documenta 429`);
  }
});

test('P7-20: numeración atómica única y versión optimista propia del pedido', () => {
  const order = openApiSpec.components.schemas.PurchaseOrderPublic;
  assert.equal(order.properties.orderNumber.type, 'integer');
  assert.equal(order.properties.orderNumber.minimum, 1);
  assert.ok(order.properties.orderNumber.description.includes('asignada una sola vez'));
  assert.equal(order.properties.version.type, 'integer');
  assert.equal(order.properties.version.minimum, 1);
  assert.ok(order.properties.version.description.includes('no es Product.version'));
  const confirm = purchaseOrderOperations().find(({ key }) => key === 'PATCH /api/purchase-orders/{id}/confirm').operation;
  assert.ok(confirm.description.includes('orderNumber'));
});

// ─────────────────────────────────────────────────────────────────────────
// I1, I2 e I3 de 09-reportes: contratos publicados sin alterar los previos.
// ─────────────────────────────────────────────────────────────────────────
test('I1-01: OpenAPI publica 55 operaciones y 42 rutas', () => {
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Reportes'), 'Falta tag Reportes');
  assertContracts(SALES_REPORT);
  assertContracts(TOP_PRODUCTS_REPORT);
  assertContracts(LOW_STOCK_REPORT);
  assert.equal(operations().length, TOTAL_OPERATIONS);
  assert.equal(Object.keys(openApiSpec.paths).length, 42);
  assert.equal(Object.keys(openApiSpec.paths['/api/reports/sales']).length, 1);
  assert.equal(Object.keys(openApiSpec.paths['/api/reports/top-products']).length, 1);
  assert.equal(Object.keys(openApiSpec.paths['/api/reports/low-stock']).length, 1);
});

test('I1-02: la operación de ventas usa solo sesión, es GET y documenta ADR-008', () => {
  const operation = openApiSpec.paths['/api/reports/sales'].get;
  assert.equal(operation.operationId, 'getSalesReport');
  assert.deepEqual(operation.security, [{ sessionCookie: [] }]);
  assert.equal(JSON.stringify(operation).includes('csrfToken'), false);
  assert.deepEqual(responseCodes(operation), [200, 400, 401, 403, 429, 500]);
  assert.equal(responseCodes(operation).includes(422), false);
  assert.equal(JSON.stringify(operation).includes('422'), false);

  const documented = JSON.stringify(operation);
  for (const text of [
    'Solo admin',
    'GET no exige CSRF',
    'ISO 8601',
    'UTC',
    '[from, to)',
    '366',
    'status: confirmed',
    'totalCents',
    'ADR-008'
  ]) {
    assert.ok(documented.includes(text), `Falta documentar ${text}`);
  }
});

test('I1-03: from/to son requeridos, page/limit opcionales y no hay filtros de I2/I3', () => {
  const params = openApiSpec.paths['/api/reports/sales'].get.parameters;
  assert.deepEqual(params.map((param) => `${param.in}:${param.name}`), [
    'query:from',
    'query:to',
    'query:page',
    'query:limit'
  ]);
  assert.equal(params[0].required, true);
  assert.equal(params[1].required, true);
  assert.equal(params[2].required, false);
  assert.equal(params[3].required, false);
  assert.equal(params[3].schema.maximum, 100);
  assert.equal(params[3].schema.default, 20);
  assert.equal(params[0].schema.format, 'date-time');
  assert.equal(params[1].schema.format, 'date-time');
});

test('I1-04: esquemas de centavos, resumen global y envelope paginado', () => {
  const schemas = openApiSpec.components.schemas;
  for (const name of ['SalesReportSummary', 'SalesReportDay', 'SalesReportResponse']) {
    assert.ok(schemas[name], `Falta esquema ${name}`);
    assert.equal(schemas[name].additionalProperties, false);
  }
  assert.deepEqual(schemas.SalesReportSummary.required, ['from', 'to', 'salesCount', 'revenueCents']);
  assert.equal(schemas.SalesReportSummary.properties.revenueCents.type, 'integer');
  assert.ok(schemas.SalesReportSummary.properties.revenueCents.description.includes('centavos enteros'));
  assert.deepEqual(schemas.SalesReportDay.required, ['date', 'salesCount', 'revenueCents']);
  assert.equal(schemas.SalesReportDay.properties.date.pattern, '^\\d{4}-\\d{2}-\\d{2}$');
  assert.deepEqual(schemas.SalesReportResponse.required, [
    'summary', 'items', 'page', 'limit', 'total', 'totalPages'
  ]);
  assert.equal(schemas.SalesReportResponse.properties.total.description.includes('Días UTC'), true);

  const example = openApiSpec.paths['/api/reports/sales'].get.responses[200].content['application/json'].example;
  assert.deepEqual(Object.keys(example), ['summary', 'items', 'page', 'limit', 'total', 'totalPages']);
  assert.equal(example.summary.revenueCents, 37500);
  assert.equal(example.total, 2);
  assert.equal(example.totalPages, 1);

  const reportText = JSON.stringify([schemas.SalesReportSummary, schemas.SalesReportDay, schemas.SalesReportResponse]);
  for (const technical of ['sellerId', 'paymentMethod', 'confirmation', 'subtotalCents']) {
    assert.equal(reportText.includes(technical), false, `El reporte no debe publicar ${technical}`);
  }
});

test('I2-01: la operación de ranking usa solo sesión, es GET y documenta ADR-008', () => {
  const operation = openApiSpec.paths['/api/reports/top-products'].get;
  assert.equal(operation.operationId, 'getTopProductsReport');
  assert.deepEqual(operation.security, [{ sessionCookie: [] }]);
  assert.equal(JSON.stringify(operation).includes('csrfToken'), false);
  assert.deepEqual(responseCodes(operation), [200, 400, 401, 403, 429, 500]);
  assert.equal(responseCodes(operation).includes(422), false);
  assert.equal(JSON.stringify(operation).includes('422'), false);

  const documented = JSON.stringify(operation);
  for (const text of [
    'Solo admin',
    'GET no exige CSRF',
    'ISO 8601',
    'UTC',
    '[from, to)',
    '366',
    'status: confirmed',
    'snapshot',
    'bruto',
    'no se prorratea',
    'ADR-008'
  ]) {
    assert.ok(documented.includes(text), `Falta documentar ${text}`);
  }
});

test('I2-02: fechas opcionales e indivisibles; limit default 10 y máx 100', () => {
  const params = openApiSpec.paths['/api/reports/top-products'].get.parameters;
  assert.deepEqual(params.map((param) => `${param.in}:${param.name}`), [
    'query:from',
    'query:to',
    'query:page',
    'query:limit'
  ]);
  assert.deepEqual(params.map((param) => param.required), [false, false, false, false]);
  assert.equal(params[0].schema.format, 'date-time');
  assert.equal(params[1].schema.format, 'date-time');
  assert.equal(params[2].schema.default, 1);
  assert.equal(params[3].schema.default, 10);
  assert.equal(params[3].schema.maximum, 100);
});

test('I2-03: esquemas del ranking con importe bruto y envelope sin campos técnicos', () => {
  const schemas = openApiSpec.components.schemas;
  for (const name of ['TopProduct', 'TopProductsReportResponse']) {
    assert.ok(schemas[name], `Falta esquema ${name}`);
    assert.equal(schemas[name].additionalProperties, false);
  }
  assert.deepEqual(schemas.TopProduct.required, [
    'productId', 'name', 'barcode', 'unitsSold', 'grossLineAmountCents'
  ]);
  assert.equal(schemas.TopProduct.properties.unitsSold.type, 'integer');
  assert.ok(schemas.TopProduct.properties.grossLineAmountCents.description.includes('Importe bruto'));
  assert.deepEqual(schemas.TopProductsReportResponse.required, [
    'items', 'page', 'limit', 'total', 'totalPages'
  ]);
  assert.equal(schemas.TopProductsReportResponse.properties.limit.default, 10);
  assert.ok(schemas.TopProductsReportResponse.properties.total.description.includes('productId'));

  const example = openApiSpec.paths['/api/reports/top-products'].get.responses[200]
    .content['application/json'].example;
  assert.deepEqual(Object.keys(example), ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(Object.keys(example.items[0]), [
    'productId', 'name', 'barcode', 'unitsSold', 'grossLineAmountCents'
  ]);
  const text = JSON.stringify([schemas.TopProduct, schemas.TopProductsReportResponse, example]);
  for (const technical of ['discount', 'sellerId', 'paymentMethod', 'confirmation', 'StockMovement']) {
    assert.equal(text.includes(technical), false, `El ranking no debe publicar ${technical}`);
  }
});

test('I3-01: la operación de stock bajo usa solo sesión, es GET y documenta ADR-008', () => {
  const operation = openApiSpec.paths['/api/reports/low-stock'].get;
  assert.equal(operation.operationId, 'getLowStockReport');
  assert.deepEqual(operation.security, [{ sessionCookie: [] }]);
  assert.equal(JSON.stringify(operation).includes('csrfToken'), false);
  assert.deepEqual(responseCodes(operation), [200, 400, 401, 403, 429, 500]);
  assert.equal(responseCodes(operation).includes(422), false);
  assert.equal(JSON.stringify(operation).includes('422'), false);

  const documented = JSON.stringify(operation);
  for (const text of [
    'Solo admin',
    'GET no exige CSRF',
    '`stock <= minStock`',
    'se excluyen',
    'antes de ordenar',
    'productos activos',
    'shortage = max(0, minStock - stock)',
    'stock negativo',
    'pendingInOrder = sum(max(0, ordered - received))',
    'status: pending',
    'draft',
    'received',
    'cancelled',
    'no se suma al stock',
    'sin fotografía transaccional',
    'ADR-008'
  ]) {
    assert.ok(documented.includes(text), `Falta documentar ${text}`);
  }
});

test('I3-02: solo page y limit, con default 20 y máximo 100', () => {
  const params = openApiSpec.paths['/api/reports/low-stock'].get.parameters;
  assert.deepEqual(params.map((param) => `${param.in}:${param.name}`), [
    'query:page',
    'query:limit'
  ]);
  assert.deepEqual(params.map((param) => param.required), [false, false]);
  assert.equal(params[0].schema.default, 1);
  assert.equal(params[1].schema.default, 20);
  assert.equal(params[1].schema.maximum, 100);

  const schema = openApiSpec.components.schemas.LowStockReportResponse;
  assert.equal(schema.properties.limit.default, 20);
  assert.equal(schema.properties.total.description.includes('productos activos'), true);
});

test('I3-03: esquemas públicos, ejemplo válido y sin campos internos', () => {
  const schemas = openApiSpec.components.schemas;
  assert.ok(schemas.LowStockProduct, 'Falta esquema LowStockProduct');
  assert.ok(schemas.LowStockReportResponse, 'Falta esquema LowStockReportResponse');
  assert.equal(schemas.LowStockProduct.additionalProperties, false);
  assert.equal(schemas.LowStockReportResponse.additionalProperties, false);
  assert.deepEqual(schemas.LowStockProduct.required, [
    'productId', 'name', 'barcode', 'stock', 'minStock', 'shortage', 'pendingInOrder'
  ]);
  assert.deepEqual(schemas.LowStockReportResponse.required, [
    'items', 'page', 'limit', 'total', 'totalPages'
  ]);
  assert.equal(schemas.LowStockProduct.properties.stock.description.includes('negativos'), true);
  assert.ok(schemas.LowStockProduct.properties.pendingInOrder.description.includes('pedidos pending'));

  const example = openApiSpec.paths['/api/reports/low-stock'].get.responses[200]
    .content['application/json'].example;
  assert.deepEqual(Object.keys(example), ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(Object.keys(example.items[0]), [
    'productId', 'name', 'barcode', 'stock', 'minStock', 'shortage', 'pendingInOrder'
  ]);
  assert.equal(example.items[0].stock, -5);
  assert.equal(example.items[0].shortage, 15);
  assert.equal(example.items[1].shortage, 1);
  assert.equal(example.items[2].stock, example.items[2].minStock);
  assert.equal(example.items[2].shortage, 0);
  assert.ok(example.items.every((item) => item.stock <= item.minStock));

  const text = JSON.stringify([schemas.LowStockProduct, schemas.LowStockReportResponse, example]);
  for (const technical of [
    'primarySupplier', 'suppliers', 'version', 'pendingOrderGuardRevision', 'stockRevision',
    'passwordHash', '"from"', '"to"', 'categoryId', 'supplierId'
  ]) {
    assert.equal(text.includes(technical), false, `El reporte no debe publicar ${technical}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────
// D31: corrección de la semántica OR/AND de seguridad sin tocar el contrato
// comercial ni auto-documentar /api/docs y /api/docs.json.
// ─────────────────────────────────────────────────────────────────────────
test('D31-01: los esquemas de seguridad siguen siendo válidos y completos', () => {
  const schemes = openApiSpec.components.securitySchemes;
  assert.deepEqual(Object.keys(schemes), ['sessionCookie', 'csrfToken']);
  assert.deepEqual(schemes.sessionCookie, {
    type: 'apiKey',
    in: 'cookie',
    name: 'minimarket_session',
    description: 'JWT HS256 firmado, HTTPOnly, vigente 8 horas.'
  });
  assert.equal(schemes.csrfToken.type, 'apiKey');
  assert.equal(schemes.csrfToken.in, 'header');
  assert.equal(schemes.csrfToken.name, 'X-CSRF-Token');
});

test('D31-02: cookie y CSRF son AND en las 28 mutaciones protegidas', () => {
  const withCsrf = operations().filter(({ operation }) =>
    securityKeys(operation).includes('csrfToken')
  );
  assert.equal(withCsrf.length, 28);
  for (const { key, method, operation } of withCsrf) {
    assert.ok(['post', 'patch', 'put', 'delete'].includes(method), `${key} no es mutación`);
    assert.ok(requiresSessionAndCsrf(operation), `${key} no expresa AND`);
    assert.equal(operation.security.length, 1, `${key} divide la seguridad en opciones OR`);
  }
});

test('D31-03: GET y rutas públicas no exigen CSRF', () => {
  for (const { key, method, operation } of operations()) {
    if (method === 'get') {
      assert.equal(securityKeys(operation).includes('csrfToken'), false, `${key} exige CSRF`);
    }
  }

  assert.deepEqual(securityKeys(openApiSpec.paths['/api/auth/login'].post), []);
  assert.deepEqual(openApiSpec.paths['/api/auth/login'].post.security, []);
  assert.equal(openApiSpec.paths['/api/health'].get.security, undefined);
  assert.deepEqual(securityKeys(openApiSpec.paths['/api/health'].get), []);
});

test('D31-04: la corrección conserva operaciones, paths y referencias', () => {
  assert.equal(operations().length, TOTAL_OPERATIONS);
  assert.equal(Object.keys(openApiSpec.paths).length, 42);
  assert.equal(openApiSpec.paths['/api/docs'], undefined);
  assert.equal(openApiSpec.paths['/api/docs.json'], undefined);
  assert.ok(openApiSpec.paths['/api/sales'].get, 'D32 agregó el listado contractual');
  assert.deepEqual(securityKeys(openApiSpec.paths['/api/sales'].get), ['sessionCookie']);

  const refs = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.$ref === 'string') refs.push(node.$ref);
    for (const value of Object.values(node)) walk(value);
  };
  walk(openApiSpec);
  assert.ok(refs.length > 200);
  for (const ref of refs) {
    let cursor = openApiSpec;
    for (const part of ref.slice(2).split('/')) {
      assert.ok(cursor && part in cursor, `$ref no resuelto: ${ref}`);
      cursor = cursor[part];
    }
  }
});

test('D31-05: la coherencia GET/POST/PATCH conserva permisos y cuerpos', () => {
  const pairs = [
    ['/api/categories', 'post'],
    ['/api/suppliers', 'post'],
    ['/api/products', 'post'],
    ['/api/purchase-orders', 'post'],
    ['/api/business-settings', 'patch']
  ];

  for (const [path, method] of pairs) {
    const mutation = openApiSpec.paths[path][method];
    assert.ok(requiresSessionAndCsrf(mutation), `${method.toUpperCase()} ${path}`);
    assert.deepEqual(securityKeys(openApiSpec.paths[path].get), ['sessionCookie']);
  }

  assert.ok(requiresSessionAndCsrf(openApiSpec.paths['/api/sales'].post));
  assert.deepEqual(securityKeys(openApiSpec.paths['/api/sales/{id}'].get), ['sessionCookie']);

  assert.deepEqual(
    securityKeys(openApiSpec.paths['/api/sales/{id}/cancel'].patch),
    ['csrfToken', 'sessionCookie']
  );
  assert.deepEqual(
    securityKeys(openApiSpec.paths['/api/sales/{id}/ticket'].get),
    ['sessionCookie']
  );
  assert.equal(openApiSpec.paths['/api/sales'].post.requestBody.required, true);
  assert.equal(openApiSpec.paths['/api/sales/{id}/ticket'].get.requestBody, undefined);
});

// ─────────────────────────────────────────────────────────────────────────
// D32: cierre del contrato literal `POST/GET /api/sales` sin tocar los
// permisos ya aprobados de detalle, ticket, cancelación ni el AND de D31.
// ─────────────────────────────────────────────────────────────────────────
test('D32-09: OpenAPI documenta GET /api/sales con 55 operaciones y 42 paths', () => {
  assertContracts(SALES_LIST);
  assert.equal(operations().length, TOTAL_OPERATIONS);
  assert.equal(Object.keys(openApiSpec.paths).length, 42);
  assert.equal(Object.keys(openApiSpec.paths['/api/sales']).length, 2);

  const operation = openApiSpec.paths['/api/sales'].get;
  assert.equal(operation.operationId, 'listSales');
  assert.equal(operation.requestBody, undefined);
  assert.deepEqual(securityKeys(operation), ['sessionCookie']);
  assert.equal(requiresSessionAndCsrf(operation), false);

  const documented = JSON.stringify(operation);
  for (const text of [
    'admin o seller', 'No exige CSRF', 'ADR-038', 'listado general', 'ventas propias',
    'createdAt DESC, _id DESC', 'confirmation', 'No escribe'
  ]) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  assert.equal(openApiSpec.paths['/api/docs'], undefined);
  assert.equal(openApiSpec.paths['/api/docs.json'], undefined);
});

test('ADR-038: OpenAPI documenta GET /api/sales/mine sin parámetros y solo para seller', () => {
  assertContracts(SALES_DASHBOARD);
  assert.equal(operations().length, TOTAL_OPERATIONS);
  assert.equal(Object.keys(openApiSpec.paths).length, 42);

  const operation = openApiSpec.paths['/api/sales/mine'].get;
  assert.equal(operation.operationId, 'getMySalesDashboard');
  assert.equal(operation.requestBody, undefined);
  assert.deepEqual(operation.parameters, undefined);
  assert.deepEqual(securityKeys(operation), ['sessionCookie']);
  assert.equal(requiresSessionAndCsrf(operation), false);

  const documented = JSON.stringify(operation);
  for (const text of [
    'ADR-038', 'solo lectura', 'seller', 'Sin CSRF', 'sin parámetros',
    'America/Argentina/Buenos_Aires', 'últimas', 'canceladas', '400 VALIDATION_ERROR'
  ]) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }

  const schema = openApiSpec.components.schemas.SellerDashboardResponse;
  assert.deepEqual(schema.required, ['summary', 'items']);
  assert.equal(schema.properties.summary.$ref, '#/components/schemas/SellerDashboardSummary');
  assert.equal(schema.properties.items.maxItems, 5);
  assert.equal(schema.properties.items.items.$ref, '#/components/schemas/SaleDetailResponse');
});

test('D32-10: el envelope de ventas es público, paginado y sin filtros nuevos', () => {
  const list = openApiSpec.components.schemas.SaleList;
  assert.equal(list.additionalProperties, false);
  assert.deepEqual(list.required, ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(Object.keys(list.properties), ['items', 'page', 'limit', 'total', 'totalPages']);
  assert.deepEqual(list.properties.items.items, { $ref: '#/components/schemas/SaleDetailResponse' });
  assert.equal(list.properties.page.default, 1);
  assert.equal(list.properties.limit.default, 20);
  assert.equal(list.properties.limit.maximum, 100);
  assert.equal(list.properties.total.minimum, 0);
  assert.equal(list.properties.totalPages.minimum, 0);

  const documented = JSON.stringify(list);
  for (const hidden of [
    'confirmation', 'priceRevision', 'stockRevision', 'idempotencyKey',
    'requestFingerprint', 'resultBody', 'token'
  ]) {
    assert.equal(documented.includes(hidden), false, `El envelope publica ${hidden}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────
// 13-stock-busqueda-productos: contrato aditivo de búsqueda por prefijo.
// ─────────────────────────────────────────────────────────────────────────
test('13-01: OpenAPI publica GET /api/products/search/barcode sin tocar los contratos previos', () => {
  assertContracts(BASELINE);
  assertContracts(PRODUCT_BARCODE_SEARCH);
  assert.equal(operations().length, TOTAL_OPERATIONS);
  assert.equal(Object.keys(openApiSpec.paths).length, 42);
  assert.ok(openApiSpec.tags.some((item) => item.name === 'Inventario'), 'Falta tag Inventario');

  const ids = operations().map(({ operation }) => operation.operationId).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, 'operationId repetido');

  const operation = openApiSpec.paths['/api/products/search/barcode'].get;
  assert.equal(operation.operationId, 'searchProductsByBarcode');
  assert.deepEqual(securityKeys(operation), ['sessionCookie']);
  assert.equal(requiresSessionAndCsrf(operation), false);
  assert.deepEqual(responseCodes(operation), [200, 400, 401, 403, 429, 500]);

  const barcode = operation.parameters.find((parameter) => parameter.name === 'barcode');
  assert.equal(barcode.required, true);
  assert.equal(barcode.schema.pattern, '^[A-Z0-9_-]{1,64}$');
  assert.equal(barcode.schema.maxLength, 64);
  assert.equal(
    (operation.parameters ?? []).map((parameter) => `${parameter.in}:${parameter.name}`).join(','),
    'query:page,query:limit,query:categoryId,query:supplierId,query:isActive,query:barcode'
  );

  const documented = JSON.stringify(operation);
  for (const text of ['prefijo anclado', 'NFKC', 'activos e inactivos', 'No modifica']) {
    assert.ok(documented.includes(text), `La descripción debe documentar ${text}`);
  }
  assert.equal(documented.includes('barcodeNormalized"'), false);
  assert.ok(openApiSpec.paths['/api/products/search'].get, 'Se perdió /api/products/search');
  assert.ok(openApiSpec.paths['/api/products/barcode/{code}'].get, 'Se perdió /barcode/:code');
});
