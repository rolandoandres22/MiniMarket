import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './openapi.js';

export const swaggerServe = swaggerUi.serve;
export const swaggerSetup = swaggerUi.setup(openApiSpec, {
  customSiteTitle: 'MiniMarket API — Documentación'
});

export function sendOpenApiJson(req, res) {
  res.status(200).json(openApiSpec);
}
