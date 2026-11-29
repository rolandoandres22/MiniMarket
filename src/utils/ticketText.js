import { fieldError } from './httpError.js';
import { MAX_SALE_MONEY_CENTS } from './salesMoney.js';
import { expandDecimalExponential } from './productPercentage.js';

/**
 * Utilidades puras de contenido comercial para tickets (I2).
 * No hay Express, Mongoose, MongoDB, filesystem, reloj actual ni PDF.
 * La segmentación es lógica por caracteres: I3 hará la medición tipográfica real.
 */

export const TICKET_LEGEND = 'Comprobante no fiscal';
export const CANCELLED_LABEL = 'CANCELADA';
export const DEFAULT_TICKET_LINE_CHARS = 32;
/** Zona de presentación histórica; el instante persistido no se modifica. */
export const TICKET_TIME_ZONE = 'America/Argentina/Buenos_Aires';

const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const REPLACEMENT_CHARACTER = '\uFFFD';

/**
 * Arma el detalle de error de campo que comparten los validadores del módulo.
 *
 * @param {string} field - Nombre del campo inválido.
 * @param {string} message - Motivo de la invalidez.
 * @returns {object} Detalle con `field` y `message`.
 */
function invalidDetail(field, message) {
  return fieldError(field, message);
}

/**
 * Cuenta caracteres como puntos de código, no unidades UTF-16.
 *
 * @param {string} text - Texto a medir.
 * @returns {number} Cantidad de puntos de código.
 */
function codePointLength(text) {
  return Array.from(text).length;
}

/**
 * Valida texto humano sin reemplazar caracteres ni truncarlo.
 * Rechaza cadenas vacías (salvo `allowEmpty`), caracteres de control y el de reemplazo.
 *
 * @param {*} value - Texto a validar.
 * @param {string} field - Nombre del campo para el detalle de error.
 * @param {object[]} details - Lista donde se acumulan los detalles inválidos.
 * @param {{ allowEmpty?: boolean }} [options={}] - Permite texto vacío cuando es `true`.
 * @returns {string|undefined} El texto original o `undefined` si no es válido.
 */
export function validateTicketText(value, field, details, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') {
    details.push(invalidDetail(field, 'Debe ser una cadena de texto'));
    return undefined;
  }
  if (!allowEmpty && value.trim().length === 0) {
    details.push(invalidDetail(field, 'No puede estar vacío'));
    return undefined;
  }

  const invalid = Array.from(value).find(
    (character) => CONTROL_CHARACTER.test(character) || character === REPLACEMENT_CHARACTER
  );
  if (invalid !== undefined) {
    details.push(invalidDetail(field, 'Contiene un carácter no admitido'));
    return undefined;
  }

  return value;
}

/**
 * Valida un importe entero de centavos dentro del rango aprobado en 06.
 * No convierte el valor: lo devuelve tal cual cuando cumple el rango.
 *
 * @param {*} value - Importe en centavos.
 * @param {string} field - Nombre del campo para el error.
 * @param {object[]} details - Lista de errores.
 * @returns {number|undefined} El importe válido o `undefined`.
 */
export function validateTicketMoneyCents(value, field, details) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SALE_MONEY_CENTS) {
    details.push(
      invalidDetail(field, `Debe ser un entero seguro entre 0 y ${MAX_SALE_MONEY_CENTS}`)
    );
    return undefined;
  }
  return value;
}

/**
 * Formato ARS con separadores de es-AR (miles `.` y decimal `,`) construido
 * desde centavos enteros con BigInt. No usa Intl ni punto flotante.
 *
 * @param {number} cents - Importe en centavos.
 * @param {string} [field='importe'] - Nombre del campo para el error.
 * @param {object[]} [details=[]] - Lista donde se registra un importe inválido.
 * @returns {string|undefined} Texto formateado o `undefined` si no es válido.
 */
