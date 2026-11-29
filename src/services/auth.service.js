import { unauthorized, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';

/**
 * Prepara los datos del usuario que pueden recibir controladores y middlewares.
 * Aplica `toJSON` cuando el objeto viene del modelo; los dobles de prueba
 * entregan directamente un objeto con `id`.
 *
 * @param {object|null|undefined} user - Usuario del modelo o doble de prueba.
 * @returns {object|null|undefined} Datos sin campos sensibles, o el mismo valor si no hay usuario.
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
 *
 * @param {object} UserModel - Modelo de usuarios.
 * @param {object} sessionService - Servicio de sesiones revocables.
 * @param {object} tokenService - Servicio que emite y verifica credenciales.
 * @param {object} csrfService - Servicio que emite la defensa contra CSRF.
 * @param {object} passwordService - Servicio de comparación y generación de claves.
 * @param {object} connection - Conexión usada en transacciones.
 * @returns {{login: Function, logout: Function, getProfile: Function, updateProfile: Function, changePassword: Function}} Operaciones expuestas.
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
   *
   * @param {string} email - Correo del usuario.
   * @param {string} password - Contraseña enviada en el ingreso.
   * @returns {Promise<object>} Usuario público, credencial, `jti`, vencimiento y defensa CSRF.
   * @throws {HttpError} 401 si el usuario falta, está inactivo o la clave no coincide.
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
   *
   * @param {string} jti - Identificador de la sesión a cerrar.
   * @returns {Promise<void>} Se resuelve cuando termina la revocación.
   */
  async function logout(jti) {
    await sessionService.revoke(jti);
  }

  /**
   * Obtiene los datos visibles de un usuario a partir de su identificador.
   *
   * @param {string} userId - Identificador del usuario.
   * @returns {Promise<object>} Usuario sin campos sensibles.
   * @throws {HttpError} 404 si no existe ese usuario.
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
   *
   * @param {string} userId - Identificador del usuario.
   * @param {object} changes - Campos a sobrescribir.
   * @returns {Promise<object>} Usuario actualizado sin campos sensibles.
   * @throws {HttpError} 404 si no existe ese usuario.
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
   *
   * @param {string} userId - Identificador del usuario.
   * @param {string} currentPassword - Clave actual a verificar.
   * @param {string} newPassword - Clave nueva a guardar.
   * @returns {Promise<void>} Se resuelve al confirmar la transacción.
   * @throws {HttpError} 401 si el usuario no existe o la clave actual no coincide.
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
