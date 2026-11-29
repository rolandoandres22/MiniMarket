import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));

describe('configuración de Vercel', () => {
  it('sirve el frontend como output y mantiene Framework Preset Other', () => {
    assert.equal(config.framework, null);
    assert.equal(config.outputDirectory, 'frontend');
    assert.ok(fs.existsSync(path.join(ROOT, config.outputDirectory, 'index.html')));
  });

  it('envía /api/* a la Function existente sin catch-all hacia index.html', () => {
    const rewrite = config.rewrites?.find((rule) => rule.source === '/api/(.*)');
    assert.ok(rewrite, 'Falta el rewrite de /api/(.*)');
    assert.equal(rewrite.destination, '/api/index');
    assert.ok(fs.existsSync(path.join(ROOT, 'api', 'index.js')));
    assert.ok(
      !config.rewrites.some((rule) => rule.destination?.includes('index.html')),
      'No se debe ocultar un 404 de la API detrás del frontend'
    );
  });

  it('la Function no ejecuta listen ni desconecta Mongoose por request', () => {
    const handler = fs.readFileSync(path.join(ROOT, 'api', 'index.js'), 'utf8');
    const adapter = fs.readFileSync(path.join(ROOT, 'src', 'vercelHandler.js'), 'utf8');
    assert.match(handler, /export const config/);
    assert.match(handler, /export default \{[\s\S]*async fetch\(request\)/);
    assert.doesNotMatch(adapter, /^\s*app\.listen\(/m);
    assert.doesNotMatch(adapter, /disconnectDatabase/);
  });
});
