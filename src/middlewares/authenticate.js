import { unauthorized } from '../utils/httpError.js';
import { toPublicUser } from '../services/auth.service.js';

export function createAuthenticate({ tokenService, sessionService, UserModel }) {
  return async function authenticate(req, res, next) {
    try {
      const token = req.cookies?.minimarket_session;
      if (!token) {
        throw unauthorized();
      }

      const claims = tokenService.verifyToken(token);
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
