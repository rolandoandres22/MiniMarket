import { unauthorized } from '../utils/httpError.js';
import { toPublicUser } from '../services/auth.service.js';

/**
 * Arma el middleware de autenticación con los servicios inyectados. No valida
 * nada por sí misma: devuelve la función que luego se usa en las rutas.
 */
export function createAuthenticate({ tokenService, sessionService, UserModel }) {
  /**
   * Verifica la cookie de sesión, comprueba que su `jti` siga vigente y que el
   * usuario exista, esté activo y conserve el rol firmado. Con éxito expone
   * `req.auth` y `req.user`; cualquier fallo se entrega a `next`.
   */
  return async function authenticate(req, res, next) {
    try {
      // IMPORTANTE: El JWT viaja en `minimarket_session`, una cookie HTTPOnly.
      // IMPORTANTE: El navegador no la expone a JavaScript, lo que reduce el robo del token frente a un posible XSS en el frontend.
      const token = req.cookies?.minimarket_session;
      if (!token) {
        throw unauthorized();
      }

      const claims = tokenService.verifyToken(token);
      // IMPORTANTE: Consultar el `jti` persistido revoca tokens que aún no
      // IMPORTANTE: vencieron: logout o cambio de contraseña invalidan la
      // IMPORTANTE: sesión y aquí se rechaza la solicitud con 401.
      const session = await sessionService.findByJti(claims.jti);
      if (!session) {
        throw unauthorized();
      }

      const user = await UserModel.findById(claims.sub);
      if (!user || !user.isActive || user.role !== claims.role) {
        throw unauthorized();
      }

      req.auth = { jti: claims.jti, expiresAt: session.expiresAt };
      req.user = toPublicUser(user);
      next();
    } catch (error) {
      next(error);
    }
  };
}
