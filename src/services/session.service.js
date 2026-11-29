/**
 * Compone el servicio de sesiones con el modelo inyectado.
 *
 * @param {object} SessionModel - Modelo de sesiones.
 * @returns {{create: Function, findByJti: Function, revoke: Function, revokeAllForUser: Function}} Operaciones expuestas.
 */
export function createSessionService({ SessionModel }) {
  /**
   * Guarda una sesión nueva con su identificador y su vencimiento.
   * Si recibe una transacción, realiza la escritura dentro de ella.
   *
   * @param {string} userId - Usuario dueño de la sesión.
   * @param {string} jti - Identificador único de la sesión.
   * @param {Date} expiresAt - Fecha de vencimiento.
   * @param {object} [session] - Transacción opcional de Mongoose.
   * @returns {Promise<object>} Documento de sesión persistido.
   */
  async function create({ userId, jti, expiresAt }, session) {
    const doc = new SessionModel({ userId, jti, expiresAt });
    await doc.save(session ? { session } : undefined);
    return doc;
  }

  // IMPORTANTE: la consulta por `jti` deja fuera las sesiones revocadas. Eso
  // permite invalidar accesos sin esperar al vencimiento de la credencial.
  /**
   * Busca una sesión utilizable por su identificador, sin ejecutarla todavía.
   * Solo interesa si no está revocada y si todavía no venció.
   *
   * @param {string} jti - Identificador de la sesión.
   * @param {object} [session] - Transacción opcional de Mongoose.
   * @returns {object} Consulta lista para await; `null` si la sesión no sirve.
   */
  function findByJti(jti, session) {
    const query = SessionModel.findOne({
      jti,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    });

    return session ? query.session(session) : query;
  }

  /**
   * Marca como revocada una sesión que todavía siga abierta.
   *
   * @param {string} jti - Identificador de la sesión.
   * @param {object} [session] - Transacción opcional de Mongoose.
   * @returns {Promise<number>} Cantidad de sesiones afectadas por la actualización.
   */
  async function revoke(jti, session) {
    const result = await SessionModel.updateOne(
      { jti, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      session ? { session } : undefined
    );
    return result.modifiedCount ?? result.matchedCount ?? 0;
  }

  /**
   * Marca como revocadas todas las sesiones abiertas de un usuario.
   *
   * @param {string} userId - Usuario cuyas sesiones se cierran.
   * @param {object} [session] - Transacción opcional de Mongoose.
   * @returns {Promise<number>} Cantidad de sesiones afectadas por la actualización.
   */
  async function revokeAllForUser(userId, session) {
    const result = await SessionModel.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      session ? { session } : undefined
    );
    return result.modifiedCount ?? result.matchedCount ?? 0;
  }

  return { create, findByJti, revoke, revokeAllForUser };
}
