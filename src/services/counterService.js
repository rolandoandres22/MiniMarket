import { SALE_NUMBER_COUNTER_KEY } from '../models/counter.model.js';

/**
 * Inicialización del contador de ventas (I1.3).
 *
 * Se ejecuta ANTES de la transacción de confirmación: `$setOnInsert` crea el
 * documento con sequence 0 sin asignar número. Dentro de la transacción de
 * venta (I4) solo se hará `$inc` sin upsert sobre el documento ya existente.
 */
export const COUNTER_INITIAL_SEQUENCE = 0;

/**
 * Identifica únicamente el E11000 del índice único de `Counter.key`.
 * Otros E11000 no se tratan como carrera de inicialización.
 *
 * @param {*} error Error de escritura a examinar.
 * @returns {boolean} `true` solo si el error proviene del índice único de `key`.
 */
export function isCounterKeyDuplicateError(error) {
  if (!error || error.code !== 11000) {
    return false;
  }

  const keyPattern = error.keyPattern ?? {};
  const keyValue = error.keyValue ?? {};
  const message = typeof error.message === 'string' ? error.message : '';

  return (
    Object.prototype.hasOwnProperty.call(keyPattern, 'key') ||
    Object.prototype.hasOwnProperty.call(keyValue, 'key') ||
    message.includes('key_1')
  );
}

/**
 * Asegura que exista el documento `Counter` para `key`.
 * Ante una carrera de inicializaciones, el perdedor recibe E11000 del índice
 * único, relee el documento ajeno y continúa. No reintenta a ciegas, no crea
 * un documento alternativo y no interpreta E11000 como TransientTransactionError.
 *
 * @param {*} CounterModel Modelo Mongoose del contador, con `updateOne` y `findOne`.
 * @param {{key?: string}} [options={}] Clave del contador; por defecto la de numeración de ventas.
 * @returns {Promise<*>} Documento del contador, ya existente o recién creado.
 * @throws {TypeError} Lanza si `CounterModel` no es usable.
 * @throws {Error} Lanza si no se puede crear ni leer el contador tras la colisión.
 */
export async function ensureCounter(CounterModel, { key = SALE_NUMBER_COUNTER_KEY } = {}) {
  if (!CounterModel || typeof CounterModel.updateOne !== 'function') {
    throw new TypeError('CounterModel es obligatorio');
  }

  let duplicated = false;
  try {
    // IMPORTANTE: el upsert con `$setOnInsert` crea el contador una sola vez y
    // nunca sobrescribe la secuencia ya persistida; por eso la numeración sigue
    // siendo atómica aunque dos procesos intenten inicializarlo a la par.
    await CounterModel.updateOne(
      { key },
      { $setOnInsert: { sequence: COUNTER_INITIAL_SEQUENCE } },
      { upsert: true }
    );
  } catch (error) {
    if (!isCounterKeyDuplicateError(error)) {
      throw error;
    }
    duplicated = true;
  }

  const counter = await CounterModel.findOne({ key });
  if (!counter) {
    // Si tras el E11000 no aparece el documento, no se inventa un número ni
    // se disfraza el fallo de infraestructura como conflicto transitorio.
    if (duplicated) {
      throw new Error('No se pudo leer el contador después de la colisión de inicialización');
    }
    throw new Error('No se pudo inicializar el contador de ventas');
  }

  return counter;
}
