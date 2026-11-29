import pino from 'pino';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  'token',
  'jwt',
  'secret',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.jwt',
  '*.secret'
];

/**
 * Crea el logger estructurado en JSON.
 * La redacción se configura por si algún módulo futuro registra objetos
 * completos; el logger actual solo registra campos explícitos y seguros.
 * @param {object} [options] Opciones de construcción.
 * @param {string} [options.level='info'] Nivel mínimo de registro.
 * @param {object} [options.destination] Destino de salida de Pino.
 * @returns {object} Instancia de Pino lista para registrar.
 */
export function createLogger({ level = 'info', destination } = {}) {
  const options = {
    level,
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]'
    }
  };

  return destination ? pino(options, destination) : pino(options);
}
