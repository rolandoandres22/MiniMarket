import test from 'node:test';
import assert from 'node:assert/strict';

import { createShutdownHandler } from '../../src/utils/shutdown.js';

function createLoggerStub() {
  const calls = [];

  return {
    calls,
    info: (payload) => calls.push({ level: 'info', payload }),
    warn: (payload) => calls.push({ level: 'warn', payload }),
    error: (payload) => calls.push({ level: 'error', payload })
  };
}

test('cierra HTTP, luego MongoDB y sale con código 0', async () => {
  const events = [];
  const logger = createLoggerStub();

  const shutdown = createShutdownHandler({
    server: {
      close(callback) {
        events.push('server.close');
        callback();
      }
    },
    disconnect: async () => {
      events.push('disconnect');
    },
    logger,
    exit: (code) => events.push(`exit:${code}`)
  });

  shutdown('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(events, ['server.close', 'disconnect', 'exit:0']);
  assert.ok(logger.calls.some((call) => call.payload.event === 'shutdown_completed'));
});

test('es idempotente ante una segunda señal', async () => {
  const events = [];
  let closeCalls = 0;
  const logger = createLoggerStub();

  const shutdown = createShutdownHandler({
    server: {
      close(callback) {
        closeCalls += 1;
        callback();
      }
    },
    disconnect: async () => {
      events.push('disconnect');
    },
    logger,
    exit: (code) => events.push(`exit:${code}`)
  });

  shutdown('SIGINT');
  shutdown('SIGINT');
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closeCalls, 1);
  assert.deepEqual(events, ['disconnect', 'exit:0']);
  assert.ok(logger.calls.some((call) => call.payload.event === 'shutdown_already_in_progress'));
});

test('fuerza la salida con código 1 si el cierre excede el tiempo máximo', async () => {
  const logger = createLoggerStub();

  const exitCode = await new Promise((resolve) => {
    const shutdown = createShutdownHandler({
      server: {
        close() {
          // Nunca invoca el callback: simula un cierre colgado.
        }
      },
      disconnect: async () => {},
      logger,
      timeoutMs: 20,
      exit: resolve
    });

    shutdown('SIGTERM');
  });

  assert.equal(exitCode, 1);
  assert.ok(logger.calls.some((call) => call.payload.event === 'shutdown_forced'));
});
