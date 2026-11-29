import { getDatabaseState } from '../config/database.js';

/**
 * Informa del estado de la API ante una request de verificación de salud.
 * Compone en un JSON el estado general, el tiempo activo, la marca de tiempo y el estado de la base.
 * @param {Object} req request sin parámetros utilizados.
 * @param {Object} res response donde se escribe el informe.
 * @returns {void} respuesta 200 con el informe de salud.
 */
export function getHealth(req, res) {
  res.status(200).json({
    status: 'ok',
    uptime: Number(process.uptime().toFixed(3)),
    timestamp: new Date().toISOString(),
    dbState: getDatabaseState()
  });
}
