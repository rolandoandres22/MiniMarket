import { fieldError, validationError } from './httpError.js';
import { MAX_PROFIT_CENTISECONDS, parseProfitPercentage } from './productPercentage.js';

/**
 * Motor puro de precios de ADR-004. Toda la aritmética intermedia es BigInt;
 * el único redondeo comercial (half-up) es el `+5000n` de la fórmula, aplicado
 * una sola vez sobre el precio final. El resultado público es un Number seguro.
 */

export const MAX_MONEY_CENTS = 999999999;

/**
 * Comprueba que un importe sea un entero seguro dentro del rango monetario.
 *
 * @param {*} value - Importe expresado en centavos.
 * @returns {boolean} true si está entre 0 y MAX_MONEY_CENTS sin pérdida.
 */
function isMoneyCents(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY_CENTS;
}

/**
 * Calcula `floor((cost * (10000 + P) + 5000) / 10000)` con `P` entero.
 * Acumula `details` por campo en lugar de lanzar; devuelve `undefined` si la
 * entrada o el resultado final son inválidos.
 *
 * @param {*} costPriceCents - Precio de costo en centavos enteros.
 * @param {*} centiseconds - Porcentaje escalado en centésimas de punto.
 * @param {Array} [details=[]] - Arreglo donde se acumulan errores por campo.
 * @returns {number|undefined} Precio de venta en centavos o undefined si hay errores.
 */
export function calculateSalePriceCents(costPriceCents, centiseconds, details = []) {
  if (!isMoneyCents(costPriceCents)) {
    details.push(
      fieldError('costPriceCents', `Debe ser un entero seguro entre 0 y ${MAX_MONEY_CENTS}`)
    );
    return undefined;
  }

  if (
    !Number.isSafeInteger(centiseconds) ||
    centiseconds < 0 ||
    centiseconds > MAX_PROFIT_CENTISECONDS
  ) {
    details.push(
      fieldError('profitPercentage', 'El porcentaje escalado debe ser un entero entre 0 y 100000')
    );
    return undefined;
  }

  const numerator =
    BigInt(costPriceCents) * (10000n + BigInt(centiseconds)) + 5000n;
  const price = numerator / 10000n;

  if (price > BigInt(MAX_MONEY_CENTS)) {
    details.push(
      fieldError('salePriceCents', `El precio calculado supera ${MAX_MONEY_CENTS} centavos`)
    );
    return undefined;
  }

  return Number(price);
}

/**
 * Convierte el porcentaje y calcula el precio, acumulando detalles por campo.
 *
 * @param {*} costPriceCents - Precio de costo en centavos.
 * @param {*} profitPercentage - Porcentaje de ganancia declarado.
 * @param {Array} [details=[]] - Arreglo donde se acumulan errores por campo.
 * @returns {number|undefined} Precio de venta en centavos o undefined si algo falla.
 */
export function calculatePriceFromPercentage(costPriceCents, profitPercentage, details = []) {
  const centiseconds = parseProfitPercentage(profitPercentage, 'profitPercentage', details);
  if (centiseconds === undefined) {
    return undefined;
  }
  return calculateSalePriceCents(costPriceCents, centiseconds, details);
}

/**
 * Variante lanzadora, útil para pruebas directas del motor.
 *
 * @param {*} costPriceCents - Precio de costo en centavos.
 * @param {*} centiseconds - Porcentaje escalado en centésimas de punto.
 * @returns {number} Precio de venta en centavos.
 * @throws {HttpError} Error 400 si el costo o el porcentaje son inválidos.
 */
export function calculateSalePriceOrThrow(costPriceCents, centiseconds) {
  const details = [];
  const price = calculateSalePriceCents(costPriceCents, centiseconds, details);
  if (details.length > 0) {
    throw validationError(details);
  }
  return price;
}
