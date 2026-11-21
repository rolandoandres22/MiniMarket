/**
 * Error HTTP simple, compatible con el sobre uniforme de 01-base.
 * Los mensajes son genéricos y nunca incluyen secretos.
 */
export class HttpError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const validationError = (details) =>
  new HttpError(400, 'VALIDATION_ERROR', 'Datos inválidos', details);

export const unauthorized = (message = 'Credenciales inválidas') =>
  new HttpError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'Acceso denegado') =>
  new HttpError(403, 'FORBIDDEN', message);

export const notFound = (message = 'Recurso no encontrado') =>
  new HttpError(404, 'NOT_FOUND', message);

export const conflict = (message = 'Conflicto') =>
  new HttpError(409, 'CONFLICT', message);

export const fieldError = (field, message) => ({ field, message });
