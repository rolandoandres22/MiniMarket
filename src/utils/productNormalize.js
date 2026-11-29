/**
 * Normalizadores puros de productos. No lanzan errores HTTP: los validadores
 * de `src/validators/product.validator.js` son los que deciden si un valor
 * normalizado cumple el contrato aprobado (ADR-030 y ADR-036).
 * No se reutiliza `src/utils/normalize.js` porque pertenece a 03-catalogos.
 */

export const BARCODE_PATTERN = /^[A-Z0-9_-]{1,64}$/;

/**
 * Cuenta puntos de código Unicode, no unidades UTF-16 (ADR-036).
 *
 * @param {*} value - Cadena cuyos caracteres se cuentan.
 * @returns {number} Cantidad de puntos de código, o 0 si no es cadena.
 */
export function countCodePoints(value) {
  if (typeof value !== 'string') {
    return 0;
  }

  return [...value].length;
}

/**
 * Recorta espacios extremos sin alterar acentos ni caracteres internos.
 *
 * @param {*} value - Texto descriptivo del producto.
 * @returns {*} Texto sin espacios extremos, o el valor original si no es cadena.
 */
export function normalizeProductText(value) {
  return typeof value === 'string' ? value.trim() : value;
}

// IMPORTANTE: el barcode se recorta, pasa a NFKC y a mayúsculas antes de validarse.
// Así un mismo código escrito con otro caso o caracteres equivalentes se guarda
// y se busca siempre igual, sin duplicados ni búsquedas que no encuentran.
/**
 * Orden exacto de ADR-030: trim → NFKC → mayúsculas.
 *
 * @param {*} value - Código de barras escrito por el usuario.
 * @returns {*} Código canonicalizado, o el valor original si no es cadena.
 */
export function normalizeBarcode(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return value.trim().normalize('NFKC').toUpperCase();
}

/**
 * Comprueba que el código tenga entre 1 y 64 caracteres permitidos.
 *
 * @param {*} value - Código ya normalizado que se quiere validar.
 * @returns {boolean} true si coincide con BARCODE_PATTERN.
 */
export function isValidBarcode(value) {
  return typeof value === 'string' && BARCODE_PATTERN.test(value);
}
