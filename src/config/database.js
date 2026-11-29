import mongoose from 'mongoose';

const STATE_NAMES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

/**
 * Traduce el estado numérico de la conexión de Mongoose a un nombre legible.
 * Consulta `mongoose.connection.readyState` y devuelve `unknown` si el valor
 * no coincide con ninguno de los estados conocidos.
 * @returns {string} `disconnected`, `connected`, `connecting`, `disconnecting` u `unknown`.
 */
export function getDatabaseState() {
  return STATE_NAMES[mongoose.connection.readyState] ?? 'unknown';
}

/**
 * Abre la conexión a MongoDB con un plazo máximo de selección de servidor y,
 * si se entregó un logger, registra el evento con el estado ya resuelto.
 * No crea ni valida la configuración por sí misma.
 * @param {string} uri Cadena de conexión `mongodb://` o `mongodb+srv://`.
 * @param {object} [logger] Logger opcional con método `info`.
 * @returns {Promise<void>} Se resuelve cuando Mongoose completó la conexión.
 */
export async function connectDatabase(uri, logger) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  logger?.info(
    { event: 'mongodb_connected', dbState: getDatabaseState() },
    'MongoDB conectado'
  );
}

/**
 * Cierra la conexión a MongoDB solo cuando todavía existe una conexión activa.
 * Si Mongoose ya está desconectado, evita una llamada innecesaria.
 * @returns {Promise<void>} Se resuelve cuando la desconexión finaliza o no era necesaria.
 */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
