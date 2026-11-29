// IMPORTANTE: el apagado cierra HTTP, desconecta MongoDB y termina con un código
// según el resultado; un temporizador evita esperar indefinidamente.
// Es idempotente: señales repetidas no inician un segundo cierre.
/**
 * Construye un manejador de cierre idempotente con dependencias inyectables
 * para poder probarlo sin abrir puertos ni conectar a MongoDB.
 *
 * @param {Object} deps - Dependencias inyectadas en la fábrica.
 * @param {*} deps.server - Servidor HTTP que expone `close`.
 * @param {Function} deps.disconnect - Función que cierra la conexión con MongoDB.
 * @param {*} deps.logger - Logger opcional con `warn`, `info` y `error`.
 * @param {number} [deps.timeoutMs=10000] - Milisegundos antes del cierre forzado.
 * @param {Function} [deps.exit] - Función que termina el proceso con un código.
 * @returns {Function} Manejador de señal listo para registrar.
 */
export function createShutdownHandler({
  server,
  disconnect,
  logger,
  timeoutMs = 10000,
  exit = (code) => process.exit(code)
}) {
  let closing = false;

  /**
   * Cierra el servidor y la base una sola vez para la señal recibida.
   *
   * @param {string} [signal='unknown'] - Señal o motivo que disparó el cierre.
   * @returns {void}
   */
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
