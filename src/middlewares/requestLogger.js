/**
 * Registra cada solicitud al finalizar. Solo incluye campos explícitos:
 * nunca cabeceras, cookies, cuerpos ni credenciales.
 * @param {object} logger Logger estructurado con método `info`.
 * @returns {Function} Middleware `requestLogger`.
 */
export function createRequestLogger(logger) {
  /**
   * Mide el tiempo de la solicitud y, al dispararse el evento `finish`, emite
   * un registro con identificador, método, ruta, estado y duración en
   * milisegundos. No intercepta la respuesta: continúa de inmediato.
   * @param {object} req Solicitud con `req.id` ya asignado.
   * @param {object} res Respuesta que emite el evento `finish`.
   * @param {Function} next Función para continuar la cadena.
   * @returns {void}
   */
  return function requestLogger(req, res, next) {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

      logger.info(
        {
          event: 'request_completed',
          requestId: req.id,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 1000) / 1000
        },
        'Solicitud completada'
      );
    });

    next();
  };
}
