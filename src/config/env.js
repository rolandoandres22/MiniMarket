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
  constructor(messages) {
    super('Configuración inválida');
    this.name = 'ConfigError';
    this.messages = messages;
  }
}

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
