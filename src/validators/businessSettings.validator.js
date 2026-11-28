import { fieldError, validationError } from '../utils/httpError.js';
import { countCodePoints } from '../utils/productNormalize.js';
import { BUSINESS_SETTINGS_LIMITS } from '../models/businessSettings.model.js';

const REQUIRED_FIELDS = ['name', 'address', 'phone'];
export const BUSINESS_SETTINGS_ALLOWED_FIELDS = [...REQUIRED_FIELDS, 'footer'];

function checkString(value, field, { min, max }, details) {
  if (typeof value !== 'string') {
    details.push(fieldError(field, 'Debe ser una cadena de texto'));
    return undefined;
  }

  const trimmed = value.trim();
  const length = countCodePoints(trimmed);
  if (length < min || length > max) {
    details.push(fieldError(field, `Debe tener entre ${min} y ${max} puntos de código`));
    return undefined;
  }

  return trimmed;
}

/**
 * `PATCH` es una actualización completa del documento único: exige los tres
 * campos obligatorios y acepta `footer` opcional. No hay defaults comerciales
 * ni se permite conservar un valor anterior no enviado (D13).
 */
export function validateBusinessSettingsPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError([fieldError('body', 'Debe ser un objeto JSON')]);
  }

  const details = [];
  for (const field of Object.keys(body)) {
    if (!BUSINESS_SETTINGS_ALLOWED_FIELDS.includes(field)) {
      details.push(fieldError(field, 'Campo desconocido'));
    }
  }

  const changes = {};
  for (const field of REQUIRED_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) {
      details.push(fieldError(field, 'Campo obligatorio'));
      continue;
    }

    const value = checkString(body[field], field, BUSINESS_SETTINGS_LIMITS[field], details);
    if (value !== undefined) {
      changes[field] = value;
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'footer') && body.footer !== undefined) {
    const footer = checkString(body.footer, 'footer', BUSINESS_SETTINGS_LIMITS.footer, details);
    if (footer !== undefined) {
      changes.footer = footer;
    }
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return changes;
}
