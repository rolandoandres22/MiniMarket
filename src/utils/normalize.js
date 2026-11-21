/**
 * Normalizadores compartidos por modelos, validadores y servicios de catálogos.
 * No eliminan acentos: "Cafe" y "Café" son valores distintos (ADR-024).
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

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
