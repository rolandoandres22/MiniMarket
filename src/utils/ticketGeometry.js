import { fieldError, validationError } from './httpError.js';

/**
 * Geometría física del ticket para la Global TP-POS58-USB (I3, diseño §7).
 * Todas las conversiones son explícitas; no se usa A4 ni escalado automático.
 * Los valores son provisionales hasta la prueba de impresión real.
 */

/** 1 pulgada = 25.4 mm = 72 pt. */
export const MM_TO_PT = 72 / 25.4;

/**
 * Convierte milímetros a puntos y rechaza medidas no finitas o negativas.
 *
 * @param {number} millimeters - Medida en milímetros.
 * @param {string} [field='milímetros'] - Nombre del campo usado en el error.
 * @returns {number} La medida convertida a puntos.
 * @throws {HttpError} si la medida no es un número finito no negativo.
 */
export function mmToPt(millimeters, field = 'milímetros') {
  if (typeof millimeters !== 'number' || !Number.isFinite(millimeters) || millimeters < 0) {
    throw validationError([fieldError(field, 'Debe ser un número finito no negativo')]);
  }
  return millimeters * MM_TO_PT;
}

export const TICKET_GEOMETRY_DEFAULTS = Object.freeze({
  paperWidthMm: 58,
  marginMm: 3,
  contentWidthMm: 52,
  bodyFontSize: 7,
  bodyLineHeight: 9,
  footerFontSize: 6.5,
  footerLineHeight: 8,
  paddingTopMm: 2,
  paddingBottomMm: 2,
  maxPageHeightMm: 200,
  ruleThicknessPt: 0.4,
  ruleLineHeightPt: 5
});

const NUMERIC_FIELDS = Object.freeze([
  'paperWidthMm',
  'marginMm',
  'contentWidthMm',
  'bodyFontSize',
  'bodyLineHeight',
  'footerFontSize',
  'footerLineHeight',
  'paddingTopMm',
  'paddingBottomMm',
  'maxPageHeightMm',
  'ruleThicknessPt',
  'ruleLineHeightPt'
]);

/**
 * Construye y valida una geometría; los overrides permiten ajustes futuros.
 * Combina los valores recibidos con los defaults, comprueba que quepan en el
 * papel y agrega las medidas convertidas a puntos.
 *
 * @param {object} [overrides={}] - Medidas y tamaños que reemplazan a los defaults.
 * @returns {object} Geometría validada, congelada y con sus valores en puntos.
 * @throws {HttpError} si hay parámetros desconocidos, medidas inválidas o no caben.
 */
export function createTicketGeometry(overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw validationError([fieldError('geometry', 'Debe ser un objeto')]);
  }

  const values = { ...TICKET_GEOMETRY_DEFAULTS, ...overrides };
  const details = [];
  for (const field of NUMERIC_FIELDS) {
    if (typeof values[field] !== 'number' || !Number.isFinite(values[field]) || values[field] < 0) {
      details.push(fieldError(field, 'Debe ser un número finito no negativo'));
    }
  }

  const unknown = Object.keys(overrides).filter((key) => !NUMERIC_FIELDS.includes(key));
  for (const field of unknown) {
    details.push(fieldError(field, 'Parámetro de geometría desconocido'));
  }

  const paperWidthPt = values.paperWidthMm * MM_TO_PT;
  const contentWidthPt = values.contentWidthMm * MM_TO_PT;
  const marginPt = values.marginMm * MM_TO_PT;
  const epsilon = 1e-6;

  // IMPORTANTE: se tolera 1e-6 pt al comparar anchos convertidos desde mm.
  // IMPORTANTE: evita rechazar medidas válidas por el redondeo de la conversión.

  if (contentWidthPt > paperWidthPt + epsilon) {
    details.push(fieldError('contentWidthMm', 'El ancho útil no puede superar el ancho del papel'));
  }
  if (marginPt * 2 + contentWidthPt > paperWidthPt + epsilon) {
    details.push(fieldError('marginMm', 'Los márgenes y el ancho útil no caben en el papel'));
  }
  if (values.bodyLineHeight < values.bodyFontSize) {
    details.push(fieldError('bodyLineHeight', 'Debe ser mayor o igual que el cuerpo de letra'));
  }
  if (values.footerLineHeight < values.footerFontSize) {
    details.push(fieldError('footerLineHeight', 'Debe ser mayor o igual que la letra del pie'));
  }
  if (values.maxPageHeightMm === 0) {
    details.push(fieldError('maxPageHeightMm', 'Debe ser mayor que cero'));
  }

  if (details.length > 0) {
    throw validationError(details);
  }

  return Object.freeze({
    ...values,
    mmToPt: MM_TO_PT,
    paperWidthPt,
    contentWidthPt,
    marginPt,
    paddingTopPt: values.paddingTopMm * MM_TO_PT,
    paddingBottomPt: values.paddingBottomMm * MM_TO_PT,
    maxPageHeightPt: values.maxPageHeightMm * MM_TO_PT
  });
}

export const DEFAULT_TICKET_GEOMETRY = createTicketGeometry();
