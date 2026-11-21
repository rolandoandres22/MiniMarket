import { validationError, fieldError } from '../utils/httpError.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_BYTES = 72;
const MIN_PASSWORD_BYTES = 8;
const MAX_NAME_LENGTH = 50;
const ROLES = ['admin', 'seller'];

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function fail(details) {
  throw validationError(details);
}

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

function checkRole(value, field, details) {
  if (!ROLES.includes(value)) {
    details.push(fieldError(field, `El rol debe ser uno de: ${ROLES.join(', ')}`));
    return undefined;
  }

  return value;
}

function checkBoolean(value, field, details) {
  if (typeof value !== 'boolean') {
    details.push(fieldError(field, 'Debe ser un booleano'));
    return undefined;
  }

  return value;
}

function parsePositiveInteger(value, field, details, max) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    details.push(fieldError(field, `Debe ser un entero positivo${max ? ` hasta ${max}` : ''}`));
    return undefined;
  }

  return parsed;
}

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

export function validateStatusUpdate(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const isActive = checkBoolean(source.isActive, 'isActive', details);

  if (details.length > 0) {
    fail(details);
  }

  return { isActive };
}

export function validatePasswordReset(body) {
  const details = [];
  const source = body && typeof body === 'object' ? body : {};
  const newPassword = checkPassword(source.newPassword, 'newPassword', details);

  if (details.length > 0) {
    fail(details);
  }

  return { newPassword };
}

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
