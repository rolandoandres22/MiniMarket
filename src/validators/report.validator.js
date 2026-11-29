import { fieldError, validationError } from '../utils/httpError.js';

const RANGE_PARAMS = ['from', 'to'];
const PAGINATION_PARAMS = ['page', 'limit'];
const ALLOWED_PARAMS = [...RANGE_PARAMS, ...PAGINATION_PARAMS];
const LOW_STOCK_PARAMS = [...PAGINATION_PARAMS];
const CANONICAL_INTEGER = /^[1-9]\d*$/;
const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;
export const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * Lanza una única respuesta de validación con todos los detalles reunidos.
 *
 * @param {Array} details Errores de campo acumulados por el validador.
 * @returns {never} No hay retorno: la función siempre lanza.
 * @throws {HttpError} Error `VALIDATION_ERROR` que arrastra `details`.
 */
function fail(details) {
  throw validationError(details);
}

/**
 * Analiza un timestamp ISO 8601 con zona explícita sin delegar en Date.parse:
 * valida componentes, calendario, fracción de milisegundos y offset.
 */
function parseTimestamp(value, field, details) {
  if (typeof value !== 'string') {
    details.push(fieldError(field, 'Debe ser un timestamp ISO 8601 con zona horaria explícita'));
    return undefined;
  }

  const match = ISO_TIMESTAMP.exec(value);
  if (!match) {
    details.push(fieldError(field, 'Debe ser ISO 8601 con zona explícita (Z o ±HH:MM) y hasta 3 decimales'));
    return undefined;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);

  if (hour > 23 || minute > 59 || second > 59) {
    details.push(fieldError(field, 'Componentes de hora inválidos'));
    return undefined;
  }

  // `setUTCFullYear` evita el tratamiento especial de años 00..99 de Date.UTC.
  const instant = new Date(0);
  instant.setUTCFullYear(year, month - 1, day);
  instant.setUTCHours(hour, minute, second, fraction ? Number(fraction.padEnd(3, '0')) : 0);

  const calendarValid =
    instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === month - 1 &&
    instant.getUTCDate() === day;
  if (!calendarValid) {
    details.push(fieldError(field, 'La fecha del calendario no existe'));
    return undefined;
  }

  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) {
      details.push(fieldError(field, 'El offset horario es inválido'));
      return undefined;
    }
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  }

  const utcMs = instant.getTime() - offsetMinutes * 60 * 1000;
  if (!Number.isSafeInteger(utcMs)) {
    details.push(fieldError(field, 'El instante no es un entero seguro'));
    return undefined;
  }

  return { utcMs, label: new Date(utcMs).toISOString() };
}

/**
 * Convierte `page` o `limit` en entero positivo seguro dentro del tope dado.
 * Un parámetro ausente toma el default; uno repetido o no canónico se informa.
 *
 * @param {Object} source Query original del reporte.
 * @param {string} field Nombre del parámetro leído de `source[field]`.
 * @param {Array} details Lista donde se acumulan los errores de campo.
 * @param {Object} options Reglas de conversión.
 * @param {number} options.defaultValue Valor usado si no se informa.
 * @param {number} [options.max] Tope máximo opcional del entero.
 * @returns {number|undefined} Entero normalizado, default o `undefined` si falló.
 */
function parseIntegerParam(source, field, details, { defaultValue, max }) {
  const value = source[field];
  if (value === undefined) {
    return defaultValue;
  }
  if (Array.isArray(value)) {
    details.push(fieldError(field, 'El parámetro no puede repetirse'));
    return undefined;
  }

  let parsed;
  if (typeof value === 'string') {
    // Excluye signos, ceros a la izquierda, decimales y notación exponencial.
    if (!CANONICAL_INTEGER.test(value)) {
      details.push(fieldError(field, 'Debe ser un entero positivo en notación decimal'));
      return undefined;
    }
    parsed = Number(value);
  } else if (typeof value === 'number') {
    parsed = value;
  } else {
    details.push(fieldError(field, 'Debe ser un entero positivo en notación decimal'));
    return undefined;
  }

  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    details.push(
      fieldError(field, `Debe ser un entero positivo${max === undefined ? '' : ` hasta ${max}`} y seguro`)
    );
    return undefined;
  }
  return parsed;
}

