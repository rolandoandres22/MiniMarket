import { EventEmitter } from 'node:events';
import { IncomingMessage, ServerResponse } from 'node:http';

import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDatabase } from './config/database.js';
import { createApp } from './app.js';

/**
 * Puente mínimo entre el Web Handler de Vercel (Request/Response) y la app
 * Express ya existente. No llama a `app.listen()` ni abre un servidor HTTP:
 * solo traduce la request, invoca Express y devuelve la respuesta completa.
 */

// IMPORTANTE: adaptador Vercel que reenvía la app de Express como handler serverless.
// IMPORTANTE: la plataforma entrega una Web Request y espera una Web Response, por eso
// IMPORTANTE: se simula un socket, se captura la salida y se convierte al final.

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length'
];

let runtimePromise;

/**
 * Escribe en stderr solo el nombre del evento, sin valores de configuración.
 * @param {string} message Texto del evento a registrar.
 * @returns {void}
 */
function safeLog(message) {
  // No se registran valores de configuración: solo el nombre del evento.
  console.error(`[vercel] ${message}`);
}

/**
 * Sustituye en un texto todas las apariciones de los secretos indicados.
 * Ignora los valores vacíos para no reemplazar el texto completo por accidente.
 * @param {*} text Texto original o valor convertible a texto.
 * @param {Array} secrets Valores sensibles que deben quedar ocultos.
 * @returns {string} Texto con esos valores reemplazados por `[REDACTED]`.
 */
function redactSecrets(text, secrets) {
  let result = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      result = result.split(secret).join('[REDACTED]');
    }
  }
  return result;
}

/**
 * Construye la app una sola vez por instancia de función.
 * Carga y valida el entorno, crea el registrador, conecta a MongoDB y arma la
 * app igual que el servidor local. Guarda además, como propiedad no enumerable,
 * un objeto inmutable con el entorno y los orígenes CORS.
 * @returns {Promise<Object>} La app Express ya inicializada.
 */
async function buildRuntime() {
  const config = loadEnv(process.env);
  const logger = createLogger({ level: config.logLevel });

  await connectDatabase(config.mongodbUri, logger);

  const app = createApp({
    corsOrigins: config.corsOrigins,
    rateLimitWindowMs: config.rateLimitWindowMs,
    rateLimitMax: config.rateLimitMax,
    loginRateLimitWindowMs: config.loginRateLimitWindowMs,
    loginRateLimitMax: config.loginRateLimitMax,
    jwtSecret: config.jwtSecret,
    nodeEnv: config.nodeEnv,
    csrfCookieDomain: config.csrfCookieDomain,
    trustProxy: config.trustProxy,
    logger
  });

  Object.defineProperty(app, 'minimarketConfig', {
    value: Object.freeze({ nodeEnv: config.nodeEnv, corsOrigins: config.corsOrigins }),
    enumerable: false
  });

  return app;
}

/**
 * Devuelve la app cacheada y la construye solo en la primera invocación.
 * La promesa se asigna antes de esperar para que dos invocaciones concurrentes
 * no abran dos conexiones a MongoDB. Si falla, limpia la caché, registra el error
 * con los secretos enmascarados y vuelve a lanzarlo.
 * @returns {Promise<Object>} La promesa compartida que resuelve a la app Express.
 * @throws {*} El error original de inicialización cuando falla la construcción.
 */
export async function getVercelApp() {
  if (!runtimePromise) {
    runtimePromise = buildRuntime().catch((error) => {
      runtimePromise = undefined;
      const secrets = [process.env.MONGODB_URI, process.env.JWT_SECRET].filter(Boolean);
      const details = error?.messages?.join(' ') ?? error?.name ?? 'unknown_error';
      safeLog(`runtime_failed ${redactSecrets(details, secrets)}`);
      throw error;
    });
  }

  return runtimePromise;
}

/**
 * Descarta la app cacheada sin desconectar Mongoose; se usa solo en pruebas.
 * Fuerza así una nueva inicialización en la siguiente petición de la app.
 * @returns {void}
 */
export function resetVercelAppCache() {
  runtimePromise = undefined;
}

/**
 * Convierte las cabeceras Web en un objeto plano apto para `IncomingMessage`.
 * Pasa cada nombre a minúsculas, conserva `set-cookie` como arreglo para no
 * perder cookies repetidas y completa `host` desde la URL cuando no viene.
 * @param {Headers} webHeaders Cabeceras de la Web Request recibida.
 * @param {URL} requestUrl URL de la solicitud, usada como fuente del host.
 * @returns {Object} Mapa de cabeceras con claves en minúsculas.
 */
function toNodeHeaders(webHeaders, requestUrl) {
  const headers = Object.create(null);

  for (const [name, value] of webHeaders.entries()) {
    const key = name.toLowerCase();
    headers[key] = key === 'set-cookie' ? [value] : value;
  }

  if (!headers.host) {
    headers.host = requestUrl.host;
  }

  return headers;
}