export function formatArsMoney(cents, field = 'importe', details = []) {
  const valid = validateTicketMoneyCents(cents, field, details);
  if (valid === undefined) {
    return undefined;
  }

  const value = BigInt(valid);
  const pesos = value / 100n;
  const centavos = value % 100n;
  const pesosText = pesos.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${pesosText},${centavos.toString().padStart(2, '0')}`;
}

/**
 * Formatea el valor porcentual ya validado por 06. No calcula el descuento:
 * solo produce una etiqueta legible desde el valor persistido.
 *
 * @param {number} value - Porcentaje persistido.
 * @param {string} field - Nombre del campo para los errores.
 * @param {object[]} details - Lista donde se registran las representaciones inválidas.
 * @returns {string|undefined} Etiqueta con el porcentaje o `undefined`.
 */
export function formatTicketPercentage(value, field, details) {
  const decimal = expandDecimalExponential(value);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (typeof value !== 'number' || !Number.isFinite(value) || !match) {
    details.push(invalidDetail(field, 'El porcentaje no tiene una representación decimal válida'));
    return undefined;
  }

  const fraction = (match[2] || '').slice(0, 2);
  if ((match[2] || '').length > 2) {
    details.push(invalidDetail(field, 'El descuento admite como máximo dos decimales'));
    return undefined;
  }

  const centiseconds = BigInt(match[1]) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (centiseconds > 10000n) {
    details.push(invalidDetail(field, 'El descuento porcentual debe estar entre 0 y 100'));
    return undefined;
  }

  const pesos = centiseconds / 100n;
  const decimals = centiseconds % 100n;
  if (decimals === 0n) {
    return `${pesos.toString()}%`;
  }

  const trimmed = decimals.toString().padStart(2, '0').replace(/0+$/u, '');
  return `${pesos.toString()},${trimmed}%`;
}

/**
 * Convierte un valor persistido de fecha a Date sin consultar el reloj actual.
 * Acepta `Date`, cadena o número y descarta los valores que no den una fecha válida.
 *
 * @param {*} value - Fecha persistida a interpretar.
 * @param {string} field - Nombre del campo para el error.
 * @param {object[]} details - Lista de errores.
 * @returns {Date|undefined} Fecha interpretada o `undefined`.
 */
export function parseTicketDate(value, field, details) {
  let date;
  if (value instanceof Date) {
    date = new Date(value.getTime());
  } else if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  } else {
    details.push(invalidDetail(field, 'Debe ser una fecha persistida válida'));
    return undefined;
  }

  if (!Number.isFinite(date.getTime())) {
    details.push(invalidDetail(field, 'Debe ser una fecha persistida válida'));
    return undefined;
  }
  return date;
}

/**
 * Representación legible en hora de Argentina. `Intl` recibe la zona IANA de
 * forma explícita: no depende de `TZ` ni de la configuración del servidor, y
 * nunca sustituye el instante persistido por la fecha actual.
 */
const ARGENTINA_DATE_FORMATTER = new Intl.DateTimeFormat('es-AR', {
  timeZone: TICKET_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
});

/**
 * Presenta un instante como fecha y hora de Argentina con formato fijo.
 * Toma los componentes del formateador IANA en vez de usar la zona del servidor.
 *
 * @param {Date} date - Instante a mostrar.
 * @returns {string} Texto con día/mes/año y hora en 24 horas.
 */
export function formatTicketDate(date) {
  const parts = {};
  for (const part of ARGENTINA_DATE_FORMATTER.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }
  return (
    `${parts.day}/${parts.month}/${parts.year} ` +
    `${parts.hour}:${parts.minute}:${parts.second}`
  );
}

/**
 * Envuelve texto por palabras y, si una palabra excede el límite, por puntos
 * de código. Conserva todos los caracteres: `lines.join('') === text`.
 * `maxChars` es un presupuesto lógico para I3, no un ancho físico en puntos.
 *
 * @param {string} text - Texto a repartir en líneas.
 * @param {number} [maxChars=DEFAULT_TICKET_LINE_CHARS] - Cantidad máxima de puntos por línea.
 * @returns {string[]} Líneas resultantes.
 * @throws {TypeError} si `text` no es cadena o `maxChars` no es entero positivo.
 */
export function splitTicketTextIntoLines(text, maxChars = DEFAULT_TICKET_LINE_CHARS) {
  if (typeof text !== 'string') {
    throw new TypeError('splitTicketTextIntoLines requiere una cadena');
  }
  if (!Number.isSafeInteger(maxChars) || maxChars < 1) {
    throw new TypeError('maxChars debe ser un entero positivo');
  }
  if (text.length === 0) {
    return [''];
  }

  const lines = [];
  let current = '';
  /**
   * Cierra la línea acumulada y la agrega al resultado si tiene contenido.
   */
  const flush = () => {
    if (current.length > 0) {
      lines.push(current);
      current = '';
    }
  };

  /**
   * Agrega un fragmento a la línea actual, cortando antes si supera el límite.
   *
   * @param {string} chunk - Fragmento de texto a incorporar.
   */
  const appendChunk = (chunk) => {
    const length = codePointLength(chunk);
    if (current.length > 0 && codePointLength(current) + length > maxChars) {
      flush();
    }
    current += chunk;
    if (codePointLength(current) >= maxChars) {
      flush();
    }
  };

  const tokens = text.match(/\S+|\s+/gu) ?? [];
  for (const token of tokens) {
    const length = codePointLength(token);
    if (length <= maxChars) {
      appendChunk(token);
      continue;
    }

    const characters = Array.from(token);
    for (let index = 0; index < characters.length; index += maxChars) {
      appendChunk(characters.slice(index, index + maxChars).join(''));
    }
  }

  if (current.length > 0 || lines.length === 0) {
    lines.push(current);
  }
  return lines;
}
