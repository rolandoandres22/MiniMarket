import { validationError, fieldError } from '../utils/httpError.js';
import { normalizeCategoryName } from '../utils/normalize.js';

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;

/**
 * Detiene la validación lanzando el sobre de error con todos los detalles
 * acumulados hasta ese momento.
 *
 * @param {Array} details Errores por campo ya reunidos.
 * @throws {validationError} Siempre, con los detalles recibidos.
 */
function fail(details) {
  throw validationError(details);
}

/**
 * Comprueba que el nombre sea texto no vacío y no exceda el límite de longitud;
 * conserva el valor original sin recortar.
 *
 * @param {unknown} value Nombre recibido.
 * @param {Array} details Lista de errores por campo.
 * @returns {string|undefined} El nombre válido o `undefined` si falló.
 */
function checkName(value, details) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > MAX_NAME_LENGTH) {
    details.push(fieldError('name', `El nombre es obligatorio y no puede superar ${MAX_NAME_LENGTH} caracteres`));
    return undefined;
  }

  return value;
}

/**
 * Verifica que la descripción sea una cadena y no supere el máximo permitido.
 *
 * @param {unknown} value Descripción recibida.
 * @param {Array} details Lista de errores por campo.
 * @returns {string|undefined} La descripción válida o `undefined` si falló.
 */
function checkDescription(value, details) {
  if (typeof value !== 'string' || value.length > MAX_DESCRIPTION_LENGTH) {
    details.push(fieldError('description', `La descripción no puede superar ${MAX_DESCRIPTION_LENGTH} caracteres`));
    return undefined;
  }

  return value;
}

/**
 * Exige que el valor sea un booleano JSON (`true` o `false`), sin conversiones.
 *
 * @param {unknown} value Valor a comprobar.
 * @param {string} field Nombre del campo para el detalle de error.
 * @param {Array} details Lista de errores por campo.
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
 * Recorre las claves recibidas y registra un error por cada una que no esté
 * permitida; `isActive` tiene un mensaje propio porque su cambio va por otra ruta.
 *
 * @param {Object} source Cuerpo recibido.
 * @param {string[]} allowed Nombres de campos aceptados.
 * @param {Array} details Lista de errores por campo.
 * @param {string} message Mensaje usado para el resto de campos desconocidos.
 * @returns {void}
 */
function rejectUnknown(source, allowed, details, message) {
  for (const key of Object.keys(source)) {
    if (allowed.includes(key)) {
      continue;
    }

    details.push(
      key === 'isActive'
        ? fieldError('isActive', 'El estado solo se cambia mediante PATCH /api/categories/:id/status')
        : fieldError(key, message)
    );
  }
}

/**
 * Valida el alta de categoría: solo acepta nombre, descripción y estado,
 * deriva `nameNormalized` y aplica defaults para los campos omitidos.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} DTO de alta con `name`, `nameNormalized` y campos opcionales.
 * @throws {validationError} Si hay campos no permitidos o valores inválidos.
 */
export function validateCreateCategory(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  rejectUnknown(source, ['name', 'description', 'isActive'], details, 'Campo no permitido en el alta de categorías');

  const name = checkName(source.name, details);
  const result = { name, nameNormalized: normalizeCategoryName(name) };

  if (source.description !== undefined) {
    result.description = checkDescription(source.description, details);
  }
  if (source.isActive !== undefined) {
    result.isActive = checkBoolean(source.isActive, 'isActive', details);
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida la edición parcial de una categoría: solo admite nombre y descripción,
 * recalcula `nameNormalized` cuando llega el nombre y exige al menos un campo.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {Object} Solo los campos editables enviados y válidos.
 * @throws {validationError} Si no hay cambios, hay campos prohibidos o valores inválidos.
 */
export function validateUpdateCategory(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  rejectUnknown(source, ['name', 'description'], details, 'Campo no permitido en la edición de categorías');

  const result = {};
  if (source.name !== undefined) {
    result.name = checkName(source.name, details);
    result.nameNormalized = normalizeCategoryName(result.name);
  }
  if (source.description !== undefined) {
    result.description = checkDescription(source.description, details);
  }

  if (Object.keys(result).length === 0 && details.length === 0) {
    details.push(fieldError('body', 'Debe incluir al menos un campo editable'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida el cuerpo del cambio de estado: exige únicamente `isActive` booleano
 * y rechaza cualquier otro campo.
 *
 * @param {unknown} body Cuerpo JSON recibido.
 * @returns {{isActive: boolean}} El estado solicitado.
 * @throws {validationError} Si falta `isActive`, no es booleano o hay campos extra.
 */
export function validateCategoryStatus(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  rejectUnknown(source, ['isActive'], details, 'Campo no permitido en el cambio de estado');

  if (source.isActive === undefined) {
    details.push(fieldError('isActive', 'isActive es obligatorio'));
  } else {
    checkBoolean(source.isActive, 'isActive', details);
  }

  if (details.length > 0) {
    fail(details);
  }

  return { isActive: source.isActive };
}
