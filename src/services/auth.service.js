import { unauthorized, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';

/**
 * Los middlewares y controladores reciben siempre el usuario público.
 * Los modelos Mongoose ya aplican `toJSON`; los dobles de prueba entregan
 * directamente un objeto con `id`.
 */
export function toPublicUser(user) {
  if (!user) {
    return user;
  }

  return typeof user.toJSON === 'function' ? user.toJSON() : user;
}

export function createAuthService({
  UserModel,
  sessionService,
  tokenService,
  csrfService,
  passwordService,
  connection
}) {
  async function login({ email, password }) {
    const user = await UserModel.findOne({ email }).select('+passwordHash');

    // Siempre se ejecuta una comparación: con el hash real o con el dummy.
    const passwordMatches = await passwordService.comparePassword(password, user?.passwordHash);

    if (!user || !user.isActive || !passwordMatches) {
      throw unauthorized();
    }

    const issued = tokenService.issueToken({
      userId: user.id ?? String(user._id),
      role: user.role
    });

    await sessionService.create({
      userId: user._id,
      jti: issued.jti,
      expiresAt: issued.expiresAt
    });

    return {
      user: toPublicUser(user),
      token: issued.token,
      jti: issued.jti,
      expiresAt: issued.expiresAt,
      csrfToken: csrfService.issue(issued.jti)
    };
  }

  async function logout(jti) {
    await sessionService.revoke(jti);
  }

  async function getProfile(userId) {
    const user = await UserModel.findById(userId);
    if (!user) {
      throw notFound('Usuario no encontrado');
    }
    return toPublicUser(user);
  }

  async function updateProfile(userId, changes) {
    const user = await UserModel.findByIdAndUpdate(
      userId,
      { $set: changes },
      { new: true, runValidators: true }
    );
    if (!user) {
      throw notFound('Usuario no encontrado');
    }
    return toPublicUser(user);
  }

  async function changePassword(userId, { currentPassword, newPassword }) {
    const user = await UserModel.findById(userId).select('+passwordHash');
    if (!user) {
      throw unauthorized();
    }

    const matches = await passwordService.comparePassword(currentPassword, user.passwordHash);
    if (!matches) {
      throw unauthorized();
    }

    const passwordHash = await passwordService.hashPassword(newPassword);

    await withTransaction(connection, async (session) => {
      await UserModel.updateOne({ _id: userId }, { $set: { passwordHash } }, { session });
      await sessionService.revokeAllForUser(userId, session);
    });
  }

  return { login, logout, getProfile, updateProfile, changePassword };
}
