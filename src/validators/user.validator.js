import { validationError, fieldError } from '../utils/httpError.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_BYTES = 72;
const MIN_PASSWORD_BYTES = 8;
const MAX_NAME_LENGTH = 50;
const ROLES = ['admin', 'seller'];

/**
 * Pone el email en forma comparable: recorta espacios y lo pasa a minúsculas.
 * Si el valor no es una cadena, lo devuelve sin cambios para que la validación
 * posterior informe el error correspondiente.
 *
 * @param {*} value Email crudo recibido en el cuerpo.
 * @returns {*} Email normalizado o el valor original si no es texto.
 */
export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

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
 * Valida un email como texto no vacío de hasta 254 caracteres con formato
 * básico, devolviendo siempre su forma normalizada.
 *
 * @param {*} value Email crudo del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Email normalizado o `undefined` si no es válido.
 */
function checkEmail(value, field, details) {
  const normalized = normalizeEmail(value);

  if (typeof normalized !== 'string' || normalized.length === 0 || normalized.length > MAX_EMAIL_LENGTH) {
    details.push(fieldError(field, 'El email es obligatorio y no puede superar 254 caracteres'));
    return undefined;
  }

  if (!EMAIL_PATTERN.test(normalized)) {
    details.push(fieldError(field, 'El email no tiene un formato válido'));
    return undefined;
  }

  return normalized;
}

/**
 * Valida la contraseña midiendo bytes UTF-8 (8..72) y exigiendo letras y
 * dígitos; la longitud no se cuenta en caracteres.
 *
 * @param {*} value Contraseña cruda del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Contraseña original o `undefined` si no cumple.
 */
function checkPassword(value, field, details) {
  if (typeof value !== 'string') {
    details.push(fieldError(field, 'La contraseña es obligatoria'));
    return undefined;
  }

  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes < MIN_PASSWORD_BYTES || bytes > MAX_PASSWORD_BYTES) {
    details.push(fieldError(field, 'La contraseña debe tener entre 8 y 72 bytes'));
    return undefined;
  }

  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    details.push(fieldError(field, 'La contraseña debe incluir letras y dígitos'));
    return undefined;
  }

  return value;
}

/**
 * Valida un nombre o apellido como cadena recortada de 1..50 caracteres.
 *
 * @param {*} value Valor crudo del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Nombre recortado o `undefined` si no es válido.
 */
function checkName(value, field, details) {
  if (typeof value !== 'string') {
    details.push(fieldError(field, 'El nombre es obligatorio'));
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) {
    details.push(fieldError(field, `Debe tener entre 1 y ${MAX_NAME_LENGTH} caracteres`));
    return undefined;
  }

  return trimmed;
}

/**
 * Comprueba que el rol figure entre los dos perfiles permitidos del sistema.
 *
 * @param {*} value Rol crudo del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Rol validado o `undefined` si no es permitido.
 */
function checkRole(value, field, details) {
  if (!ROLES.includes(value)) {
    details.push(fieldError(field, `El rol debe ser uno de: ${ROLES.join(', ')}`));
    return undefined;
  }

  return value;
}

/**
 * Exige un booleano estricto para flags como `isActive`.
 *
 * @param {*} value Valor crudo del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @returns {boolean|undefined} El booleano recibido o `undefined` si no lo es.
 */
function checkBoolean(value, field, details) {
  if (typeof value !== 'boolean') {
    details.push(fieldError(field, 'Debe ser un booleano'));
    return undefined;
  }

  return value;
}

/**
 * Convierte `page` o `limit` en entero positivo, con un tope opcional.
 * Las cadenas numéricas se convierten después de descartar las vacías.
 *
 * @param {*} value Valor crudo del parámetro de consulta.
 * @param {string} field Nombre del parámetro para los mensajes.
 * @param {Array} details Lista de errores acumulados.
 * @param {number} [max] Máximo admitido, si se quiere acotar.
 * @returns {number|undefined} Entero validado o `undefined` si no lo es.
 */
function parsePositiveInteger(value, field, details, max) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    details.push(fieldError(field, `Debe ser un entero positivo${max ? ` hasta ${max}` : ''}`));
    return undefined;
  }

  return parsed;
}

/**
 * Valida el login: email con formato y contraseña no vacía, sin aplicar la
 * política de complejidad que sí se exige al crear o cambiar contraseñas.
 *
 * @param {Object} body Cuerpo con `email` y `password`.
 * @returns {{email: string, password: string}} Credenciales normalizadas.
 * @throws {HttpError} Si el email es inválido o falta la contraseña.
 */
