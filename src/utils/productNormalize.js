/**
 * Normalizadores puros de productos. No lanzan errores HTTP: los validadores
 * de `src/validators/product.validator.js` son los que deciden si un valor
 * normalizado cumple el contrato aprobado (ADR-030 y ADR-036).
 * No se reutiliza `src/utils/normalize.js` porque pertenece a 03-catalogos.
 */

export const BARCODE_PATTERN = /^[A-Z0-9_-]{1,64}$/;

/** Cuenta puntos de código Unicode, no unidades UTF-16 (ADR-036). */
export function countCodePoints(value) {
  if (typeof value !== 'string') {
    return 0;
  }

  return [...value].length;
}

/** Recorta espacios extremos sin alterar acentos ni caracteres internos. */
export function normalizeProductText(value) {
  return typeof value === 'string' ? value.trim() : value;
}

/** Orden exacto de ADR-030: trim → NFKC → mayúsculas. */
export function normalizeBarcode(value) {
  if (typeof value !== 'string') {
    return value;
  }

  return value.trim().normalize('NFKC').toUpperCase();
}

export function isValidBarcode(value) {
  return typeof value === 'string' && BARCODE_PATTERN.test(value);
}
