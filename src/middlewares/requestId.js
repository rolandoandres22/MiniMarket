import { randomUUID } from 'node:crypto';

const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Acepta el `x-request-id` entrante solo si cumple el formato seguro y, si no,
 * genera un UUID. Publica el valor en `req.id` y en la cabecera de respuesta
 * para correlacionar solicitudes, logs y clientes.
 * @param {object} req Solicitud con cabeceras disponibles.
 * @param {object} res Respuesta donde se escribe `X-Request-Id`.
 * @param {Function} next Función para continuar la cadena.
 * @returns {void}
 */
export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
}
