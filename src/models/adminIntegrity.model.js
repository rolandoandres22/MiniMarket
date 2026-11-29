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

// IMPORTANTE: el upsert con $setOnInsert es idempotente: si dos procesos arrancan
// juntos, uno inserta y el otro recibe E11000, que se interpreta como "ya existe".
// Así se conserva la revisión acumulada y no se reinicia la auditoría.
/**
 * Crea, si todavía no existe, el documento único de integridad del administrador.
 * Ante una inserción simultánea, acepta el error de duplicado como una creación
 * ajena ya concretada y termina sin modificar la revisión existente.
 * @param {import('mongoose').Model} [model] Colección a inicializar; por defecto AdminIntegrityModel.
 * @returns {Promise<void>} Resuelve cuando el documento existe, sin devolver valor.
 * @throws {Error} Re-lanza cualquier error distinto de E11000.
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
