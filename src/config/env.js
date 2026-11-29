import { isIP } from 'node:net';

const NODE_ENVIRONMENTS = ['development', 'test', 'production'];
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
const DEFAULT_PORT = 3000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_RATE_LIMIT_MAX = 300;
const DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LOGIN_RATE_LIMIT_MAX = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_PATTERN = /^\.?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export const MIN_JWT_SECRET_LENGTH = 32;

/**
 * Error de configuración. Contiene solo mensajes sobre variables y reglas,
 * nunca los valores recibidos, para no filtrar secretos.
 */
export class ConfigError extends Error {
  /**
   * Guarda la lista de mensajes de validación y fija un nombre estable para el
   * error. Llama a `Error` con un texto genérico para no exponer valores.
   * @param {string[]} messages Descripciones de las variables o reglas inválidas.
   */
  constructor(messages) {
    super('Configuración inválida');
    this.name = 'ConfigError';
    this.messages = messages;
  }
}

/**
 * Convierte el puerto recibido a entero y valida que esté entre 1 y 65535.
 * Con un valor ausente o vacío aplica el puerto por defecto; si es inválido
 * agrega un mensaje a `errors` y devuelve `undefined`.
 * @param {unknown} rawValue Valor crudo de `PORT`.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @returns {number|undefined} Puerto válido, el valor por defecto o `undefined`.
 */
function parsePort(rawValue, errors) {
  if (rawValue === undefined || rawValue === '') {
    return DEFAULT_PORT;
  }

  const port = Number(rawValue);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('PORT debe ser un entero entre 1 y 65535.');
    return undefined;
  }

  return port;
}

/**
 * Interpreta un entero positivo y recurre al valor por defecto cuando falta o
 * no es válido. El nombre se usa para construir el mensaje de error.
 * @param {unknown} rawValue Valor crudo de la variable de entorno.
 * @param {number} fallback Valor a usar cuando la variable está ausente.
 * @param {string} name Nombre de la variable para el mensaje de error.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @returns {number} El entero positivo validado o `fallback`.
 */
function parsePositiveInteger(rawValue, fallback, name, errors) {
  if (rawValue === undefined || rawValue === '') {
    return fallback;
  }

  const value = Number(rawValue);
  if (!Number.isInteger(value) || value <= 0) {
    errors.push(`${name} debe ser un entero positivo.`);
    return fallback;
  }

  return value;
}

/**
 * Acepta solo `false` o una lista explícita de IP/CIDR del proxy inverso.
 * Rechaza `true` y los saltos numéricos: sin una topología verificada,
 * cualquiera de los dos permite que un cliente suplante `X-Forwarded-For`.
 * Valida cada entrada con `isIP`, quita duplicados y congela la lista final.
 * @param {unknown} rawValue Valor crudo de `TRUST_PROXY`.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @returns {false|string[]} `false` o la lista inmutable de IP/CIDR confiables.
 */
function parseTrustProxy(rawValue, errors) {
  if (rawValue === undefined || rawValue === '') {
    return false;
  }

  if (typeof rawValue !== 'string') {
    errors.push('TRUST_PROXY debe ser false o una lista de IP/CIDR separadas por comas.');
    return false;
  }

  const value = rawValue.trim();
  if (value === 'false') {
    return false;
  }

  // IMPORTANTE: Ante un valor ambiguo se elige no confiar en ningún proxy.
  // IMPORTANTE: Ese fail-closed evita que una X-Forwarded-For falsa altere el
  // IMPORTANTE: origen que consultan el rate limit y el logging de solicitudes.
  if (value === 'true') {
    errors.push('TRUST_PROXY=true no está permitido; use una lista explícita de IP/CIDR confiables.');
    return false;
  }

  if (/^\d+$/.test(value)) {
    errors.push('TRUST_PROXY no admite saltos numéricos; use una lista explícita de IP/CIDR confiables.');
    return false;
  }

  const entries = value.split(',').map((item) => item.trim());
  if (entries.some((item) => item === '')) {
    errors.push('TRUST_PROXY contiene una entrada vacía.');
    return false;
  }

  const trusted = [];
  for (const entry of entries) {
    const separator = entry.lastIndexOf('/');
    const address = separator === -1 ? entry : entry.slice(0, separator);
    const version = isIP(address);

    if (version === 0) {
      errors.push('TRUST_PROXY contiene una dirección IP inválida.');
      continue;
    }

    if (separator !== -1) {
      const rawPrefix = entry.slice(separator + 1);
      const maxPrefix = version === 4 ? 32 : 128;

      if (!/^\d+$/.test(rawPrefix)) {
        errors.push('TRUST_PROXY contiene un prefijo CIDR inválido.');
        continue;
      }

      const prefixLength = Number(rawPrefix);
      if (prefixLength < 1 || prefixLength > maxPrefix) {
        errors.push('TRUST_PROXY contiene un prefijo CIDR fuera de rango.');
        continue;
      }
    }

    trusted.push(entry);
  }

  if (trusted.length === 0) {
    return false;
  }

  return Object.freeze([...new Set(trusted)]);
}

