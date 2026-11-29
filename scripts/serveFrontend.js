import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Servidor estático de desarrollo para `frontend/` con proxy explícito a la
 * API real. No sustituye al servidor de Vercel ni a `src/server.js`.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_ROOT = path.join(ROOT, 'frontend');
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT ?? 5173);
const API_PORT = Number(process.env.API_PORT ?? process.env.PORT ?? 3000);

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

function sendText(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

function serveStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  let decoded;

  try {
    decoded = decodeURIComponent(requested);
  } catch {
    sendText(res, 400, 'Ruta inválida');
    return;
  }

  const target = path.resolve(FRONTEND_ROOT, `.${decoded}`);
  if (target !== FRONTEND_ROOT && !target.startsWith(`${FRONTEND_ROOT}${path.sep}`)) {
    sendText(res, 403, 'Acceso denegado');
    return;
  }

  fs.stat(target, (statError, stats) => {
    if (statError || !stats.isFile()) {
      sendText(res, 404, 'No encontrado');
      return;
    }

    const extension = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[extension] ?? 'application/octet-stream',
      'Content-Length': stats.size,
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(target).pipe(res);
  });
}

function proxyApi(req, res) {
  const headers = { ...req.headers };
  delete headers.host;
  headers.host = `127.0.0.1:${API_PORT}`;

  const upstream = http.request(
    {
      hostname: '127.0.0.1',
      port: API_PORT,
      method: req.method,
      path: req.url,
      headers
    },
    (response) => {
      const forwarded = { ...response.headers };
      delete forwarded.connection;
      delete forwarded['keep-alive'];
      delete forwarded['transfer-encoding'];
      res.writeHead(response.statusCode ?? 502, forwarded);
      response.pipe(res);
    }
  );

  upstream.on('error', () => {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'La API local no está disponible',
          details: []
        }
      })
    );
  });

  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', `http://localhost:${FRONTEND_PORT}`).pathname;

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    proxyApi(req, res);
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(FRONTEND_PORT, () => {
  console.log(`[frontend] http://localhost:${FRONTEND_PORT} (API local :${API_PORT})`);
});

function stop() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
