import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../utils/httpError.js';

export const CSRF_TTL_MS = 8 * 60 * 60 * 1000;
const NONCE_BYTES = 16;

export function createCsrfService({ jwtSecret, ttlMs = CSRF_TTL_MS }) {
  function requireSecret() {
    if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'Configuración de autenticación incompleta');
    }
  }

  // El jti solo interviene como material de la clave derivada: nunca viaja.
  function deriveKey(jti) {
    requireSecret();
    return createHmac('sha256', jwtSecret).update(`csrf-session|${jti}`).digest();
  }

  function sign(payload, jti) {
    return createHmac('sha256', deriveKey(jti)).update(payload).digest('base64url');
  }

  function issue(jti, now = Date.now()) {
    const nonce = randomBytes(NONCE_BYTES).toString('base64url');
    const exp = now + ttlMs;
    const payload = `${nonce}.${exp}`;
    return `${payload}.${sign(payload, jti)}`;
  }

  function verify(token, jti, now = Date.now()) {
    if (typeof token !== 'string' || typeof jti !== 'string' || jti.length === 0) {
      return false;
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return false;
    }

    const [nonce, rawExp, signature] = parts;
    const exp = Number(rawExp);

    if (!nonce || !rawExp || !signature || !Number.isSafeInteger(exp) || exp <= now) {
      return false;
    }

    const expected = Buffer.from(sign(`${nonce}.${rawExp}`, jti), 'utf8');
    const received = Buffer.from(signature, 'utf8');

    if (expected.length !== received.length) {
      return false;
    }

    return timingSafeEqual(expected, received);
  }

  return { issue, verify, deriveKey };
}
