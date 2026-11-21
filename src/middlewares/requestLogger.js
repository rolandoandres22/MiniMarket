/**
 * Registra cada solicitud al finalizar. Solo incluye campos explícitos:
 * nunca cabeceras, cookies, cuerpos ni credenciales.
 */
export function createRequestLogger(logger) {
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
