import bcrypt from 'bcryptjs';
import { MAX_PASSWORD_BYTES } from '../validators/user.validator.js';
import { validationError, fieldError } from '../utils/httpError.js';

const SALT_ROUNDS = 10;

// Hash real de una contraseña inexistente: permite igualar el tiempo de
// respuesta cuando el email no está registrado, sin revelar si existe.
export const DUMMY_HASH = '$2b$10$olJm8evtBAbdp7ijmMHjDuPnqfK3Ae2M.u1/5sc5D8xUYngeMLv92';

/**
 * Rechaza textos que no sean cadena o que superen el límite de bytes permitido.
 *
 * @param {string} plain - Contraseña en texto plano.
 * @param {string} field - Nombre del campo para el mensaje de error.
 * @returns {void} Sin valor de retorno.
 * @throws {HttpError} 400 si el texto excede el tamaño permitido.
 */
function assertLength(plain, field) {
  if (typeof plain !== 'string' || Buffer.byteLength(plain, 'utf8') > MAX_PASSWORD_BYTES) {
    throw validationError([fieldError(field, `La contraseña no puede superar ${MAX_PASSWORD_BYTES} bytes`)]);
  }
}

// IMPORTANTE: bcryptjs guarda la sal junto al resultado, por lo que la
// contraseña nunca se conserva en claro. Cada generación da un valor distinto.
/**
 * Genera una clave derivada de la contraseña usando bcryptjs y sal propia.
 *
 * @param {string} plain - Contraseña en texto plano.
 * @returns {Promise<string>} Valor almacenable generado por bcryptjs.
 */
export async function hashPassword(plain) {
  assertLength(plain, 'password');
  return bcrypt.hash(plain, SALT_ROUNDS);
}

/**
 * Compara una contraseña en texto plano con el valor guardado.
 * Si no hay valor guardado, compara contra una referencia fija para no revelar
 * si el correo existe a través del tiempo de respuesta.
 *
 * @param {string} plain - Contraseña en texto plano.
 * @param {string} hash - Valor guardado, o una cadena vacía.
 * @returns {Promise<boolean>} `true` si coinciden.
 */
export async function comparePassword(plain, hash) {
  assertLength(plain, 'password');
  return bcrypt.compare(plain, typeof hash === 'string' && hash !== '' ? hash : DUMMY_HASH);
}

/**
 * Ejecuta una comparación contra una referencia fija para igualar tiempos.
 *
 * @param {string} plain - Contraseña en texto plano.
 * @returns {Promise<boolean>} Resultado de la comparación de referencia.
 */
export function compareWithDummy(plain) {
  return comparePassword(plain, DUMMY_HASH);
}
