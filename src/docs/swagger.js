import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './openapi.js';

export const swaggerServe = swaggerUi.serve;
export const swaggerSetup = swaggerUi.setup(openApiSpec, {
  customSiteTitle: 'MiniMarket API — Documentación'
});

/**
 * Devuelve la especificación OpenAPI completa como JSON para que la interfaz
 * de Swagger o un cliente externo pueda descargarla.
 * @param {object} req Solicitud de Express (no se usa directamente).
 * @param {object} res Respuesta usada para enviar el documento.
 * @returns {void}
 */
export function sendOpenApiJson(req, res) {
  res.status(200).json(openApiSpec);
}
