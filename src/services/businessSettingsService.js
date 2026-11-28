import { BUSINESS_SETTINGS_ID } from '../models/businessSettings.model.js';
import { HttpError, conflict, notFound } from '../utils/httpError.js';

export const BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE = 'configuración del comercio no disponible';

const MAX_UPSERT_ATTEMPTS = 3;

/**
 * Solo se considera carrera de inicialización el E11000 del `_id` fijo.
 * Otros conflictos de índice no se disfrazan de colisión del singleton.
 */
export function isBusinessSettingsDuplicateError(error) {
  if (!error || error.code !== 11000) {
    return false;
  }

  const keyPattern = error.keyPattern ?? {};
  const keyValue = error.keyValue ?? {};
  const message = typeof error.message === 'string' ? error.message : '';

  return (
    Object.prototype.hasOwnProperty.call(keyPattern, '_id') ||
    Object.prototype.hasOwnProperty.call(keyValue, '_id') ||
    message.includes('_id_')
  );
}

function internalError(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

function buildUpdate(changes) {
  const update = { $set: { ...changes } };
  if (!Object.prototype.hasOwnProperty.call(changes, 'footer')) {
    update.$unset = { footer: '' };
  }
  return update;
}

function requiredText(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createBusinessSettingsService({ BusinessSettingsModel }) {
  if (!BusinessSettingsModel || typeof BusinessSettingsModel.findById !== 'function') {
    throw new TypeError('BusinessSettingsModel es obligatorio');
  }

  async function get() {
    const settings = await BusinessSettingsModel.findById(BUSINESS_SETTINGS_ID);
    if (!settings) {
      throw notFound('Configuración del comercio no encontrada');
    }
    return settings.toJSON();
  }

  async function update(changes) {
    const update = buildUpdate(changes);

    for (let attempt = 1; attempt <= MAX_UPSERT_ATTEMPTS; attempt += 1) {
      try {
        const settings = await BusinessSettingsModel.findOneAndUpdate(
          { _id: BUSINESS_SETTINGS_ID },
          update,
          { upsert: true, new: true, runValidators: true }
        );
        if (!settings) {
          throw internalError('No se pudo guardar la configuración del comercio');
        }
        return settings.toJSON();
      } catch (error) {
        if (!isBusinessSettingsDuplicateError(error)) {
          throw error;
        }

        const existing = await BusinessSettingsModel.findById(BUSINESS_SETTINGS_ID);
        if (!existing) {
          throw internalError('No se pudo leer la configuración tras la colisión de inicialización');
        }
        if (attempt === MAX_UPSERT_ATTEMPTS) {
          throw internalError('No se pudo actualizar la configuración del comercio');
        }
      }
    }

    throw internalError('No se pudo actualizar la configuración del comercio');
  }

  /**
   * Proveedor de snapshot para I4. Lee con la sesión externa cuando se le
   * pasa, no abre ni confirma transacciones y devuelve un objeto plano nuevo:
   * los cambios posteriores del documento no pueden alterar la copia.
   * Ante configuración ausente o incompleta falla en cerrado con 409.
   */
  async function getSnapshot({ session } = {}) {
    let query = BusinessSettingsModel.findOne({ _id: BUSINESS_SETTINGS_ID });
    if (session) {
      query = query.session(session);
    }
    const settings = await query.lean().exec();

    if (!settings) {
      throw conflict(BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE);
    }

    const name = requiredText(settings.name);
    const address = requiredText(settings.address);
    const phone = requiredText(settings.phone);
    if (!name || !address || !phone) {
      throw conflict(BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE);
    }

    const snapshot = { name, address, phone };
    const footer = requiredText(settings.footer);
    if (footer) {
      snapshot.footer = footer;
    }
    return snapshot;
  }

  return { get, update, getSnapshot };
}
