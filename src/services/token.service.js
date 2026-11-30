import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/httpError.js';

export const SESSION_TTL_SECONDS = 8 * 60 * 60;
const ALGORITHM = 'HS256';

/**
 * Compone el servicio de credenciales con la clave de firma inyectada.
 */
export function createTokenService({ jwtSecret }) {
  /**
   * Comprueba que la configuración de autenticación esté completa antes de firmar.
   */
  function requireSecret() {
    if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'Configuración de autenticación incompleta');
    }
  }

  // IMPORTANTE: la credencial expira a las 8 horas y su `jti` es distinto en
  // cada inicio de sesión. El controlador la envía en cookie HTTPOnly para que
  // el navegador no la exponga a scripts.
  /**
   * Genera una credencial de sesión con identificador único y vencimiento.
   * Devuelve también los datos necesarios para persistir y fechar la sesión.
   */
  function issueToken({ userId, role }) {
    requireSecret();

    const jti = randomUUID();
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + SESSION_TTL_SECONDS;

    const token = jwt.sign(
      { sub: String(userId), jti, role, iat, exp },
      jwtSecret,
      { algorithm: ALGORITHM }
    );

    return { token, jti, iat, exp, expiresAt: new Date(exp * 1000) };
  }

  /**
   * Comprueba firma, algoritmo y vencimiento de una credencial recibida.
   * Convierte cualquier rechazo de la librería en un error HTTP uniforme.
   */
  function verifyToken(token) {
    requireSecret();

    if (typeof token !== 'string' || token.length === 0) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Credenciales inválidas');
    }

    try {
      return jwt.verify(token, jwtSecret, { algorithms: [ALGORITHM] });
    } catch {
      throw new HttpError(401, 'UNAUTHORIZED', 'Credenciales inválidas');
    }
  }

  return { issueToken, verifyToken };
}
