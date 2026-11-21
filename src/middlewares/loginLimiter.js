import { rateLimit } from 'express-rate-limit';

/**
 * Limitador estricto y adicional al global de /api. Cuenta solo intentos
 * fallidos: una respuesta 2xx descuenta el intento registrado.
 */
export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    skip: (req) => req.method === 'OPTIONS',
    handler(req, res) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Demasiados intentos de inicio de sesión',
          details: []
        }
      });
    }
  });
}