/**
 * Recorta y valida un texto opcional aplicando el límite de longitud y el
 * patrón recibidos. Los valores ausentes o vacíos se normalizan a `''`.
 * @param {unknown} rawValue Valor crudo de la variable.
 * @param {string} name Nombre de la variable para el mensaje de error.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @param {object} [options] Opciones de validación.
 * @param {number} [options.maxLength=254] Cantidad máxima de caracteres.
 * @param {RegExp} [options.pattern] Patrón que debe cumplir el texto.
 * @returns {string} Texto normalizado o cadena vacía.
 */
function parseOptionalText(rawValue, name, errors, { maxLength = 254, pattern } = {}) {
  if (rawValue === undefined || rawValue === '') {
    return '';
  }

  if (typeof rawValue !== 'string') {
    errors.push(`${name} debe ser una cadena de texto.`);
    return '';
  }

  const value = rawValue.trim();
  if (value === '') {
    return '';
  }

  if (value.length > maxLength) {
    errors.push(`${name} no puede superar ${maxLength} caracteres.`);
    return '';
  }

  if (pattern && !pattern.test(value)) {
    errors.push(`${name} no tiene un formato válido.`);
    return '';
  }

  return value;
}

/**
 * Valida la contraseña del administrador inicial midiendo su tamaño en bytes
 * UTF-8, porque bcryptjs admite entre 8 y 72 bytes y no entre 8 y 72 caracteres.
 * @param {unknown} rawValue Valor crudo de `SEED_ADMIN_PASSWORD`.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @returns {string} La contraseña tal cual o cadena vacía si no es válida.
 */
function parseSeedPassword(rawValue, errors) {
  if (rawValue === undefined || rawValue === '') {
    return '';
  }

  if (typeof rawValue !== 'string') {
    errors.push('SEED_ADMIN_PASSWORD debe ser una cadena de texto.');
    return '';
  }

  const bytes = Buffer.byteLength(rawValue, 'utf8');
  if (bytes < 8 || bytes > 72) {
    errors.push('SEED_ADMIN_PASSWORD debe tener entre 8 y 72 bytes.');
    return '';
  }

  return rawValue;
}

/**
 * Convierte la lista separada por comas en orígenes absolutos http(s), sin
 * comodines ni barras finales, y elimina repetidos. Cada problema se acumula
 * en `errors` sin descartar los orígenes válidos restantes.
 * @param {unknown} rawValue Valor crudo de `CORS_ORIGINS`.
 * @param {string[]} errors Arreglo donde se acumulan los mensajes de error.
 * @returns {string[]} Lista de orígenes aceptados, posiblemente vacía.
 */
function parseCorsOrigins(rawValue, errors) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return [];
  }

  const origins = [];

  for (const item of rawValue.split(',')) {
    const origin = item.trim();

    if (origin === '') {
      continue;
    }

    if (origin === '*') {
      errors.push('CORS_ORIGINS no admite comodines (*).');
      continue;
    }

    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      errors.push(`CORS_ORIGINS contiene un origen inválido: "${origin}".`);
      continue;
    }

    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) {
      errors.push(
        `CORS_ORIGINS debe contener orígenes absolutos http(s) sin ruta ni barra final: "${origin}".`
      );
      continue;
    }

    origins.push(origin);
  }

  return [...new Set(origins)];
}

/**
 * Valida y normaliza la configuración a partir de un objeto de entorno.
 * Es una función pura: no lee process.env ni imprime valores.
 * Reúne todos los problemas antes de fallar y devuelve un objeto congelado.
 * @param {object} [rawEnv={}] Objeto con las variables de entorno a validar.
 * @returns {object} Configuración normalizada e inmutable.
 * @throws {ConfigError} Si alguna variable o regla no es válida.
 */
