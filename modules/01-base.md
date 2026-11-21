# Módulo 01 — Base y seguridad HTTP

**Estado:** implementado con verificación parcial | **Objetivo:** Arquitectura Express ESM, arranque, base, middleware común, Swagger inicial.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [x] Crear package.json `type: module`, scripts dev/start/test, `.gitignore`, `.env.example`.
- [x] Separar `app.js` de `server.js`, conexión Atlas validada y cierre limpio.
- [x] Configurar Helmet, CORS credentials con orígenes expresos, limitación de tasa y logger seguro.
- [x] Middleware 404, handler global y formato de errores.
- [x] Endpoint health, documentación Swagger inicial y README.

## Pruebas de aceptación
- [x] Inicio correcto con env válido.
- [x] Fallo controlado sin secretos.
- [x] 404 y 500 sin exponer trazas sensibles.

## Evidencia de verificación (llenar por el agente)
- Fecha: 2026-11-20
- Archivos cambiados:
  - `package.json`, `package-lock.json`, `.env.example`, `.gitignore`, `README.md`
  - `src/app.js`, `src/server.js`
  - `src/config/env.js`, `src/config/logger.js`, `src/config/database.js`
  - `src/controllers/health.controller.js`, `src/routes/health.routes.js`
  - `src/middlewares/requestId.js`, `src/middlewares/requestLogger.js`, `src/middlewares/notFound.js`, `src/middlewares/errorHandler.js`
  - `src/docs/openapi.js`, `src/docs/swagger.js`
  - `src/utils/shutdown.js`
  - `tests/helpers/buildApp.js`, `tests/unit/env.test.js`, `tests/unit/shutdown.test.js`
  - `tests/integration/health.test.js`, `notFound.test.js`, `errorHandler.test.js`, `security.test.js`, `logging.test.js`, `rateLimit.test.js`, `swagger.test.js`, `startup.test.js`
- Comandos ejecutados y salida relevante:
  - `npm install` → 124 paquetes instalados, 0 vulnerabilidades.
  - `npm test` → 37 pruebas, 37 pasaron, 0 fallaron (`duration_ms` ≈ 1325).
  - `env -u MONGODB_URI -u JWT_SECRET node src/server.js` → `[config] Falta MONGODB_URI. Falta JWT_SECRET.` y `exit=1`.
  - `MONGODB_URI=mongodb://127.0.0.1:1/minimarket JWT_SECRET=... node src/server.js` → log JSON `startup_failed` con `MongooseServerSelectionError: connect ECONNREFUSED 127.0.0.1:1`, sin URI ni credenciales, `exit=1`.
  - Smoke test en proceso real (puerto 3999): `GET /api/health` → 200 con `status`, `uptime`, `timestamp`, `dbState`; `GET /api/docs.json` → 200 con `openapi 3.0.3`; `GET /api/inexistente` → 404 con sobre `NOT_FOUND`; `GET /api/docs/` → 200 HTML.
  - Verificación con MongoDB Atlas real (`.env` válido, puerto 3999): logs `mongodb_connected` con `dbState: connected` y `server_started`; `GET /api/health` → 200 con `dbState: connected`; `GET /api/docs.json` → 200 con `3.0.3`; `GET /api/docs/` → 200 HTML; `GET /api/inexistente` → 404; `SIGTERM` programático → `shutdown_started`, `shutdown_completed` y `child_exit=0`.
  - Prueba manual del usuario (puerto 3000): `npm run dev` inició, Atlas registró `mongodb_connected`, Swagger UI abrió en `/api/docs/`, `GET /api/health` respondió 200 con `status: "ok"` y `dbState: "connected"`; Ctrl+C registró `shutdown_started` con señal `SIGINT` y devolvió el control a la terminal.
  - Cierre explícito de Mongoose con Atlas real: `DB_STATE_BEFORE connected` → `DB_STATE_AFTER disconnected` → `SHUTDOWN_EXIT_CODE 0`.
  - Nota de verificación: una primera corrida que ejecutaba `fetch` dentro del mismo proceso terminó con una aserción de libuv (código 127) al cerrar por handles de undici del propio script. Repetida con `curl` externo, sin esos handles, el cierre terminó con código 0.
- Pruebas pasadas/fallidas/no ejecutadas:
  - Pasadas: validación de entorno, arranque fallido sin secretos, salud, 404, 400 por JSON inválido, 500 sanitizado, 4xx controlado, Helmet, CORS permitido/denegado/preflight, CSP de docs, rate limit 429, logging/redacción, Swagger y cierre ordenado/idempotente/forzado.
  - No ejecutadas: ninguna pendiente. La corrida manual con Ctrl+C no incluyó el log `shutdown_completed`; por eso el cierre de Mongoose se comprobó explícitamente con `readyState` en una corrida controlada contra Atlas.
- Desviaciones/ADR:
  - Decisiones registradas en `reference/07-registro-de-decisiones.md`: ADR-005 a ADR-015.
  - Sin desviaciones funcionales. `createShutdownHandler` se ubica en `src/utils/shutdown.js` (coherente con `reference/02-arquitectura.md`), reflejado en `openspec/changes/01-base/design.md`.
  - Versiones instaladas: Express 5.3.0, Mongoose 8.24.10, Pino 10.4.0, Helmet 8.3.0, express-rate-limit 8.7.5, Swagger UI Express 5.0.1, Supertest 7.3.2.
- Pendientes para siguiente módulo:
  - `02-auth`: cookies, sesiones revocables, CSRF (ADR-001) y limitador estricto de login.
  - El change `01-base` queda verificado y listo para archivar; no se archivó por indicación expresa del usuario.
