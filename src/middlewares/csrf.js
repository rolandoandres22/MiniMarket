import { forbidden } from '../utils/httpError.js';

const MUTATING_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * Arma el middleware de defensa CSRF con el servicio firmante inyectado, que
 * vincula cada token al `jti` de la sesión autenticada.
 * @param {object} options Dependencias inyectadas.
 * @param {object} options.csrfService Servicio que emite y verifica tokens CSRF.
 * @returns {Function} Middleware `csrf`.
 */
export function createCsrfMiddleware({ csrfService }) {
  /**
   * Exige a los métodos que mutan un token de doble envío: la cookie
   * `XSRF-TOKEN` debe coincidir con la cabecera `X-CSRF-Token` y ser válida
   * para la sesión actual. Las lecturas pasan sin verificación.
   * @param {object} req Solicitud con cookies, cabeceras y `req.auth`.
   * @param {object} res Respuesta de Express (no se usa directamente).
   * @param {Function} next Función para continuar o propagar el error.
   * @returns {void}
   */
  return function csrf(req, res, next) {
    if (!MUTATING_METHODS.includes(req.method)) {
      next();
      return;
    }

    const cookieToken = req.cookies?.['XSRF-TOKEN'];
    const headerToken = req.get('X-CSRF-Token');

    // IMPORTANTE: La defensa CSRF complementa a la cookie HTTPOnly: el token
    // IMPORTANTE: legible por JavaScript se reenvía en una cabecera que un
    // IMPORTANTE: sitio ajeno no puede construir, y se ata al jti de la sesión.
    if (
      !req.auth?.jti ||
      typeof cookieToken !== 'string' ||
      typeof headerToken !== 'string' ||
      cookieToken !== headerToken ||
      !csrfService.verify(headerToken, req.auth.jti)
    ) {
      next(forbidden('Token CSRF inválido'));
      return;
    }

    next();
  };
}
