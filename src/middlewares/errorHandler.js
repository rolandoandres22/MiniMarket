const DEFAULT_MESSAGES = {
  400: 'Solicitud inválida',
  401: 'No autenticado',
  403: 'Acceso denegado',
  404: 'Recurso no encontrado',
  409: 'Conflicto',
  422: 'Entidad no procesable',
  429: 'Demasiadas solicitudes'
};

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
 */
export function createErrorHandler(logger) {
  return function errorHandler(err, req, res, next) {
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
