import { conflict, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { ensureAdminIntegrity, ADMIN_INTEGRITY_ID } from '../models/adminIntegrity.model.js';
import { toPublicUser } from './auth.service.js';

/**
 * Reconoce el error de clave duplicada que devuelve la base de datos.
 *
 * @param {object} error - Error capturado.
 * @returns {boolean} `true` si corresponde a un índice único repetido.
 */
function isDuplicateKeyError(error) {
  return error?.code === 11000;
}

/**
 * Reconoce el error de identificador con formato inválido.
 *
 * @param {object} error - Error capturado.
 * @returns {boolean} `true` si el identificador no pudo convertirse.
 */
function isMissingIdError(error) {
  return error?.name === 'CastError';
}

/**
 * Compone el servicio de usuarios con modelos, sesiones y conexión inyectados.
 *
 * @param {object} UserModel - Modelo de usuarios.
 * @param {object} AdminIntegrityModel - Modelo de control de administradores.
 * @param {object} sessionService - Servicio de sesiones revocables.
 * @param {object} passwordService - Servicio de claves.
 * @param {object} connection - Conexión usada en transacciones.
 * @returns {{list: Function, getById: Function, create: Function, update: Function, setStatus: Function, resetPassword: Function}} Operaciones expuestas.
 */
export function createUserService({
  UserModel,
  AdminIntegrityModel,
  sessionService,
  passwordService,
  connection
}) {
  /**
   * Asegura que exista el documento de control antes de tocar administradores.
   *
   * @returns {Promise<void>} Se resuelve cuando el documento está disponible.
   */
  async function ensureControlDocument() {
    await ensureAdminIntegrity(AdminIntegrityModel);
  }

  // Escritura de control: serializa las operaciones que puedan reducir
  // administradores activos. No es un lock: no tiene TTL ni liberación manual.
  /**
   * Incrementa la revisión de control dentro de la transacción recibida.
   *
   * @param {object} session - Transacción de Mongoose.
   * @returns {Promise<void>} Se resuelve al incrementar la revisión.
   */
  async function writeControl(session) {
    await AdminIntegrityModel.updateOne(
      { _id: ADMIN_INTEGRITY_ID },
      { $inc: { revision: 1 } },
      { session, upsert: true }
    );
  }

  /**
   * Cuenta los administradores activos y rechaza la operación si no queda ninguno.
   *
   * @param {object} session - Transacción de Mongoose.
   * @returns {Promise<void>} Se resuelve si todavía queda un administrador activo.
   * @throws {HttpError} 409 si la operación dejaría cero administradores activos.
   */
  async function assertActiveAdminRemains(session) {
    const count = await UserModel.countDocuments({ role: 'admin', isActive: true }).session(session);
    if (count === 0) {
      throw conflict('No se puede dejar al último administrador activo');
    }
  }

  /**
   * Busca un usuario por identificador y convierte las ausencias en 404.
   * Reenvía cualquier otro error para no perder su causa original.
   *
   * @param {string} id - Identificador del usuario.
   * @param {object} [session] - Transacción opcional de Mongoose.
   * @returns {Promise<object>} Documento del usuario encontrado.
   * @throws {HttpError} 404 si no existe o el identificador es inválido.
   */
  async function findOr404(id, session) {
    try {
      let query = UserModel.findById(id);
      if (session) {
        query = query.session(session);
      }
      const user = await query;

      if (!user) {
        throw notFound('Usuario no encontrado');
      }

      return user;
    } catch (error) {
      if (isMissingIdError(error)) {
        throw notFound('Usuario no encontrado');
      }
      throw error;
    }
  }

  /**
   * Devuelve una página de usuarios ordenada por creación más reciente.
   * Cuenta el total y obtiene la página en paralelo.
   *
   * @param {number} page - Página solicitada, empezando en 1.
   * @param {number} limit - Cantidad de filas por página.
   * @returns {Promise<object>} Items públicos y metadatos de paginación.
   */
  async function list({ page, limit }) {
    const filter = {};
    let countQuery = UserModel.countDocuments(filter);
    let findQuery = UserModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    const [total, users] = await Promise.all([countQuery, findQuery]);

    return {
      items: users.map(toPublicUser),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    };
  }

  /**
   * Devuelve un usuario concreto en su forma pública.
   *
   * @param {string} id - Identificador del usuario.
   * @returns {Promise<object>} Usuario sin campos sensibles.
   */
  async function getById(id) {
    return toPublicUser(await findOr404(id));
  }

  /**
   * Registra un usuario nuevo guardando la clave derivada en lugar del texto plano.
   * Traduce la colisión de correo a un error de conflicto.
   *
   * @param {object} data - Datos del usuario, incluida la contraseña.
   * @returns {Promise<object>} Usuario creado sin campos sensibles.
   * @throws {HttpError} 409 si el correo ya está registrado.
   */
  async function create(data) {
    const passwordHash = await passwordService.hashPassword(data.password);

    try {
      const user = new UserModel({ ...data, passwordHash });
      await user.save();
      return toPublicUser(user);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw conflict('El email ya está registrado');
      }
      throw error;
    }
  }

  /**
   * Aplica cambios a un usuario y controla las reglas de integridad administrativa.
   * Todo ocurre en una transacción para no dejar estados a medias.
   *
   * @param {string} id - Identificador del usuario.
   * @param {object} changes - Campos a modificar.
   * @returns {Promise<object>} Usuario actualizado sin campos sensibles.
   */
  async function update(id, changes) {
    const controlsIntegrity = changes.role === 'seller' || changes.isActive === false;
    const revokesSessions = changes.role !== undefined;

    if (controlsIntegrity) {
      await ensureControlDocument();
    }

    return withTransaction(connection, async (session) => {
      if (controlsIntegrity) {
        await writeControl(session);
      }

      await findOr404(id, session);
      await UserModel.updateOne({ _id: id }, { $set: changes }, { session });

      if (controlsIntegrity) {
        await assertActiveAdminRemains(session);
      }

      // IMPORTANTE: al cambiar el rol se revocan todas las sesiones del usuario
      // en la misma transacción. Así no quedan permisos anteriores vigentes.
      if (revokesSessions) {
        await sessionService.revokeAllForUser(id, session);
      }

      return toPublicUser(await findOr404(id, session));
    });
  }

  /**
   * Activa o desactiva un usuario verificando que siga quedando un administrador.
   * La operación completa se ejecuta dentro de una transacción.
   *
   * @param {string} id - Identificador del usuario.
   * @param {boolean} isActive - Estado deseado.
   * @returns {Promise<object>} Usuario con el estado actualizado y sin campos sensibles.
   */
  async function setStatus(id, isActive) {
    if (!isActive) {
      await ensureControlDocument();
    }

    return withTransaction(connection, async (session) => {
      if (!isActive) {
        await writeControl(session);
      }

      await findOr404(id, session);
      await UserModel.updateOne({ _id: id }, { $set: { isActive } }, { session });

      if (!isActive) {
        await assertActiveAdminRemains(session);
      }

      // IMPORTANTE: al desactivar se revocan todas las sesiones en la misma
      // transacción. Así el usuario pierde el acceso aunque no haya vencido su credencial.
      await sessionService.revokeAllForUser(id, session);
      return toPublicUser(await findOr404(id, session));
    });
  }

  /**
   * Reemplaza la clave de un usuario y cierra sus sesiones abiertas.
   *
   * @param {string} id - Identificador del usuario.
   * @param {string} newPassword - Contraseña nueva en texto plano.
   * @returns {Promise<object>} Usuario actualizado sin campos sensibles.
   */
  async function resetPassword(id, newPassword) {
    const passwordHash = await passwordService.hashPassword(newPassword);

    return withTransaction(connection, async (session) => {
      await findOr404(id, session);
      await UserModel.updateOne({ _id: id }, { $set: { passwordHash } }, { session });
      // IMPORTANTE: al restablecer la clave se revocan todas las sesiones en la
      // misma transacción. Las credenciales anteriores dejan de valer de inmediato.
      await sessionService.revokeAllForUser(id, session);
      return toPublicUser(await findOr404(id, session));
    });
  }

  return { list, getById, create, update, setStatus, resetPassword };
}