/**
 * Núcleo común de los tres reportes. Las reglas de enteros y desplazamiento
 * seguro son idénticas; cambian los parámetros admitidos, la obligatoriedad
 * del par de fechas y el default de `limit` (20 en /sales, 10 en /top-products
 * según P09-06 y 20 en /low-stock según el contrato de I3).
 */
function normalizeReportQuery(
  query,
  { requireRange, defaultLimit, allowedParams = ALLOWED_PARAMS }
) {
  const details = [];
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const acceptsRange = RANGE_PARAMS.some((param) => allowedParams.includes(param));

  for (const key of Object.keys(source).sort()) {
    if (!allowedParams.includes(key)) {
      details.push(fieldError(key, 'Parámetro no admitido'));
    }
  }

  const hasFrom = Object.prototype.hasOwnProperty.call(source, 'from');
  const hasTo = Object.prototype.hasOwnProperty.call(source, 'to');
  let from;
  let to;

  if (acceptsRange && (requireRange || hasFrom || hasTo)) {
    from = parseTimestamp(source.from, 'from', details);
    to = parseTimestamp(source.to, 'to', details);

    if (!requireRange && hasFrom !== hasTo) {
      details.push(fieldError(hasFrom ? 'to' : 'from', 'from y to deben aportarse juntos'));
    }
  }

  const page = parseIntegerParam(source, 'page', details, { defaultValue: 1 });
  const limit = parseIntegerParam(source, 'limit', details, { defaultValue: defaultLimit, max: 100 });

  if (page !== undefined && limit !== undefined && !Number.isSafeInteger((page - 1) * limit)) {
    details.push(fieldError('page', 'La página supera el desplazamiento seguro'));
  }

  if (from && to) {
    // IMPORTANTE: Las fechas se comparan como instantes UTC ya normalizados,
    // así que offsets distintos no cambian el período pedido; además `to` debe
    // ser posterior y la duración no puede superar MAX_RANGE_MS (366 días).
    const duration = to.utcMs - from.utcMs;
    if (duration <= 0) {
      details.push(fieldError('to', 'Debe ser posterior a from'));
    } else if (duration > MAX_RANGE_MS) {
      details.push(fieldError('to', `El período no puede superar ${MAX_RANGE_MS} milisegundos (366 días)`));
    }
  }

  if (details.length > 0) {
    fail(details);
  }

  return {
    from: from ? new Date(from.utcMs) : null,
    to: to ? new Date(to.utcMs) : null,
    fromLabel: from?.label ?? null,
    toLabel: to?.label ?? null,
    page,
    limit
  };
}

/**
 * Parámetros exactos de `GET /api/reports/sales` (P09-02): from/to obligatorios
 * y page/limit opcionales. Sin filtros adicionales ni conversiones silenciosas.
 */
export function validateSalesReportQuery(query) {
  return normalizeReportQuery(query, { requireRange: true, defaultLimit: 20 });
}

/**
 * Parámetros exactos de `GET /api/reports/top-products` (P09-06): from/to
 * opcionales pero indivisibles, page default 1 y limit default 10 (máx 100).
 */
export function validateTopProductsReportQuery(query) {
  return normalizeReportQuery(query, { requireRange: false, defaultLimit: 10 });
}

/**
 * Parámetros exactos de `GET /api/reports/low-stock` (I3): solo `page` y
 * `limit`, con default 20 y máximo 100. `from`/`to` y cualquier otro nombre
 * son desconocidos, no filtros silenciosos.
 */
export function validateLowStockReportQuery(query) {
  return normalizeReportQuery(query, {
    requireRange: false,
    defaultLimit: 20,
    allowedParams: LOW_STOCK_PARAMS
  });
}
