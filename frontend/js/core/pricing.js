/**
 * Regla comercial de ADR-004/ADR-035 replicada en el frontend.
 *
 * La API calcula el precio de venta y el formulario solo lo muestra. Para que
 * el valor informado coincida con el persistido, la aritmética intermedia es
 * BigInt y el porcentaje se deriva de su representación decimal canónica,
 * sin multiplicaciones binarias ni redondeos adicionales.
 */

export const MAX_MONEY_CENTS = 999999999;
export const MAX_PROFIT_PERCENTAGE = 1000;
export const MAX_PROFIT_CENTISECONDS = MAX_PROFIT_PERCENTAGE * 100;

/** Expande `1e1` → `10` y `1e-3` → `0.001`, como hace el backend. */
function expandDecimalExponential(value) {
  const text = String(value);
  const exponential = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text);
  if (!exponential) return text;

  const sign = exponential[1] === '-' ? '-' : '';
  const integer = exponential[2];
  const fraction = exponential[3] || '';
  const exponent = Number(exponential[4]);
  const digits = integer + fraction;
  const pointIndex = integer.length + exponent;

  if (pointIndex <= 0) return `${sign}0.${'0'.repeat(-pointIndex)}${digits}`;
  if (pointIndex >= digits.length) return `${sign}${digits}${'0'.repeat(pointIndex - digits.length)}`;
  return `${sign}${digits.slice(0, pointIndex)}.${digits.slice(pointIndex)}`;
}

function decimalToScaled(value, maxScaled) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;

  const match = /^(\d+)(?:\.(\d+))?$/.exec(expandDecimalExponential(value));
  if (!match) return null;

  const fraction = match[2] ?? '';
  if (fraction.length > 2) return null;

  const scaled = BigInt(match[1]) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (scaled > BigInt(maxScaled)) return null;
  return Number(scaled);
}

/** Convierte pesos escritos por el usuario a centavos enteros, o `null`. */
export function pesosToCentsExact(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (text === '') return null;

  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return decimalToScaled(amount, MAX_MONEY_CENTS);
}

/** Convierte el porcentaje a centésimas de punto porcentual (`P`), o `null`. */
export function percentageToCentiseconds(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (text === '') return null;

  const amount = Number(text);
  if (!Number.isFinite(amount) || amount > MAX_PROFIT_PERCENTAGE) return null;
  return decimalToScaled(amount, MAX_PROFIT_CENTISECONDS);
}

/** `floor((costo * (10000 + P) + 5000) / 10000)` con un único half-up. */
export function calculateSalePriceCents(costPriceCents, centiseconds) {
  if (
    !Number.isSafeInteger(costPriceCents) ||
    costPriceCents < 0 ||
    costPriceCents > MAX_MONEY_CENTS ||
    !Number.isSafeInteger(centiseconds) ||
    centiseconds < 0 ||
    centiseconds > MAX_PROFIT_CENTISECONDS
  ) {
    return null;
  }

  const numerator = BigInt(costPriceCents) * (10000n + BigInt(centiseconds)) + 5000n;
  const price = numerator / 10000n;
  if (price > BigInt(MAX_MONEY_CENTS)) return null;
  return Number(price);
}

/** Precio informativo del formulario en centavos, o `null` si falta información. */
export function calculateDisplayedPriceCents(costValue, percentageValue) {
  const costPriceCents = pesosToCentsExact(costValue);
  const centiseconds = percentageToCentiseconds(percentageValue);
  if (costPriceCents === null || centiseconds === null) return null;
  return calculateSalePriceCents(costPriceCents, centiseconds);
}

/** Representación exacta pesos.centavos para un input type="number". */
export function centsToPesosInput(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_MONEY_CENTS) return '';
  const value = BigInt(cents);
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}
