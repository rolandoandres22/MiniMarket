export function createSessionService({ SessionModel }) {
  async function create({ userId, jti, expiresAt }, session) {
    const doc = new SessionModel({ userId, jti, expiresAt });
    await doc.save(session ? { session } : undefined);
    return doc;
  }

  function findByJti(jti, session) {
    const query = SessionModel.findOne({
      jti,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    });

    return session ? query.session(session) : query;
  }

  async function revoke(jti, session) {
    const result = await SessionModel.updateOne(
      { jti, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      session ? { session } : undefined
    );
    return result.modifiedCount ?? result.matchedCount ?? 0;
  }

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
