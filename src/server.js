import dotenv from 'dotenv';

import { loadEnv, ConfigError } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { createShutdownHandler } from './utils/shutdown.js';

dotenv.config({ quiet: true });

async function start() {
  let config;

  try {
    config = loadEnv(process.env);
  } catch (error) {
    const messages = error instanceof ConfigError ? error.messages : ['Error de configuración.'];
    console.error(`[config] ${messages.join(' ')}`);
    process.exit(1);
  }

  const logger = createLogger({ level: config.logLevel });

  try {
    await connectDatabase(config.mongodbUri, logger);

    const app = createApp({
      corsOrigins: config.corsOrigins,
      rateLimitWindowMs: config.rateLimitWindowMs,
      rateLimitMax: config.rateLimitMax,
      loginRateLimitWindowMs: config.loginRateLimitWindowMs,
      loginRateLimitMax: config.loginRateLimitMax,
      jwtSecret: config.jwtSecret,
      nodeEnv: config.nodeEnv,
      csrfCookieDomain: config.csrfCookieDomain,
      trustProxy: config.trustProxy,
      logger
    });

    const server = app.listen(config.port, () => {
      logger.info(
        { event: 'server_started', port: config.port, nodeEnv: config.nodeEnv },
        'Servidor HTTP iniciado'
      );
    });

    const shutdown = createShutdownHandler({
      server,
      disconnect: disconnectDatabase,
      logger
    });

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    logger.error(
      {
        event: 'startup_failed',
        errorName: error?.name,
        errorMessage: error?.message
      },
      'No se pudo iniciar el servidor'
    );
    process.exit(1);
  }
}

start();
