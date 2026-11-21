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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withTransaction(connection, callback, { maxRetries = 5, delayMs = 20 } = {}) {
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

      if (isTransientError(error) && attempt <= maxRetries) {
        await sleep(delayMs * attempt);
        continue;
      }

      throw error;
    } finally {
      await session.endSession();
    }
  }
}
