import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/httpError.js';

export const SESSION_TTL_SECONDS = 8 * 60 * 60;
const ALGORITHM = 'HS256';

export function createTokenService({ jwtSecret }) {
  function requireSecret() {
    if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'Configuración de autenticación incompleta');
    }
  }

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