/**
 * Crea un socket simulado para que Express escriba su respuesta en memoria.
 * Es un `EventEmitter` con la IP remota y los métodos que `ServerResponse`
 * espera; cada fragmento escrito se emite como evento `__chunk`.
 * @param {string} [remoteAddress] IP pública del cliente, tomada del proxy.
 * @returns {EventEmitter} Socket falso listo para asignar al `IncomingMessage`.
 */
function createFakeSocket(remoteAddress) {
  const socket = new EventEmitter();
  socket.remoteAddress = remoteAddress || undefined;
  socket.localAddress = '127.0.0.1';
  socket.encrypted = false;
  socket.writable = true;
  // `body-parser` consulta esta señal antes de leer: sin ella interpreta que la
  // request ya fue consumida y descarta el cuerpo que el adaptador empujó.
  socket.readable = true;
  socket.destroyed = false;
  // `OutgoingMessage.end()` escribe `_writableState.corked` al terminar una
  // respuesta. Sin esta señal, las respuestas por stream (por ejemplo los
  // assets estáticos de Swagger UI servidos con `res.sendFile`) lanzan un
  // error asíncrono después de haber entregado los bytes.
  socket._writableState = { corked: 0 };

  /**
   * Captura un fragmento de la respuesta y lo emite como Buffer para recomponerla.
   * Acepta texto o Buffer y avisa al callback cuando termina la escritura simulada.
   * @param {Buffer|string} chunk Fragmento emitido por Express.
   * @param {string|Function} [encoding] Codificación, o callback si se omite.
   * @param {Function} [callback] Función a invocar al terminar.
   * @returns {boolean} `true`, para imitar una escritura correcta.
   */
  socket.write = (chunk, encoding, callback) => {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8');
    socket.emit('__chunk', buffer);
    if (typeof callback === 'function') callback();
    return true;
  };

  /**
   * No hace nada: agrupar escrituras no tiene efecto en un socket en memoria.
   * @returns {void}
   */
  socket.cork = () => {};
  /**
   * No hace nada: acompaña a `cork`, porque no hay escrituras reales que liberar.
   * @returns {void}
   */
  socket.uncork = () => {};
  /**
   * No configura TCP: solo devuelve el socket para cumplir la interfaz de Node.
   * @returns {EventEmitter} El propio socket simulado.
   */
  socket.setNoDelay = () => socket;
  /**
   * No activa keep-alive: devuelve el socket para mantener la misma interfaz.
   * @returns {EventEmitter} El propio socket simulado.
   */
  socket.setKeepAlive = () => socket;
  /**
   * No aplica un tiempo de espera: no hay conexión real que controlar.
   * @returns {EventEmitter} El propio socket simulado.
   */
  socket.setTimeout = () => socket;
  /**
   * No cierra nada: no existe una conexión real que derribar.
   * @returns {void}
   */
  socket.destroy = () => {};
  /**
   * Escribe el último fragmento si hay uno, marca el socket como no escribible
   * y avisa al callback para dar por terminada la respuesta simulada.
   * @param {Buffer|string} [chunk] Último fragmento opcional.
   * @param {string|Function} [encoding] Codificación, o callback si se omite.
   * @param {Function} [callback] Función a invocar al terminar.
   * @returns {EventEmitter} El propio socket simulado.
   */
  socket.end = (chunk, encoding, callback) => {
    if (chunk) socket.write(chunk, encoding);
    socket.writable = false;
    if (typeof callback === 'function') callback();
    return socket;
  };

  return socket;
}

/**
 * Decodifica chunked por si alguna respuesta Express no fija Content-Length.
 * Recorre las líneas de tamaño en hexadecimal y concatena los fragmentos hasta
 * encontrar el bloque final de tamaño cero; lo demás se ignora sin lanzar errores.
 * @param {Buffer} buffer Cuerpo crudo que puede traer fragmentos chunked.
 * @returns {Buffer} Un único Buffer con los fragmentos unidos.
 */
function decodeChunked(buffer) {
  const chunks = [];
  let position = 0;

  while (position < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', position);
    if (lineEnd === -1) break;

    const size = Number.parseInt(buffer.subarray(position, lineEnd).toString('latin1').split(';')[0], 16);
    if (!Number.isFinite(size)) break;
    position = lineEnd + 2;
    if (size === 0) break;

    chunks.push(buffer.subarray(position, position + size));
    position += size + 2;
  }

  return Buffer.concat(chunks);
}

/**
 * `ServerResponse` escribe la respuesta HTTP completa en el socket simulado:
 * línea de estado, cabeceras y cuerpo. Se reconstruye una Web Response desde
 * esos bytes para conservar el status real y las Set-Cookie múltiples.
 * Descarta las cabeceras salto a salto y ajusta el cuerpo para HEAD, 204 y 304,
 * además de decodificar la transferencia chunked cuando aparece.
 * @param {Buffer[]} chunks Fragmentos crudos capturados del socket.
 * @param {string} method Método HTTP de la solicitud original.
 * @returns {Response} Respuesta Web lista para devolver a Vercel.
 * @throws {Error} Si falta el separador que marca el fin de las cabeceras.
 */
