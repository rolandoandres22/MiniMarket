import { conflict } from './httpError.js';

/**
 * Ejecuta una transacción completa y la reintenta ante errores transitorios.
 * El callback se vuelve a ejecutar desde cero: lecturas, comprobaciones y
 * escrituras se recalculan sobre la versión más reciente de los datos.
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

/** Solo los códigos exactos de WriteConflict habilitan la traducción a 409. */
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `translateWriteConflict` es opcional y está desactivado por defecto para no
 * alterar la semántica de 02-auth. Solo se activa en 04-productos (ADR-032/033).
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
