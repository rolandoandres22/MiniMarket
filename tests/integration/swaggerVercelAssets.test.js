import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import request from 'supertest';

import { buildApp } from '../helpers/buildApp.js';
import { handleWebRequest } from '../../src/vercelHandler.js';

const DIST_ASSETS = [
  ['swagger-ui.css', /text\/css/],
  ['swagger-ui-bundle.js', /javascript/],
  ['swagger-ui-standalone-preset.js', /javascript/]
];
const ASSETS = [
  ...DIST_ASSETS,
  ['swagger-ui-init.js', /javascript/]
];

const vercelConfig = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));

test('Vercel incluye los assets de swagger-ui-dist sin cambiar el rewrite de /api', () => {
  assert.equal(vercelConfig.functions['api/index.js'].includeFiles, 'node_modules/swagger-ui-dist/**');
  assert.deepEqual(vercelConfig.rewrites, [{ source: '/api/(.*)', destination: '/api/index' }]);

  for (const [asset] of DIST_ASSETS) {
    assert.ok(
      existsSync(new URL(`../../node_modules/swagger-ui-dist/${asset}`, import.meta.url)),
      `Falta el asset ${asset} en swagger-ui-dist`
    );
  }
});

test('GET /api/docs sirve HTML sin CSP y redirige la ruta sin barra final', async () => {
  const app = buildApp();
  const redirect = await request(app).get('/api/docs');
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.location, '/api/docs/');

  const response = await request(app).get('/api/docs/');
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
  assert.equal(response.headers['content-security-policy'], undefined);

  for (const [asset] of ASSETS) {
    assert.match(response.text, new RegExp(`\\./${asset.replaceAll('.', '\\.')}`), `Falta referencia a ${asset}`);
  }
});

test('Los assets referenciados por Swagger UI responden con su tipo MIME por Express', async () => {
  const app = buildApp();

  for (const [asset, contentType] of ASSETS) {
    const response = await request(app).get(`/api/docs/${asset}`);
    assert.equal(response.status, 200, `${asset} respondió ${response.status}`);
    assert.match(response.headers['content-type'], contentType, `${asset} tiene tipo incorrecto`);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.ok(response.text.length > 100, `${asset} tiene un cuerpo vacío o es HTML de fallback`);
    assert.doesNotMatch(response.text, /^<!-- HTML for static distribution bundle build -->/, `${asset} devolvió el HTML de la UI`);
  }
});

test('El adaptador de Vercel preserva el HTML, los assets y sus cabeceras', async () => {
  const app = buildApp();

  const html = await handleWebRequest(app, new Request('https://example.vercel.app/api/docs/'));
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.equal(html.headers.get('content-security-policy'), null);

  for (const [asset, contentType] of ASSETS) {
    const response = await handleWebRequest(app, new Request(`https://example.vercel.app/api/docs/${asset}`));
    assert.equal(response.status, 200, `${asset} respondió ${response.status}`);
    assert.match(response.headers.get('content-type'), contentType, `${asset} tiene tipo incorrecto`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((await response.text()).length > 100, `${asset} tiene un cuerpo vacío o es HTML de fallback`);
  }
});

test('El documento OpenAPI usa el mismo origen y conserva la CSP global', async () => {
  const app = buildApp();
  const response = await request(app).get('/api/docs.json');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.deepEqual(response.body.servers, [{ url: '/', description: 'Mismo origen (local o despliegue)' }]);
  assert.ok(response.body.paths['/api/health']);
  assert.ok(response.body.components.schemas.ErrorResponse);
  assert.equal(Object.keys(response.body.paths).length, 42);
  const operations = Object.values(response.body.paths).flatMap((pathItem) =>
    ['get', 'post', 'put', 'patch', 'delete'].filter((method) => pathItem[method])
  );
  assert.equal(operations.length, 55);
});
