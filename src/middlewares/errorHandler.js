const DEFAULT_MESSAGES = {
  400: 'Solicitud inválida',
  401: 'No autenticado',
  403: 'Acceso denegado',
  404: 'Recurso no encontrado',
  409: 'Conflicto',
  422: 'Entidad no procesable',
  429: 'Demasiadas solicitudes'
};

/**
 * Traduce un código HTTP de error al código de aplicación estable del sobre de
 * respuesta. Para estados sin correspondencia devuelve `REQUEST_ERROR`.
 * @param {number} status Código HTTP del error.
 * @returns {string} Código de error usado en la respuesta JSON.
 */
function codeForStatus(status) {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 422:
      return 'UNPROCESSABLE_ENTITY';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'REQUEST_ERROR';
  }
}

/**
 * Middleware global de errores. Los detalles completos quedan en el log;
 * el cliente recibe un sobre uniforme sin trazas ni mensajes internos.
 * @param {object} logger Logger estructurado con método `error`.
 * @returns {Function} Middleware `errorHandler`.
 */
export function createErrorHandler(logger) {
  /**
   * Convierte el error recibido en una respuesta JSON uniforme, distinguiendo
   * JSON malformado, errores HTTP 4xx y fallos internos. Solo registra el
   * detalle completo cuando el estado es 500 o mayor.
   * @param {Error|object} err Error original de Express o de la aplicación.
   * @param {object} req Solicitud con `req.id` para correlacionar el log.
   * @param {object} res Respuesta usada para enviar el sobre de error.
   * @param {Function} next Función para propagar si ya se enviaron cabeceras.
   * @returns {void}
   */
  return function errorHandler(err, req, res, next) {
    // IMPORTANTE: Si ya se enviaron cabeceras no se puede responder de nuevo.
    // IMPORTANTE: Se delega el error a `next` para que Express lo propague y
    // IMPORTANTE: cierre la conexión sin mezclar dos respuestas.
    if (res.headersSent) {
      next(err);
      return;
    }

    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Error interno del servidor';
    let details = [];

    if (err?.type === 'entity.parse.failed') {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'JSON inválido';
      details = [{ field: 'body', message: 'El cuerpo de la solicitud no es JSON válido' }];
    } else if (
      Number.isInteger(err?.status) &&
      err.status >= 400 &&
      err.status < 500
    ) {
      status = err.status;
      code = typeof err.code === 'string' && err.code !== '' ? err.code : codeForStatus(status);
      message =
        typeof err.message === 'string' && err.message !== ''
          ? err.message
          : DEFAULT_MESSAGES[status] ?? 'Solicitud inválida';
      details = Array.isArray(err.details) ? err.details : [];
    }

    if (status >= 500) {
      logger.error(
        {
          event: 'request_error',
          requestId: req.id,
          method: req.method,
          path: req.originalUrl,
          status,
          errorName: err?.name,
          errorMessage: err?.message,
          stack: err?.stack
        },
        'Error no controlado'
      );
    }

    res.status(status).json({ error: { code, message, details } });
  };
}
