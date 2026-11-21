import { conflict, notFound } from '../utils/httpError.js';
import { withTransaction } from '../utils/transaction.js';
import { ensureAdminIntegrity, ADMIN_INTEGRITY_ID } from '../models/adminIntegrity.model.js';
import { toPublicUser } from './auth.service.js';

function isDuplicateKeyError(error) {
  return error?.code === 11000;
}

function isMissingIdError(error) {
  return error?.name === 'CastError';
}

export function createUserService({
  UserModel,
  AdminIntegrityModel,
  sessionService,
  passwordService,
  connection
}) {
  async function ensureControlDocument() {
    await ensureAdminIntegrity(AdminIntegrityModel);
  }

  // Escritura de control: serializa las operaciones que puedan reducir
  // administradores activos. No es un lock: no tiene TTL ni liberación manual.
  async function writeControl(session) {
    await AdminIntegrityModel.updateOne(
      { _id: ADMIN_INTEGRITY_ID },
      { $inc: { revision: 1 } },
      { session, upsert: true }
    );
  }

  async function assertActiveAdminRemains(session) {
    const count = await UserModel.countDocuments({ role: 'admin', isActive: true }).session(session);
    if (count === 0) {
      throw conflict('No se puede dejar al último administrador activo');
    }
  }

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

  async function getById(id) {
    return toPublicUser(await findOr404(id));
  }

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

      if (revokesSessions) {
        await sessionService.revokeAllForUser(id, session);
      }

      return toPublicUser(await findOr404(id, session));
    });
  }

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

      await sessionService.revokeAllForUser(id, session);
      return toPublicUser(await findOr404(id, session));
    });
  }

  async function resetPassword(id, newPassword) {
    const passwordHash = await passwordService.hashPassword(newPassword);

    return withTransaction(connection, async (session) => {
      await findOr404(id, session);
      await UserModel.updateOne({ _id: id }, { $set: { passwordHash } }, { session });
      await sessionService.revokeAllForUser(id, session);
      return toPublicUser(await findOr404(id, session));
    });
  }

  return { list, getById, create, update, setStatus, resetPassword };
}
