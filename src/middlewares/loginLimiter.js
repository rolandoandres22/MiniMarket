import { rateLimit } from 'express-rate-limit';

/**
 * Limitador estricto y adicional al global de /api. Cuenta solo intentos
 * fallidos: una respuesta 2xx descuenta el intento registrado.
 * Configura express-rate-limit con cabeceras modernas, sin las heredadas, y
 * con una respuesta 429 propia.
 * @param {object} [options] Opciones del limitador.
 * @param {number} [options.max=5] Cantidad máxima de intentos fallidos.
 * @param {number} [options.windowMs=900000] Ventana de conteo en milisegundos.
 * @returns {object} Middleware de express-rate-limit.
 */
export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    // IMPORTANTE: `skipSuccessfulRequests` evita que un login correcto sume
    // IMPORTANTE: al cupo; así el límite castiga la fuerza bruta y no bloquea
    // IMPORTANTE: a quien acierta su contraseña dentro de la ventana.
    /**
     * Exime del conteo las solicitudes preflight OPTIONS, que no son intentos
     * de inicio de sesión y solo consultan la política de CORS.
     * @param {object} req Solicitud de Express.
     * @returns {boolean} Verdadero cuando debe omitirse el conteo.
     */
    skip: (req) => req.method === 'OPTIONS',
    /**
     * Responde 429 con el sobre uniforme de error y la cabecera `Retry-After`
     * cuando se supera el cupo de intentos de inicio de sesión.
     * @param {object} req Solicitud de Express (no se usa directamente).
     * @param {object} res Respuesta usada para emitir el 429.
     * @returns {void}
     */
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
