import { forbidden } from '../utils/httpError.js';

const MUTATING_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

export function createCsrfMiddleware({ csrfService }) {
  return function csrf(req, res, next) {
    if (!MUTATING_METHODS.includes(req.method)) {
      next();
      return;
    }

    const cookieToken = req.cookies?.['XSRF-TOKEN'];
    const headerToken = req.get('X-CSRF-Token');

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
