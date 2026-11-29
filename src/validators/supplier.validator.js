import { validationError, fieldError } from '../utils/httpError.js';
import { isValidCuit, normalizeCuit } from '../utils/normalize.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BUSINESS_NAME_LENGTH = 150;
const MAX_PHONE_LENGTH = 30;
const MAX_EMAIL_LENGTH = 254;
const MAX_ADDRESS_LENGTH = 200;
const MAX_NOTES_LENGTH = 1000;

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
 * Verifica que un campo sea texto y que, recortado, respete la longitud
 * mínima y máxima indicadas.
 *
 * @param {*} value Valor crudo del campo.
 * @param {string} field Nombre del campo para los mensajes.
 * @param {number} min Cantidad mínima de caracteres después de `trim()`.
 * @param {number} max Cantidad máxima de caracteres después de `trim()`.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Texto recortado o `undefined` si no es válido.
 */
function checkString(value, field, min, max, details) {
  if (typeof value !== 'string') {
    details.push(fieldError(field, 'Debe ser una cadena de texto'));
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    details.push(fieldError(field, `Debe tener entre ${min} y ${max} caracteres`));
    return undefined;
  }

  return trimmed;
}

/**
 * Valida el email del proveedor como texto recortado con formato básico.
 * Reutiliza `checkString` para la longitud y luego aplica el patrón.
 *
 * @param {*} value Valor crudo de `email`.
 * @param {Array} details Lista de errores acumulados.
 * @returns {string|undefined} Email recortado o `undefined` si no es válido.
 */
function checkEmail(value, details) {
  const email = checkString(value, 'email', 1, MAX_EMAIL_LENGTH, details);
  if (email !== undefined && !EMAIL_PATTERN.test(email)) {
    details.push(fieldError('email', 'El email no tiene un formato válido'));
    return undefined;
  }

  return email;
}

/**
 * Exige un booleano estricto: ni cadenas "true" ni valores que puedan
 * convertirse implícitamente.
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
 * Detecta campos no permitidos en el cuerpo y explica que `isActive` solo
 * se cambia mediante su endpoint dedicado de estado.
 *
 * @param {Object} source Cuerpo crudo a revisar.
 * @param {string[]} allowed Nombres de campo aceptados en esta operación.
 * @param {Array} details Lista de errores acumulados.
 * @param {string} message Mensaje para los campos que no son `isActive`.
 * @returns {void}
 */
function rejectUnknown(source, allowed, details, message) {
  for (const key of Object.keys(source)) {
    if (allowed.includes(key)) {
      continue;
    }

    details.push(
      key === 'isActive'
        ? fieldError('isActive', 'El estado solo se cambia mediante PATCH /api/suppliers/:id/status')
        : fieldError(key, message)
    );
  }
}

const CREATE_FIELDS = ['businessName', 'cuit', 'phone', 'email', 'address', 'notes', 'isActive'];
const UPDATE_FIELDS = ['businessName', 'cuit', 'phone', 'email', 'address', 'notes'];

/**
 * Arma el DTO del proveedor con los campos presentes y ya validados.
 * No inventa valores para los ausentes: solo agrega cada campo cuando el
 * cliente lo envió, salvo `cuit`, que puede quedar en `undefined` para limpiarlo.
 *
 * @param {Object} source Cuerpo crudo revisado por `rejectUnknown`.
 * @param {Array} details Lista de errores acumulados.
 * @returns {Object} Campos normalizados listos para el servicio.
 */
function buildResult(source, details) {
  const result = {};

  if (source.businessName !== undefined) {
    result.businessName = checkString(
      source.businessName, 'businessName', 1, MAX_BUSINESS_NAME_LENGTH, details
    );
  }
  if (source.cuit !== undefined) {
    const normalized = normalizeCuit(source.cuit);
    if (normalized === undefined) {
      // Ausencia, null y "" comparten el mismo estado: se conserva la clave
      // para que una edición pueda limpiar un CUIT previamente informado.
      result.cuit = undefined;
    } else if (typeof normalized !== 'string' || !isValidCuit(normalized)) {
      details.push(fieldError('cuit', 'El CUIT debe tener 11 dígitos y un dígito verificador válido'));
    } else {
      result.cuit = normalized;
    }
  }
  if (source.phone !== undefined) {
    result.phone = checkString(source.phone, 'phone', 1, MAX_PHONE_LENGTH, details);
  }
  if (source.email !== undefined) {
    result.email = checkEmail(source.email, details);
  }
  if (source.address !== undefined) {
    result.address = checkString(source.address, 'address', 1, MAX_ADDRESS_LENGTH, details);
  }
  if (source.notes !== undefined) {
    result.notes = checkString(source.notes, 'notes', 0, MAX_NOTES_LENGTH, details);
  }
  if (source.isActive !== undefined) {
    result.isActive = checkBoolean(source.isActive, 'isActive', details);
  }

  return result;
}

/**
 * Valida el alta de un proveedor: exige razón social y admite solo los campos
 * de creación, sin permitir el cambio de estado por esta vía.
 *
 * @param {Object} body Cuerpo del proveedor a crear.
 * @returns {Object} DTO normalizado de alta.
 * @throws {HttpError} Si faltan datos obligatorios o hay campos no permitidos.
 */
export function validateCreateSupplier(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  rejectUnknown(source, CREATE_FIELDS, details, 'Campo no permitido en el alta de proveedores');

  const result = buildResult(source, details);
  if (result.businessName === undefined && source.businessName === undefined) {
    details.push(fieldError('businessName', 'La razón social es obligatoria'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida la edición parcial de un proveedor: exige al menos un campo editable
 * y deja el estado `isActive` fuera de este cuerpo.
 *
 * @param {Object} body Cuerpo con los campos a modificar.
 * @returns {Object} Solo los campos que se deben actualizar.
 * @throws {HttpError} Si el cuerpo está vacío o incluye campos no admitidos.
 */
export function validateUpdateSupplier(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  rejectUnknown(source, UPDATE_FIELDS, details, 'Campo no permitido en la edición de proveedores');

  const result = buildResult(source, details);
  if (Object.keys(result).length === 0 && details.length === 0) {
    details.push(fieldError('body', 'Debe incluir al menos un campo editable'));
  }

  if (details.length > 0) {
    fail(details);
  }

  return result;
}

/**
 * Valida el cambio de estado del proveedor: solo `isActive`, obligatorio y
 * booleano, sin aceptar otros datos del catálogo.
 *
 * @param {Object} body Cuerpo del endpoint de estado.
 * @returns {{isActive: boolean}} Estado nuevo ya comprobado.
 * @throws {HttpError} Si falta `isActive`, no es booleano o hay campos extraños.
 */
export function validateSupplierStatus(body) {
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
