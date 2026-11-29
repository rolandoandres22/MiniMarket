/**
 * Magnitudes de stock y déficit del preview de ventas (I3.2, diseño §7).
 *
 * Toda la aritmética intermedia se hace con `BigInt`. La conversión a `Number`
 * solo ocurre después de comprobar el rango entero seguro y que la conversión
 * sea exacta; así se evita que una resta entre dos enteros seguros produzca un
 * valor silenciosamente redondeado.
 */

// IMPORTANTE: el stock se maneja como entero y puede terminar en negativo.
// El preview solo informa `requiereAceptacionNegativo`: la confirmación debe
// exigir la autorización explícita del operador para ese tipo de venta.
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = -MAX_SAFE;

/**
 * Convierte un valor a BigInt después de verificar que es un entero seguro.
 *
 * @param {*} value - Cantidad que se quiere convertir.
 * @param {string} field - Nombre del campo usado en el mensaje de error.
 * @returns {bigint} Valor exacto como BigInt.
 * @throws {TypeError} Si el valor no es un entero seguro.
 */
function toBigInt(value, field) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`${field} debe ser un entero seguro`);
  }
  return BigInt(value);
}

/**
 * Convierte un BigInt a Number verificando rango y exactitud de la conversión.
 *
 * @param {bigint} value - Magnitud calculada que se quiere exponer.
 * @param {string} field - Nombre del campo usado en los mensajes de error.
 * @returns {number} Entero seguro equivalente al BigInt recibido.
 * @throws {RangeError} Si excede el rango o la conversión pierde exactitud.
 */
function toSafeNumber(value, field) {
  if (value < MIN_SAFE || value > MAX_SAFE) {
    throw new RangeError(`${field} excede el rango de enteros seguros`);
  }

  const converted = Number(value);
  if (!Number.isSafeInteger(converted) || BigInt(converted) !== value) {
    throw new RangeError(`${field} no puede convertirse de forma exacta`);
  }
  return converted;
}

/**
 * Calcula las cinco magnitudes aprobadas para un renglón.
 * `stockActual` puede ser negativo: el saldo ya era deficitario y la venta solo
 * lo profundiza. `minStock` no interviene en esta decisión.
 *
 * @param {number} stockActual - Stock actual del producto, admitido en negativo.
 * @param {number} quantity - Unidades a vender, estrictamente positivas.
 * @returns {Object} Stock resultante, déficits e incremento del preview.
 * @throws {TypeError} Si los valores no son enteros seguros o quantity no es positiva.
 * @throws {RangeError} Si el incremento es negativo o algún resultado no es exacto.
 */
export function calculateStockDeficit({ stockActual, quantity }) {
  const actual = toBigInt(stockActual, 'stockActual');
  const requested = toBigInt(quantity, 'quantity');
  if (requested <= 0n) {
    throw new TypeError('quantity debe ser positiva');
  }

  const resultante = actual - requested;
  const deficitFinal = resultante < 0n ? -resultante : 0n;
  const deficitInicial = actual < 0n ? -actual : 0n;
  const incremento = deficitFinal - deficitInicial;

  if (incremento < 0n) {
    throw new RangeError('incrementoDeficit no puede ser negativo');
  }

  return {
    stockResultante: toSafeNumber(resultante, 'stockResultante'),
    deficitFinal: toSafeNumber(deficitFinal, 'deficitFinal'),
    deficitInicial: toSafeNumber(deficitInicial, 'deficitInicial'),
    incrementoDeficit: toSafeNumber(incremento, 'incrementoDeficit'),
    requiereAceptacionNegativo: resultante < 0n
  };
}
