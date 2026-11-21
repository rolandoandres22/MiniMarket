import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';

export function buildApp(overrides = {}) {
  return createApp({
    logger: createLogger({ level: 'silent' }),
    corsOrigins: ['http://localhost:5173'],
    rateLimitWindowMs: 60000,
    rateLimitMax: 1000,
    includeTestRoutes: true,
    ...overrides
  });
}
