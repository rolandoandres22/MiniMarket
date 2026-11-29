import { createHmac, timingSafeEqual } from 'node:crypto';

import { HttpError } from './httpError.js';
import { canonicalizeJsonValue } from './inventoryIdempotency.js';
import { sortSaleItems } from './salesFingerprint.js';

// IMPORTANTE: el token lleva firmadas las revisiones de precio y stock del preview.
// Compararlas al confirmar evita vender sobre datos distintos a los revisados,
// incluso si el precio actual volvió a su valor original (A→B→A).
/**
 * Codec del `revisionToken` de preview (I1.14/I1.15, diseño §4).
 *
 * Formato: `<B64URL(payload canónico)>.<expEpochMs>.<HMAC_SHA256_HEX>`
 * La firma sobre `"<segmento1>.<segmento2>"` da integridad y autenticidad
 * condicionadas a la clave derivada de JWT_SECRET. NO cifra: el payload es
 * legible en Base64URL, aunque las revisiones no se publican como propiedades
 * JSON independientes. Ni el token ni la clave se loguean.
 */
export const SALES_PREVIEW_TTL_MS = 10 * 60 * 1000;
export const REVISION_TOKEN_VERSION = 1;
export const REVISION_TOKEN_OP = 'sales.preview';
const KEY_DERIVATION_LABEL = 'sales.preview|v1';
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const B64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const HMAC_HEX_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Exige que JWT_SECRET esté configurado antes de derivar claves de firma.
 *
 * @param {*} jwtSecret - Valor del secreto de autenticación del entorno.
 * @returns {void}
 * @throws {HttpError} Error 500 si el secreto falta o no es una cadena no vacía.
 */
function requireSecret(jwtSecret) {
  if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
    throw new HttpError(500, 'INTERNAL_ERROR', 'Configuración de autenticación incompleta');
  }
}

/**
 * Misma disciplina derivada de ADR-001: rotar JWT_SECRET invalida los previews.
 *
 * @param {string} jwtSecret - Secreto base del que se deriva la clave.
 * @returns {Buffer} Clave HMAC-SHA256 ligada a esta operación.
 * @throws {HttpError} Si el secreto no está configurado.
 */
export function derivePreviewKey(jwtSecret) {
  requireSecret(jwtSecret);
  return createHmac('sha256', jwtSecret).update(KEY_DERIVATION_LABEL).digest();
}

/**
 * Firma un texto con HMAC-SHA256 y entrega el resumen en hexadecimal.
 *
 * @param {string} signingInput - Segmentos payload y exp que se firman juntos.
 * @param {Buffer} key - Clave derivada del secreto JWT.
 * @returns {string} Firma hexadecimal de 64 caracteres.
 */
function sign(signingInput, key) {
  return createHmac('sha256', key).update(signingInput).digest('hex');
}

/**
 * Indica si un valor es un entero representable sin pérdida de precisión.
 *
 * @param {*} value - Valor que se quiere comprobar.
 * @returns {boolean} true si Number.isSafeInteger lo acepta.
 */
function isSafeInteger(value) {
  return Number.isSafeInteger(value);
}

/**
 * Valida un renglón del payload y devuelve únicamente sus campos canónicos.
 *
 * @param {*} item - Renglón con productId, cantidades, importes y revisiones.
 * @param {string} field - Nombre del campo usado en los mensajes de error.
 * @returns {Object} Renglón con productId en minúsculas y sus enteros seguros.
 * @throws {TypeError} Si el objeto, el productId o alguno de los enteros es inválido.
 */
function normalizeItem(item, field) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new TypeError(`${field} debe ser un objeto`);
  }
  if (typeof item.productId !== 'string' || !OBJECT_ID_PATTERN.test(item.productId)) {
    throw new TypeError(`${field}.productId no es válido`);
  }
  for (const name of ['quantity', 'unitPriceCents', 'priceRevision', 'stockRevision', 'deficitFinal']) {
    if (!isSafeInteger(item[name])) {
      throw new TypeError(`${field}.${name} debe ser un entero seguro`);
    }
  }
  return {
    productId: item.productId.toLowerCase(),
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    priceRevision: item.priceRevision,
    stockRevision: item.stockRevision,
    deficitFinal: item.deficitFinal
  };
}

/**
 * Valida los datos del preview y arma las claims canónicas que se firmarán.
 *
 * @param {*} payload - Datos del preview recibidos del cliente.
 * @param {number} now - Marca de tiempo actual en milisegundos.
 * @param {number} ttlMs - Vigencia del token en milisegundos.
 * @returns {Object} Claims con versión, operación, iat, exp e ítems normalizados.
 * @throws {TypeError} Si las claims obligatorias o los tiempos son inválidos.
 */
