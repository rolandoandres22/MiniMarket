/**
 * Error HTTP simple, compatible con el sobre uniforme de 01-base.
 * Los mensajes son genéricos y nunca incluyen secretos.
 */
export class HttpError extends Error {
  /**
   * Guarda el estado HTTP, el código del contrato, el mensaje y los detalles
   * de campo que luego serializa el middleware global de errores.
   *
   * @param {number} status - Estado HTTP que debe devolver la API.
   * @param {string} code - Código de error del sobre uniforme.
   * @param {string} message - Mensaje genérico seguro para el cliente.
   * @param {Array<{field: string, message: string}>} [details=[]] - Detalles por campo.
   */
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Crea un error 400 que transporta todos los problemas de validación juntos.
 *
 * @param {Array<{field: string, message: string}>} details - Detalles acumulados por campo.
 * @returns {HttpError} Error con código VALIDATION_ERROR.
 */
export const validationError = (details) =>
  new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', details);

/**
 * Crea un error 401 para credenciales rechazadas o ausentes.
 *
 * @param {string} [message='Credenciales inválidas'] - Mensaje devuelto al cliente.
 * @returns {HttpError} Error con código UNAUTHORIZED.
 */
export const unauthorized = (message = 'Credenciales inválidas') =>
  new HttpError(401, 'UNAUTHORIZED', message);

/**
 * Crea un error 403 cuando el usuario está autenticado pero no tiene permiso.
 *
 * @param {string} [message='Acceso denegado'] - Mensaje devuelto al cliente.
 * @returns {HttpError} Error con código FORBIDDEN.
 */
export const forbidden = (message = 'Acceso denegado') =>
  new HttpError(403, 'FORBIDDEN', message);

/**
 * Crea un error 404 cuando el recurso solicitado no existe.
 *
 * @param {string} [message='Recurso no encontrado'] - Mensaje devuelto al cliente.
 * @returns {HttpError} Error con código NOT_FOUND.
 */
export const notFound = (message = 'Recurso no encontrado') =>
  new HttpError(404, 'NOT_FOUND', message);

/**
 * Crea un error 409 para conflictos de estado o de concurrencia.
 *
 * @param {string} [message='Conflicto'] - Mensaje devuelto al cliente.
 * @returns {HttpError} Error con código CONFLICT.
 */
export const conflict = (message = 'Conflicto') =>
  new HttpError(409, 'CONFLICT', message);

/**
 * Arma un detalle de validación asociado a un campo concreto.
 *
 * @param {string} field - Nombre del campo que falló.
 * @param {string} message - Explicación del problema.
 * @returns {{field: string, message: string}} Detalle apto para el sobre de errores.
 */
export const fieldError = (field, message) => ({ field, message });