function toWebResponse(chunks, method) {
  const raw = Buffer.concat(chunks);
  const headerEnd = raw.indexOf('\r\n\r\n');
  if (headerEnd === -1) {
    throw new Error('Respuesta Express incompleta: falta el fin de las cabeceras');
  }

  const lines = raw.subarray(0, headerEnd).toString('latin1').split('\r\n');
  const status = Number(lines[0]?.split(' ')[1]) || 200;
  const headers = new Headers();

  for (const line of lines.slice(1)) {
    const separator = line.indexOf(':');
    if (separator === -1) continue;

    const name = line.slice(0, separator).trim().toLowerCase();
    if (HOP_BY_HOP_HEADERS.includes(name)) continue;
    headers.append(name, line.slice(separator + 1).trim());
  }

  let body = raw.subarray(headerEnd + 4);
  if (headers.get('transfer-encoding')?.toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
    headers.delete('transfer-encoding');
  }
  headers.delete('content-length');

  const hasBody = method !== 'HEAD' && ![204, 304].includes(status) && body.length > 0;
  return new Response(hasBody ? body : null, { status, headers });
}

/**
 * Ejecuta una app Express con una Web Request de Vercel.
 * Exportada por separado para poder probarla sin MongoDB ni variables de entorno.
 * Traduce la entrada a `IncomingMessage`, prepara el socket falso y una
 * `ServerResponse`, envía el cuerpo cuando el método lo permite y resuelve con
 * la Web Response reconstruida al terminar `finish`.
 * @param {Object} app Función app de Express ya inicializada.
 * @param {Request} webRequest Web Request entregada por la plataforma.
 * @returns {Promise<Response>} La respuesta web convertida desde la salida de Express.
 */
export function handleWebRequest(app, webRequest) {
  const requestUrl = new URL(webRequest.url);
  const headers = toNodeHeaders(webRequest.headers, requestUrl);

  // En Vercel, X-Forwarded-For es escrito por la plataforma (no confía en el
  // valor del cliente). Se toma la IP pública de ahí para el socket simulado y
  // se quita la cabecera antes de pasarla a Express: con `trust proxy = false`
  // express-rate-limit advierte si la ve presente. El fallback evita un
  // `req.ip` undefined. Fuera de Vercel se debe usar `src/server.js`.
  const remoteAddress = headers['x-forwarded-for']?.split(',')[0]?.trim() || '127.0.0.1';
  for (const name of ['x-forwarded-for', 'x-vercel-forwarded-for', 'x-real-ip', 'forwarded']) {
    delete headers[name];
  }
  const socket = createFakeSocket(remoteAddress);

  const req = new IncomingMessage(socket);
  req.method = webRequest.method;
  req.url = `${requestUrl.pathname}${requestUrl.search}`;
  req.headers = headers;
  req.httpVersion = '1.1';
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;
  req.socket = socket;
  req.connection = socket;

  const res = new ServerResponse(req);

  return new Promise((resolve, reject) => {
    const chunks = [];
    socket.on('__chunk', (chunk) => chunks.push(chunk));

    res.once('finish', () => {
      try {
        resolve(toWebResponse(chunks, req.method));
      } catch (error) {
        reject(error);
      } finally {
        res.detachSocket?.(socket);
      }
    });
    res.once('error', reject);

    res.assignSocket(socket);

    /**
     * Empuja el cuerpo de la Web Request al stream de Express, si el método lo admite.
     * GET y HEAD no llevan cuerpo: en esos casos solo se cierra el stream con `null`.
     * La longitud se deriva de los bytes reales porque la Web Request no siempre
     * expone `content-length`; sin esa señal `body-parser` descarta el cuerpo.
     * @returns {Promise<void>} Se resuelve cuando el cuerpo se envió y se cerró.
     */
    const sendBody = async () => {
      if (webRequest.method !== 'GET' && webRequest.method !== 'HEAD') {
        const buffer = Buffer.from(await webRequest.arrayBuffer());
        if (buffer.length > 0) {
          req.push(buffer);
          headers['content-length'] = String(Buffer.byteLength(buffer));
        } else {
          // `content-length: 0` cuenta como cuerpo para `type-is`; sin él,
          // Express conserva la ausencia de body en lugar de inventar `{}`.
          delete headers['content-length'];
        }
      }
      // Los bytes empujados no tienen framings HTTP: anunciar chunked aquí haría
      // que Express intentara decodificar un cuerpo que ya viene en claro.
      delete headers['transfer-encoding'];
      req.push(null);
    };

    sendBody().then(
      () => app(req, res),
      (error) => {
        res.destroy(error);
        reject(error);
      }
    );
  });
}
