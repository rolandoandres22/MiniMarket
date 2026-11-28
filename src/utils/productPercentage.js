import { fieldError, validationError } from './httpError.js';

/**
 * Conversión exacta de `profitPercentage` a centésimas de punto porcentual
 * (ADR-035). No usa `Math.round(value * 100)`: deriva las centésimas de la
 * representación decimal canónica del número JSON, expandiendo notación
 * exponencial y desplazando el punto decimal con dígitos y BigInt.
 * Las funciones son puras: solo leen el valor recibido y acumulan detalles.
 */

export const MAX_PROFIT_PERCENTAGE = 1000;
export const MAX_PROFIT_CENTISECONDS = MAX_PROFIT_PERCENTAGE * 100;

/** Expande `1e1` → `10` y `1e-3` → `0.001` sin alterar otros literales. */
export function expandDecimalExponential(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return String(value);
  }

  const text = String(value);
  const exponential = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text);
  if (!exponential) {
    return text;
  }

  const sign = exponential[1] === '-' ? '-' : '';
  const integer = exponential[2];
  const fraction = exponential[3] || '';
  const exponent = Number(exponential[4]);
  const digits = integer + fraction;
  const pointIndex = integer.length + exponent;

  if (pointIndex <= 0) {
    return `${sign}0.${'0'.repeat(-pointIndex)}${digits}`;
  }
  if (pointIndex >= digits.length) {
    return `${sign}${digits}${'0'.repeat(pointIndex - digits.length)}`;
  }
  return `${sign}${digits.slice(0, pointIndex)}.${digits.slice(pointIndex)}`;
}

/**
 * Devuelve `P` como entero o `undefined` y agrega un detalle por campo.
 * Rechaza cadenas, no finitos, fuera de rango y más de dos decimales sin
 * redondear ni aplicar tolerancias.
 */
export function parseProfitPercentage(value, field = 'profitPercentage', details = []) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    details.push(fieldError(field, 'El porcentaje debe ser un número JSON finito'));
    return undefined;
  }
  if (value < 0 || value > MAX_PROFIT_PERCENTAGE) {
    details.push(
      fieldError(field, `El porcentaje debe estar entre 0 y ${MAX_PROFIT_PERCENTAGE}`)
    );
    return undefined;
  }

  const decimal = expandDecimalExponential(value);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) {
    details.push(fieldError(field, 'El porcentaje no tiene una representación decimal válida'));
    return undefined;
  }

  const fraction = match[2] || '';
  if (fraction.length > 2) {
    details.push(fieldError(field, 'El porcentaje admite como máximo dos decimales'));
    return undefined;
  }

  const centiseconds = Number(BigInt(match[1]) * 100n + BigInt((fraction + '00').slice(0, 2)));
  if (!Number.isSafeInteger(centiseconds) || centiseconds > MAX_PROFIT_CENTISECONDS) {
    details.push(fieldError(field, 'El porcentaje escalado supera el límite permitido'));
    return undefined;
  }

  return centiseconds;
}

/** Igual que `parseProfitPercentage`, pero lanza el sobre de ADR-008. */
export function profitPercentageToCentiseconds(value, field = 'profitPercentage') {
  const details = [];
  const centiseconds = parseProfitPercentage(value, field, details);
  if (details.length > 0) {
    throw validationError(details);
  }
  return centiseconds;
}

export function isValidProfitPercentage(value) {
  const details = [];
  return parseProfitPercentage(value, 'profitPercentage', details) !== undefined;
}
