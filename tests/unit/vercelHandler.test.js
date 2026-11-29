import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { handleWebRequest } from '../../src/vercelHandler.js';

/** App Express mínima: suficiente para verificar el puente Web <-> Node. */
function echoApp(req, res) {
  let rawBody = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    rawBody += chunk;
  });
  req.on('end', () => {
    res.statusCode = 201;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Set-Cookie', [
      'XSRF-TOKEN=token-de-prueba; Path=/; SameSite=Lax',
      'minimarket_session=jwt-de-prueba; Path=/api; HttpOnly; SameSite=Lax'
    ]);
    res.end(
      JSON.stringify({
        method: req.method,
        url: req.url,
        body: rawBody,
        cookie: req.headers.cookie ?? null,
        contentType: req.headers['content-type'] ?? null,
        forwardedFor: req.headers['x-forwarded-for'] ?? null,
        ip: req.ip ?? req.socket.remoteAddress ?? null
      })
    );
  });
}

describe('adaptador Vercel (Web Request -> Express -> Web Response)', () => {
  it('conserva método, query, cuerpo y cookies de entrada', async () => {
    const request = new Request('https://minimarket.vercel.app/api/health?x=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: 'XSRF-TOKEN=token-de-prueba'
      },
      body: JSON.stringify({ ok: true })
    });

    const response = await handleWebRequest(echoApp, request);
    const payload = await response.json();

    assert.equal(response.status, 201);
    assert.equal(payload.method, 'POST');
    assert.equal(payload.url, '/api/health?x=1');
    assert.deepEqual(payload.body, '{"ok":true}');
    assert.equal(payload.cookie, 'XSRF-TOKEN=token-de-prueba');
    assert.equal(payload.contentType, 'application/json');
  });

  it('propaga todas las Set-Cookie y elimina cabeceras hop-by-hop', async () => {
    const request = new Request('https://minimarket.vercel.app/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });

    const response = await handleWebRequest(echoApp, request);
    const cookies = response.headers.getSetCookie();

    assert.equal(cookies.length, 2);
    assert.match(cookies[0], /^XSRF-TOKEN=/);
    assert.match(cookies[1], /HttpOnly/);
    assert.equal(response.headers.get('transfer-encoding'), null);
    assert.equal(response.headers.get('connection'), null);
  });

  it('acepta GET sin cuerpo y conserva 404 de la API', async () => {
    const notFoundApp = (_req, res) => {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No encontrado', details: [] } }));
    };

    const response = await handleWebRequest(
      notFoundApp,
      new Request('https://minimarket.vercel.app/api/ruta-inexistente')
    );

    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'NOT_FOUND');
  });

  it('devuelve binarios PDF sin alterar bytes ni Content-Disposition', async () => {
    const pdf = Buffer.from('%PDF-1.4\ncontenido-de-prueba\n%%EOF');
    const pdfApp = (_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="V-0001.pdf"');
      res.end(pdf);
    };

    const response = await handleWebRequest(
      pdfApp,
      new Request('https://minimarket.vercel.app/api/sales/abc/ticket')
    );
    const received = Buffer.from(await response.arrayBuffer());

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(response.headers.get('content-disposition'), 'inline; filename="V-0001.pdf"');
    assert.deepEqual(received, pdf);
  });

  it('usa la IP provista por la plataforma sin reenviar X-Forwarded-For a Express', async () => {
    const request = new Request('https://minimarket.vercel.app/api/health', {
      headers: { 'x-forwarded-for': '203.0.113.7' }
    });

    const response = await handleWebRequest(echoApp, request);
    const payload = await response.json();

    assert.equal(payload.ip, '203.0.113.7');
    assert.equal(payload.forwardedFor, null);
  });

  it('no envía cuerpo en respuestas 204', async () => {
    const emptyApp = (_req, res) => {
      res.statusCode = 204;
      res.end();
    };

    const response = await handleWebRequest(
      emptyApp,
      new Request('https://minimarket.vercel.app/api/auth/logout', { method: 'POST' })
    );

    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
  });
});
