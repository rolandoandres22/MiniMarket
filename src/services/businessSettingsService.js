import { BUSINESS_SETTINGS_ID } from '../models/businessSettings.model.js';
import { HttpError, conflict, notFound } from '../utils/httpError.js';

export const BUSINESS_SETTINGS_UNAVAILABLE_MESSAGE = 'configuración del comercio no disponible';

const MAX_UPSERT_ATTEMPTS = 3;

/**
 * Solo se considera carrera de inicialización el E11000 del `_id` fijo.
 * Otros conflictos de índice no se disfrazan de colisión del singleton.
 * Examina el patrón y el valor de la clave y, como respaldo, el mensaje.
 * @param {object} error Error de escritura de MongoDB a clasificar.
 * @returns {boolean} `true` solo si el duplicado corresponde a `_id`.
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

/**
 * Construye un error HTTP 500 para los fallos internos del servicio.
 * @param {string} message Mensaje que describe el fallo.
 * @returns {HttpError} Error con el código `INTERNAL_ERROR`.
 */
function internalError(message) {
  return new HttpError(500, 'INTERNAL_ERROR', message);
}

/**
 * Prepara el documento de actualización de la configuración.
 * Los cambios van en `$set`; si no se entrega `footer`, se elimina con `$unset`
 * para que no sobreviva un valor anterior en el documento.
 * @param {object} changes Campos de configuración a guardar.
 * @returns {{$set: object, $unset?: object}} Update listo para MongoDB.
 */
function buildUpdate(changes) {
  const update = { $set: { ...changes } };
  if (!Object.prototype.hasOwnProperty.call(changes, 'footer')) {
    update.$unset = { footer: '' };
  }
  return update;
}

/**
 * Recorta un texto y descarta los que quedan vacíos.
 * Solo acepta cadenas: cualquier otro tipo se trata como ausencia.
 * @param {*} value Valor a normalizar.
 * @returns {string|null} Texto recortado o `null` si no es una cadena no vacía.
 */
function requiredText(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Arma el servicio de configuración del comercio sobre el modelo inyectado.
 * @param {{BusinessSettingsModel: object}} options Dependencias del servicio.
 * @returns {{get: Function, update: Function, getSnapshot: Function}} Operaciones disponibles.
 * @throws {TypeError} Si el modelo no tiene el método `findById`.
 */
export function createBusinessSettingsService({ BusinessSettingsModel }) {
  if (!BusinessSettingsModel || typeof BusinessSettingsModel.findById !== 'function') {
    throw new TypeError('BusinessSettingsModel es obligatorio');
  }

  /**
   * Lee la configuración persistida y la devuelve como objeto plano.
   * @returns {Promise<object>} Configuración del comercio.
   * @throws {HttpError} Si no existe el documento singleton.
   */
  async function get() {
    const settings = await BusinessSettingsModel.findById(BUSINESS_SETTINGS_ID);
    if (!settings) {
      throw notFound('Configuración del comercio no encontrada');
    }
    return settings.toJSON();
  }

  /**
   * Guarda los cambios de configuración, reintentando ante colisiones de inicialización.
   * Si el upsert choca con el `_id` fijo, relee el documento y vuelve a intentar
   * hasta agotar los intentos; los demás errores se propagan sin modificar.
   * @param {object} changes Campos de configuración a actualizar.
   * @returns {Promise<object>} Configuración ya guardada.
   * @throws {HttpError} Si no se puede guardar o leer la configuración.
   */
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
   * @param {{session?: object}} [options] Sesión externa de lectura, si se entrega.
   * @returns {Promise<{name: string, address: string, phone: string, footer?: string}>} Copia de los datos del comercio.
   * @throws {HttpError} Si la configuración no existe o le falta algún dato obligatorio.
   */
  async function getSnapshot({ session } = {}) {
    // IMPORTANTE: la copia se lee con `.lean()` dentro de la sesión recibida.
    // Así la venta congela los datos vigentes aunque luego cambie la configuración.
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
