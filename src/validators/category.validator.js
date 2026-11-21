import { validationError, fieldError } from '../utils/httpError.js';
import { normalizeCategoryName } from '../utils/normalize.js';

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;

function fail(details) {
  throw validationError(details);
}

function checkName(value, details) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > MAX_NAME_LENGTH) {
    details.push(fieldError('name', `El nombre es obligatorio y no puede superar ${MAX_NAME_LENGTH} caracteres`));
    return undefined;
  }

  return value;
}

function checkDescription(value, details) {
  if (typeof value !== 'string' || value.length > MAX_DESCRIPTION_LENGTH) {
    details.push(fieldError('description', `La descripción no puede superar ${MAX_DESCRIPTION_LENGTH} caracteres`));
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