export function validateLogin(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const email = checkEmail(source.email, 'email', details);

  if (typeof source.password !== 'string' || source.password.length === 0) {
    details.push(fieldError('password', 'La contraseña es obligatoria'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return { email, password: source.password };
}

/**
 * Valida el alta de usuario: nombre, apellido, email y contraseña; el rol
 * default es `seller` y el usuario queda activo si no se indica lo contrario.
 *
 * @param {Object} body Cuerpo del usuario a crear.
 * @returns {Object} Datos normalizados, incluido `password` sin hashear.
 * @throws {HttpError} Si algún campo obligatorio no cumple el contrato.
 */
export function validateCreateUser(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const firstName = checkName(source.firstName, 'firstName', details);
  const lastName = checkName(source.lastName, 'lastName', details);
  const email = checkEmail(source.email, 'email', details);
  const password = checkPassword(source.password, 'password', details);
  const role = source.role === undefined ? 'seller' : checkRole(source.role, 'role', details);
  const isActive = source.isActive === undefined ? true : checkBoolean(source.isActive, 'isActive', details);

  if (details.length > 0) {
    fail(details);
  }

  return { firstName, lastName, email, password, role, isActive };
}

/**
 * Valida la edición administrativa: nombre, apellido, email, rol y estado,
 * con al menos un campo editable; la contraseña se gestiona aparte.
 *
 * @param {Object} body Cuerpo con los cambios del usuario.
 * @returns {Object} Solo los campos que se deben actualizar.
 * @throws {HttpError} Si hay campos no permitidos o el cuerpo está vacío.
 */
export function validateUpdateUser(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const allowed = ['firstName', 'lastName', 'email', 'role', 'isActive'];
  const unknown = Object.keys(source).filter((key) => !allowed.includes(key));

  for (const key of unknown) {
    details.push(fieldError(key, 'Campo no permitido en la edición de usuarios'));
  }

  const result = {};
  if (source.firstName !== undefined) result.firstName = checkName(source.firstName, 'firstName', details);
  if (source.lastName !== undefined) result.lastName = checkName(source.lastName, 'lastName', details);
  if (source.email !== undefined) result.email = checkEmail(source.email, 'email', details);
  if (source.role !== undefined) result.role = checkRole(source.role, 'role', details);
  if (source.isActive !== undefined) result.isActive = checkBoolean(source.isActive, 'isActive', details);

  if (Object.keys(result).length === 0 && details.length === 0) {
    details.push(fieldError('body', 'Debe incluir al menos un campo editable'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida la edición del perfil propio: únicamente nombre y apellido, sin
 * rol, estado ni contraseña, y con al menos uno de esos dos campos.
 *
 * @param {Object} body Cuerpo de la solicitud de perfil.
 * @returns {{firstName?: string, lastName?: string}} Campos a actualizar.
 * @throws {HttpError} Si aparece un campo ajeno o no se envía ninguno.
 */
export function validateProfileUpdate(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const allowed = ['firstName', 'lastName'];
  const unknown = Object.keys(source).filter((key) => !allowed.includes(key));

  for (const key of unknown) {
    details.push(fieldError(key, 'Campo no permitido en el perfil propio'));
  }

  const result = {};
  if (source.firstName !== undefined) result.firstName = checkName(source.firstName, 'firstName', details);
  if (source.lastName !== undefined) result.lastName = checkName(source.lastName, 'lastName', details);

  if (Object.keys(result).length === 0 && details.length === 0) {
    details.push(fieldError('body', 'Debe incluir firstName o lastName'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida el cambio de estado de un usuario: exige `isActive` booleano.
 *
 * @param {Object} body Cuerpo del endpoint de estado.
 * @returns {{isActive: boolean}} Estado nuevo ya comprobado.
 * @throws {HttpError} Si `isActive` falta o no es booleano.
 */
export function validateStatusUpdate(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const isActive = checkBoolean(source.isActive, 'isActive', details);

  if (details.length > 0) {
    fail(details);
  }

  return { isActive };
}

/**
 * Valida el restablecimiento de contraseña hecho por un administrador:
 * exige `newPassword` con la política completa, sin contraseña actual.
 *
 * @param {Object} body Cuerpo del restablecimiento.
 * @returns {{newPassword: string}} Contraseña nueva validada, sin hashear.
 * @throws {HttpError} Si `newPassword` no cumple la política.
 */
export function validatePasswordReset(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const newPassword = checkPassword(source.newPassword, 'newPassword', details);

  if (details.length > 0) {
    fail(details);
  }

  return { newPassword };
}

/**
 * Valida el cambio de contraseña del propio usuario: la actual debe estar
 * presente y la nueva debe cumplir la política de longitud y caracteres.
 *
 * @param {Object} body Cuerpo con `currentPassword` y `newPassword`.
 * @returns {{currentPassword: string, newPassword: string}} Contraseñas validadas.
 * @throws {HttpError} Si falta la actual o la nueva no cumple la política.
 */
export function validatePasswordChange(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};

  if (typeof source.currentPassword !== 'string' || source.currentPassword.length === 0) {
    details.push(fieldError('currentPassword', 'La contraseña actual es obligatoria'));
  }

  const newPassword = checkPassword(source.newPassword, 'newPassword', details);

  if (details.length > 0) {
    fail(details);
  }

  return { currentPassword: source.currentPassword, newPassword };
}

/**
 * Normaliza la paginación de listados de usuarios: `page` default 1,
 * `limit` default 20 y tope 100, con enteros positivos.
 *
 * @param {Object} query Parámetros crudos de la query.
 * @returns {{page: number, limit: number}} Paginación validada.
 * @throws {HttpError} Si `page` o `limit` no son enteros positivos.
 */
export function validatePagination(query) {
  const details = [];
  const source = query && typeof query === 'object' ? query : {};
  const page = source.page === undefined ? 1 : parsePositiveInteger(source.page, 'page', details);
  const limit = source.limit === undefined ? 20 : parsePositiveInteger(source.limit, 'limit', details, 100);

  if (details.length > 0) {
    fail(details);
  }

  return { page, limit };
}

export { MAX_PASSWORD_BYTES };
