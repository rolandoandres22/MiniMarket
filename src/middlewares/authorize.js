import { forbidden, unauthorized } from '../utils/httpError.js';

/**
 * Crea un middleware de roles con la lista de roles permitidos recibida como
 * argumentos variables. No decide nada hasta que se ejecuta en la ruta.
 */
export function authorize(...roles) {
  /**
   * Comprueba que exista un usuario autenticado y que su rol esté entre los
   * permitidos: responde 401 o 403 según corresponda y solo llama a `next`
   * cuando el acceso está habilitado.
   */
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
