import mongoose from 'mongoose';

const STATE_NAMES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

export function getDatabaseState() {
  return STATE_NAMES[mongoose.connection.readyState] ?? 'unknown';
}

export async function connectDatabase(uri, logger) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  logger?.info(
    { event: 'mongodb_connected', dbState: getDatabaseState() },
    'MongoDB conectado'
  );
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
