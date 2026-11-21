import { forbidden, unauthorized } from '../utils/httpError.js';

export function authorize(...roles) {
  return function authorizeRoles(req, res, next) {
    if (!req.user) {
      next(unauthorized());
      return;
    }

    if (!roles.includes(req.user.role)) {
      next(forbidden('Permisos insuficientes'));
      return;
    }

    next();
  };
}