export function loadEnv(rawEnv = {}) {
  const errors = [];

  const nodeEnv = rawEnv.NODE_ENV === undefined || rawEnv.NODE_ENV === ''
    ? 'development'
    : rawEnv.NODE_ENV;

  if (!NODE_ENVIRONMENTS.includes(nodeEnv)) {
    errors.push('NODE_ENV debe ser development, test o production.');
  }

  const port = parsePort(rawEnv.PORT, errors);

  const mongodbUri = typeof rawEnv.MONGODB_URI === 'string' ? rawEnv.MONGODB_URI.trim() : '';
  if (mongodbUri === '') {
    errors.push('Falta MONGODB_URI.');
  } else if (!/^mongodb(\+srv)?:\/\//.test(mongodbUri)) {
    errors.push('MONGODB_URI debe comenzar con mongodb:// o mongodb+srv://.');
  }

  const jwtSecret = typeof rawEnv.JWT_SECRET === 'string' ? rawEnv.JWT_SECRET : '';
  if (jwtSecret === '') {
    errors.push('Falta JWT_SECRET.');
  } else if (jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
    errors.push(`JWT_SECRET debe tener al menos ${MIN_JWT_SECRET_LENGTH} caracteres.`);
  }

  const corsOrigins = parseCorsOrigins(rawEnv.CORS_ORIGINS, errors);
  if (nodeEnv === 'production' && corsOrigins.length === 0) {
    errors.push('CORS_ORIGINS es obligatoria en producción.');
  }

  const rateLimitWindowMs = parsePositiveInteger(
    rawEnv.RATE_LIMIT_WINDOW_MS,
    DEFAULT_RATE_LIMIT_WINDOW_MS,
    'RATE_LIMIT_WINDOW_MS',
    errors
  );

  const rateLimitMax = parsePositiveInteger(
    rawEnv.RATE_LIMIT_MAX,
    DEFAULT_RATE_LIMIT_MAX,
    'RATE_LIMIT_MAX',
    errors
  );

  const loginRateLimitWindowMs = parsePositiveInteger(
    rawEnv.LOGIN_RATE_LIMIT_WINDOW_MS,
    DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS,
    'LOGIN_RATE_LIMIT_WINDOW_MS',
    errors
  );

  const loginRateLimitMax = parsePositiveInteger(
    rawEnv.LOGIN_RATE_LIMIT_MAX,
    DEFAULT_LOGIN_RATE_LIMIT_MAX,
    'LOGIN_RATE_LIMIT_MAX',
    errors
  );

  const csrfCookieDomain = parseOptionalText(
    rawEnv.CSRF_COOKIE_DOMAIN,
    'CSRF_COOKIE_DOMAIN',
    errors,
    { maxLength: 253, pattern: DOMAIN_PATTERN }
  );

  const seedAdminEmail = parseOptionalText(
    rawEnv.SEED_ADMIN_EMAIL,
    'SEED_ADMIN_EMAIL',
    errors,
    { maxLength: 254, pattern: EMAIL_PATTERN }
  ).toLowerCase();

  const seedAdminPassword = parseSeedPassword(rawEnv.SEED_ADMIN_PASSWORD, errors);

  const seedAdminFirstName = parseOptionalText(
    rawEnv.SEED_ADMIN_FIRST_NAME,
    'SEED_ADMIN_FIRST_NAME',
    errors,
    { maxLength: 50 }
  );

  const seedAdminLastName = parseOptionalText(
    rawEnv.SEED_ADMIN_LAST_NAME,
    'SEED_ADMIN_LAST_NAME',
    errors,
    { maxLength: 50 }
  );

  const logLevel = rawEnv.LOG_LEVEL === undefined || rawEnv.LOG_LEVEL === ''
    ? 'info'
    : rawEnv.LOG_LEVEL;

  if (!LOG_LEVELS.includes(logLevel)) {
    errors.push(`LOG_LEVEL debe ser uno de: ${LOG_LEVELS.join(', ')}.`);
  }

  const trustProxy = parseTrustProxy(rawEnv.TRUST_PROXY, errors);

  if (errors.length > 0) {
    throw new ConfigError(errors);
  }

  return Object.freeze({
    nodeEnv,
    port,
    mongodbUri,
    jwtSecret,
    corsOrigins: Object.freeze(corsOrigins),
    rateLimitWindowMs,
    rateLimitMax,
    loginRateLimitWindowMs,
    loginRateLimitMax,
    csrfCookieDomain,
    seedAdminEmail,
    seedAdminPassword,
    seedAdminFirstName,
    seedAdminLastName,
    logLevel,
    trustProxy
  });
}
