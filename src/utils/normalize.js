/**
 * Normalizadores compartidos por modelos, validadores y servicios de catálogos.
 * No eliminan acentos: "Cafe" y "Café" son valores distintos (ADR-024).
 */

/**
 * Recorta bordes, normaliza a NFKC, pasa a minúsculas y unifica espacios.
 * Conserva los acentos: "Cafe" y "Café" son categorías distintas (ADR-024).
 *
 * @param {*} value - Nombre de categoría a normalizar.
 * @returns {*} Categoría normalizada, o el valor original si no es cadena.
 */
export function normalizeCategoryName(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

/**
 * CUIT ausente (no enviado, null o cadena vacía) se representa siempre como
 * `undefined`, de modo que no compita en el índice parcial (ADR-025).
 * Si hay valor, se recorta y se le quitan guiones y espacios.
 *
 * @param {*} value - CUIT tal como llegó del cliente.
 * @returns {*} Dígitos sin separadores, undefined si está ausente o el valor original si no es cadena.
 */
export function normalizeCuit(value) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return undefined;
  }

  return trimmed.replace(/[-\s]/g, '');
}

/**
 * Valida los dos dígitos verificadores del CUIT con la ponderación 5..2.
 *
 * @param {*} digits - Cadena de 11 dígitos sin guiones ni espacios.
 * @returns {boolean} true si la longitud y el dígito verificador son correctos.
 */
export function isValidCuit(digits) {
  if (typeof digits !== 'string' || !/^\d{11}$/.test(digits)) {
    return false;
  }

  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((total, weight, index) => total + Number(digits[index]) * weight, 0);
  const remainder = sum % 11;
  const expected = remainder === 0 ? 0 : remainder === 1 ? 9 : 11 - remainder;

  return Number(digits[10]) === expected;
}

/**
 * Escapa los metacaracteres de una cadena para buscarla literalmente en RegExp.
 *
 * @param {string} value - Texto que se insertará en una expresión regular.
 * @returns {string} Texto con los caracteres especiales precedidos por contrabarra.
 */
export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