function buildPayload(payload, now, ttlMs) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('payload debe ser un objeto');
  }
  if (!isSafeInteger(now) || !isSafeInteger(ttlMs) || ttlMs <= 0) {
    throw new TypeError('now y ttlMs deben ser enteros seguros válidos');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new TypeError('sub es obligatorio');
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new TypeError('items debe ser un arreglo no vacío');
  }
  if (!payload.discount || typeof payload.discount !== 'object' || Array.isArray(payload.discount)) {
    throw new TypeError('discount es obligatorio');
  }
  if (typeof payload.paymentMethod !== 'string' || payload.paymentMethod.length === 0) {
    throw new TypeError('paymentMethod es obligatorio');
  }
  if (typeof payload.acceptsNegativeStock !== 'boolean') {
    throw new TypeError('acceptsNegativeStock debe ser booleano');
  }
  if (typeof payload.previewFingerprint !== 'string' || payload.previewFingerprint.length === 0) {
    throw new TypeError('previewFingerprint es obligatorio');
  }

  return {
    v: REVISION_TOKEN_VERSION,
    op: REVISION_TOKEN_OP,
    sub: payload.sub,
    iat: now,
    exp: now + ttlMs,
    items: sortSaleItems(payload.items).map((item) => normalizeItem(item, 'items[]')),
    discount: payload.discount,
    paymentMethod: payload.paymentMethod,
    acceptsNegativeStock: payload.acceptsNegativeStock,
    previewFingerprint: payload.previewFingerprint
  };
}

/**
 * Emite el token de preview firmando el payload canónico y su expiración.
 *
 * @param {Object} [args={}] - Argumentos de emisión del token.
 * @param {*} args.payload - Datos del preview que se firmarán.
 * @param {string} args.jwtSecret - Secreto usado para derivar la clave.
 * @param {number} [args.now=Date.now()] - Marca de tiempo actual en milisegundos.
 * @param {number} [args.ttlMs=SALES_PREVIEW_TTL_MS] - Vigencia en milisegundos.
 * @returns {string} Token `<payload>.<exp>.<firma>` en Base64URL y hexadecimal.
 */
export function issueRevisionToken({
  payload,
  jwtSecret,
  now = Date.now(),
  ttlMs = SALES_PREVIEW_TTL_MS
} = {}) {
  const key = derivePreviewKey(jwtSecret);
  const claims = buildPayload(payload, now, ttlMs);
  const canonicalPayload = canonicalizeJsonValue(claims);
  const payloadSegment = Buffer.from(canonicalPayload, 'utf8').toString('base64url');
  const expSegment = String(claims.exp);
  const signature = sign(`${payloadSegment}.${expSegment}`, key);
  return `${payloadSegment}.${expSegment}.${signature}`;
}

/**
 * Verifica forma, canonicidad, firma en tiempo constante, expiración, versión,
 * operación y usuario. Devuelve el payload firmado o `null` si algo falla;
 * nunca lanza detalles que puedan filtrar el token o la clave.
 *
 * @param {*} token - Token recibido del cliente.
 * @param {Object} [options={}] - Opciones de verificación.
 * @param {string} options.jwtSecret - Secreto usado para comprobar la firma.
 * @param {number} [options.now=Date.now()] - Marca de tiempo actual en milisegundos.
 * @param {string} [options.subject] - Usuario al que debe pertenecer el token.
 * @returns {Object|null} Payload firmado o null si cualquier comprobación falla.
 */
export function verifyRevisionToken(token, { jwtSecret, now = Date.now(), subject } = {}) {
  if (typeof token !== 'string' || !isSafeInteger(now)) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [payloadSegment, expSegment, signature] = parts;
  if (
    !B64URL_PATTERN.test(payloadSegment) ||
    !/^\d+$/.test(expSegment) ||
    !HMAC_HEX_PATTERN.test(signature)
  ) {
    return null;
  }

  let decoded;
  let payload;
  try {
    const buffer = Buffer.from(payloadSegment, 'base64url');
    decoded = buffer.toString('utf8');
    if (buffer.toString('base64url') !== payloadSegment) {
      return null;
    }
    payload = JSON.parse(decoded);
  } catch {
    return null;
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  // Canonicidad estricta: no se acepta un payload firmado con otra
  // serialización que luego se interprete de manera distinta.
  if (canonicalizeJsonValue(payload) !== decoded) {
    return null;
  }

  if (
    payload.v !== REVISION_TOKEN_VERSION ||
    payload.op !== REVISION_TOKEN_OP ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    !isSafeInteger(payload.iat) ||
    !isSafeInteger(payload.exp) ||
    payload.exp <= payload.iat ||
    payload.exp <= now
  ) {
    return null;
  }
  if (subject !== undefined && payload.sub !== subject) {
    return null;
  }
  if (String(payload.exp) !== expSegment) {
    return null;
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return null;
  }
  try {
    for (const item of payload.items) {
      normalizeItem(item, 'items[]');
    }
  } catch {
    return null;
  }

  let key;
  try {
    key = derivePreviewKey(jwtSecret);
  } catch {
    return null;
  }

  // La firma se compara como cadena hexadecimal: ambos buffers tienen 64 bytes.
  const expected = Buffer.from(sign(`${payloadSegment}.${expSegment}`, key), 'utf8');
  const received = Buffer.from(signature, 'utf8');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return null;
  }

  return payload;
}

/**
 * Comparación pura de revisiones: detecta A→B→A aunque el precio actual vuelva
 * a su valor original. La monotonía de `priceRevision` no se redefine aquí.
 *
 * @param {*} payload - Payload del token con los ítems firmados.
 * @param {*} currentById - Mapa de productos por id con sus revisiones actuales.
 * @returns {boolean} true si todos los ítems conservan precio y stock revisados.
 */
export function tokenRevisionsMatch(payload, currentById) {
  if (!payload || !Array.isArray(payload.items) || !currentById) {
    return false;
  }

  return payload.items.every((item) => {
    const current = currentById[item.productId.toLowerCase()];
    return Boolean(
      current &&
      current.priceRevision === item.priceRevision &&
      current.stockRevision === item.stockRevision
    );
  });
}
