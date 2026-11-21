/**
 * Construye un manejador de cierre idempotente con dependencias inyectables
 * para poder probarlo sin abrir puertos ni conectar a MongoDB.
 */
export function createShutdownHandler({
  server,
  disconnect,
  logger,
  timeoutMs = 10000,
  exit = (code) => process.exit(code)
}) {
  let closing = false;

  return function shutdown(signal = 'unknown') {
    if (closing) {
      logger?.warn?.(
        { event: 'shutdown_already_in_progress', signal },
        'El cierre ya está en curso'
      );
      return;
    }

    closing = true;
    logger?.info?.({ event: 'shutdown_started', signal }, 'Iniciando cierre ordenado');

    const timer = setTimeout(() => {
      logger?.error?.(
        { event: 'shutdown_forced', signal },
        'Cierre forzado por tiempo de espera agotado'
      );
      exit(1);
    }, timeoutMs);

    server.close((closeError) => {
      if (closeError) {
        clearTimeout(timer);
        logger?.error?.(
          {
            event: 'shutdown_failed',
            signal,
            errorName: closeError?.name,
            errorMessage: closeError?.message
          },
          'Error al cerrar el servidor HTTP'
        );
        exit(1);
        return;
      }

      Promise.resolve()
        .then(() => disconnect())
        .then(() => {
          clearTimeout(timer);
          logger?.info?.({ event: 'shutdown_completed', signal }, 'Cierre completado');
          exit(0);
        })
        .catch((disconnectError) => {
          clearTimeout(timer);
          logger?.error?.(
            {
              event: 'shutdown_failed',
              signal,
              errorName: disconnectError?.name,
              errorMessage: disconnectError?.message
            },
            'Error al cerrar la conexión con MongoDB'
          );
          exit(1);
        });
    });
  };
}
