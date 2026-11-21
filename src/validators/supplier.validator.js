import { validationError, fieldError } from '../utils/httpError.js';
import { isValidCuit, normalizeCuit } from '../utils/normalize.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BUSINESS_NAME_LENGTH = 150;
const MAX_PHONE_LENGTH = 30;
const MAX_EMAIL_LENGTH = 254;
const MAX_ADDRESS_LENGTH = 200;
const MAX_NOTES_LENGTH = 1000;

function fail(details) {
  throw validationError(details);
}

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

function checkEmail(value, details) {
  const email = checkString(value, 'email', 1, MAX_EMAIL_LENGTH, details);
  if (email !== undefined && !EMAIL_PATTERN.test(email)) {
    details.push(fieldError('email', 'El email no tiene un formato válido'));
    return undefined;
  }

  return email;
}

function checkBoolean(value, field, details) {
  if (typeof value !== 'boolean') {
    details.push(fieldError(field, 'Debe ser un booleano'));
    return undefined;
  }

  return value;
}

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
