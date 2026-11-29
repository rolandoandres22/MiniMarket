import { getVercelApp, handleWebRequest } from '../src/vercelHandler.js';

/** Vercel Functions: mismo Express, sin `app.listen()` ni conexión por request. */
export const config = {
  runtime: 'nodejs'
};

// IMPORTANTE: adaptador Vercel que reenvía la app de Express como handler serverless.
// IMPORTANTE: `fetch` no levanta un puerto ni conecta en cada request; `getVercelApp()`
// IMPORTANTE: conserva la app y la conexión cacheadas entre invocaciones.
/** Patrón de Web Handler soportado por Vercel para proyectos sin framework. */
export default {
  /**
   * Atiende una invocación serverless reutilizando la app de Express cacheada.
   * Obtiene la app inicializada y delega en el adaptador la conversión de la
   * Web Request en la respuesta que espera la plataforma.
   * @param {Request} request Web Request entregada por Vercel.
   * @returns {Promise<Response>} La respuesta generada por Express y adaptada.
   */
  async fetch(request) {
    const app = await getVercelApp();
    return handleWebRequest(app, request);
  }
};
