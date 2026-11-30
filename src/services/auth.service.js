import { unauthorized, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';

/**
 * Prepara los datos del usuario que pueden recibir controladores y middlewares.
 * Aplica `toJSON` cuando el objeto viene del modelo; los dobles de prueba
 * entregan directamente un objeto con `id`.
 */
export function toPublicUser(user) {
  if (!user) {
    return user;
  }

  return typeof user.toJSON === 'function' ? user.toJSON() : user;
}

/**
 * Compone el servicio de autenticación a partir de sus dependencias.
 * Reúne ingreso, cierre de sesión, lectura del perfil y cambio de clave.
 */
export function createAuthService({
  UserModel,
  sessionService,
  tokenService,
  csrfService,
  passwordService,
  connection
}) {
  // IMPORTANTE: la credencial emitida dura 8 horas y lleva un `jti` único.
  // El controlador la envía en cookie HTTPOnly; el `jti` permite revocarla antes.
  /**
   * Comprueba los datos de ingreso y abre una sesión para el usuario válido.
   * Siempre ejecuta una comparación de clave, incluso si el correo no existe.
   */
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

  /**
   * Cierra la sesión indicada marcándola como revocada.
   */
  async function logout(jti) {
    await sessionService.revoke(jti);
  }

  /**
   * Obtiene los datos visibles de un usuario a partir de su identificador.
   */
  async function getProfile(userId) {
    const user = await UserModel.findById(userId);
    if (!user) {
      throw notFound('Usuario no encontrado');
    }
    return toPublicUser(user);
  }

  /**
   * Aplica cambios permitidos al perfil y devuelve el resultado actualizado.
   * La validación de los campos queda en la capa que llama al servicio.
   */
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

  // IMPORTANTE: la revocación al cambiar la clave evita que una credencial
  // emitida antes siga sirviendo después del cambio.
  /**
   * Reemplaza la clave del usuario tras confirmar la actual.
   * Guarda la nueva clave y cierra las sesiones abiertas en una sola transacción.
   */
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
