import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../utils/httpError.js';

export const CSRF_TTL_MS = 8 * 60 * 60 * 1000;
const NONCE_BYTES = 16;

/**
 * Compone el servicio de defensa contra CSRF con la clave y el plazo inyectados.
 *
 * @param {string} jwtSecret - Clave base para derivar la clave de firma.
 * @param {number} [ttlMs=CSRF_TTL_MS] - Vigencia de cada valor emitido.
 * @returns {{issue: Function, verify: Function, deriveKey: Function}} Operaciones expuestas.
 */
export function createCsrfService({ jwtSecret, ttlMs = CSRF_TTL_MS }) {
  /**
   * Comprueba que exista la clave base antes de derivar o firmar.
   *
   * @returns {void} Sin valor de retorno.
   * @throws {HttpError} 500 si no hay clave de firma configurada.
   */
  function requireSecret() {
    if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'Configuración de autenticación incompleta');
    }
  }

  /**
   * Deriva una clave concreta para una sesión a partir de la clave base.
   * El identificador interviene como material y no viaja en la respuesta.
   *
   * @param {string} jti - Identificador de la sesión.
   * @returns {Buffer} Clave derivada para firmar y verificar.
   */
  function deriveKey(jti) {
    requireSecret();
    return createHmac('sha256', jwtSecret).update(`csrf-session|${jti}`).digest();
  }

  /**
   * Calcula la firma del contenido indicado con la clave derivada de la sesión.
   *
   * @param {string} payload - Contenido a firmar.
   * @param {string} jti - Identificador de la sesión.
   * @returns {string} Firma en formato base64url.
   */
  function sign(payload, jti) {
    return createHmac('sha256', deriveKey(jti)).update(payload).digest('base64url');
  }

  /**
   * Emite un valor con firma, fecha de caducidad y un número de un solo uso.
   *
   * @param {string} jti - Identificador de la sesión asociada.
   * @param {number} [now=Date.now()] - Instante de emisión para pruebas.
   * @returns {string} Valor formado por nonce, vencimiento y firma.
   */
  function issue(jti, now = Date.now()) {
    const nonce = randomBytes(NONCE_BYTES).toString('base64url');
    const exp = now + ttlMs;
    const payload = `${nonce}.${exp}`;
    return `${payload}.${sign(payload, jti)}`;
  }

  // IMPORTANTE: el middleware exige que la cookie y la cabecera coincidan y
  // llama a esta comprobación. Un fallo cierra la escritura (fail-closed) y
  // bloquea a un origen distinto que solo tenga la cookie.
  /**
   * Comprueba formato, vigencia y firma del valor recibido para una sesión.
   * Ante cualquier problema devuelve `false` en lugar de lanzar.
   *
   * @param {string} token - Valor leído de la cookie o de la cabecera.
   * @param {string} jti - Identificador de la sesión.
   * @param {number} [now=Date.now()] - Instante de verificación para pruebas.
   * @returns {boolean} `true` solo si la firma es correcta y no venció.
   */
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
