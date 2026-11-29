import { fieldError, validationError } from '../utils/httpError.js';

/**
 * ADR-038: la lectura individual del seller no acepta ningún parámetro.
 * La identidad del vendedor llega de la sesión; cualquier dato de la query
 * podría intentar consultar otra identidad u otro período.
 *
 * @param {Object} query Parámetros recibidos en la query del dashboard.
 * @returns {Object} Objeto vacío: no hay filtros que normalizar.
 * @throws {HttpError} Si la query contiene cualquier parámetro.
 */
export function validateSellerDashboard(query) {
  const source = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const details = Object.keys(source)
    .sort()
    .map((key) => fieldError(key, 'Parámetro no admitido'));

  if (details.length > 0) {
    throw validationError(details);
  }

  return {};
}
