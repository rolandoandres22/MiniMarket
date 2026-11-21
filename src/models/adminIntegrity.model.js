import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ADMIN_INTEGRITY_ID = 'admin-integrity';

const adminIntegritySchema = new Schema(
  {
    _id: { type: String, default: ADMIN_INTEGRITY_ID },
    revision: { type: Number, required: true, default: 0 }
  },
  { versionKey: false }
);

export const AdminIntegrityModel =
  mongoose.models.AdminIntegrity || mongoose.model('AdminIntegrity', adminIntegritySchema);

/**
 * Inicialización idempotente del documento único. Un `upsert` concurrente puede
 * producir E11000; en ese caso otro proceso ya creó el documento y se continúa.
 */
export async function ensureAdminIntegrity(model = AdminIntegrityModel) {
  try {
    await model.updateOne(
      { _id: ADMIN_INTEGRITY_ID },
      { $setOnInsert: { revision: 0 } },
      { upsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) {
      throw error;
    }
  }
}
