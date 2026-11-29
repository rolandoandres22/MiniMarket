import { conflict } from './httpError.js';

// IMPORTANTE: las transacciones se reintentan desde cero ante errores transitorios,
// recalculando lecturas, comprobaciones y escrituras sobre datos recientes.
// Solo los WriteConflict exactos se traducen a 409 cuando está habilitado.
/**
 * Detecta errores transitorios de MongoDB por etiqueta o por mensaje.
 *
 * @param {*} error - Error capturado durante la transacción.
 * @returns {boolean} true si la operación merece un nuevo intento.
 */
export function isTransientError(error) {
  if (!error) {
    return false;
  }

  if (typeof error.hasErrorLabel === 'function' && error.hasErrorLabel('TransientTransactionError')) {
    return true;
  }

  if (Array.isArray(error.errorLabels) && error.errorLabels.includes('TransientTransactionError')) {
    return true;
  }

  return typeof error.message === 'string' && error.message.includes('TransientTransactionError');
}

/**
 * Solo los códigos exactos de WriteConflict habilitan la traducción a 409.
 *
 * @param {*} error - Error capturado durante la transacción.
 * @returns {boolean} true si el error o su writeConcernError es un WriteConflict.
 */
export function isWriteConflictError(error) {
  if (!error) {
    return false;
  }

  if (error.code === 112 || error.codeName === 'WriteConflict') {
    return true;
  }

  const writeConcernError = error.writeConcernError;
  return (
    writeConcernError?.code === 112 || writeConcernError?.codeName === 'WriteConflict'
  );
}

/**
 * Espera el tiempo indicado antes de iniciar el siguiente intento.
 *
 * @param {number} ms - Milisegundos que debe durar la espera.
 * @returns {Promise<void>} Promesa que se resuelve vencido el plazo.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `translateWriteConflict` es opcional y está desactivado por defecto para no
 * alterar la semántica de 02-auth. Solo se activa en 04-productos (ADR-032/033).
 *
 * @param {*} connection - Conexión que expone `startSession()`.
 * @param {Function} callback - Trabajo a ejecutar con la sesión de transacción.
 * @param {Object} [options={}] - Opciones de reintento y traducción.
 * @param {number} [options.maxRetries=5] - Cantidad máxima de reintentos.
 * @param {number} [options.delayMs=20] - Retardo base entre intentos.
 * @param {boolean} [options.translateWriteConflict=false] - Traducir conflictos a 409.
 * @returns {Promise<*>} Valor devuelto por callback después del commit.
 * @throws {HttpError} Conflicto 409 si se habilitó la traducción y hay WriteConflict.
 * @throws {*} El error original si no es reintentable o se agotaron los intentos.
 */
export async function withTransaction(
  connection,
  callback,
  { maxRetries = 5, delayMs = 20, translateWriteConflict = false } = {}
) {
  for (let attempt = 1; ; attempt += 1) {
    const session = await connection.startSession();

    try {
      session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      const result = await callback(session);
      await session.commitTransaction();
      return result;
    } catch (error) {
      try {
        await session.abortTransaction();
      } catch {
        // El abort falla si la transacción ya fue finalizada por el servidor.
      }

      const transient = isTransientError(error);
      if (transient && attempt <= maxRetries) {
        await sleep(delayMs * attempt);
        continue;
      }

      if (transient && translateWriteConflict && isWriteConflictError(error)) {
        throw conflict('Conflicto de concurrencia');
      }

      throw error;
    } finally {
      await session.endSession();
    }
  }
}
