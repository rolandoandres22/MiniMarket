# Tareas: Configuración de servidor HTTP y conexión MongoDB

## 1. Implementación (código)
- [x] 1.1 Crear `package.json` con `type: module`, `engines.node >= 22.12`, scripts `dev` (`node --watch src/server.js`), `start` (`node src/server.js`) y `test` (`node --test`).
- [x] 1.2 Crear `.gitignore` que excluya `node_modules/`, `.env`, `*.log`, `coverage/` y artefactos locales.
- [x] 1.3 Crear `.env.example` con `NODE_ENV`, `PORT`, `MONGODB_URI`, `JWT_SECRET`, `CORS_ORIGINS`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `LOG_LEVEL`, `TRUST_PROXY`, sin valores reales.
- [x] 1.4 Implementar `src/config/env.js` con `loadEnv(rawEnv)` puro: obligatorias `MONGODB_URI` y `JWT_SECRET`, defaults y validaciones del diseño; errores sin valores secretos.
- [x] 1.5 Implementar `src/config/logger.js` con Pino JSON, nivel configurable y redacción de cookies, autorización, contraseñas, tokens y secretos.
- [x] 1.6 Implementar `src/config/database.js` con conexión Mongoose (`serverSelectionTimeoutMS = 10000`) y desconexión.
- [x] 1.7 Implementar `src/middlewares/requestId.js` y `src/middlewares/requestLogger.js` (método, ruta, estado, duración, `requestId`).
- [x] 1.8 Implementar `src/middlewares/notFound.js` y `src/middlewares/errorHandler.js` con el sobre de error, respeto de 4xx controlados y saneamiento de 500.
- [x] 1.9 Implementar `src/app.js` con `createApp(options)`: Helmet global, CSP relajada solo en `/api/docs`, CORS con `CORS_ORIGINS`, rate limit sobre `/api`, JSON, rutas, docs, 404 y error handler; sin `listen` ni conexión.
- [x] 1.10 Implementar `src/controllers/health.controller.js` y `src/routes/health.routes.js` para `GET /api/health` según el contrato del diseño.
- [x] 1.11 Implementar `src/server.js`: validar entorno, crear logger, conectar MongoDB, escuchar y registrar cierre `SIGINT`/`SIGTERM` idempotente con timeout de 10 s.
- [x] 1.12 Implementar `src/docs/openapi.js` (OpenAPI 3.0.3, `/api/health`, `ErrorResponse`, `HealthResponse`) y `src/docs/swagger.js` (UI en `/api/docs`, JSON en `/api/docs.json`).
- [x] 1.13 Agregar al `package.json` las dependencias del diseño, sin instalar todavía si el entorno no lo permite; registrar versiones efectivas al instalar.

## 2. Pruebas automatizadas (`node:test` + Supertest)
- [x] 2.1 Crear `tests/helpers/buildApp.js` con `createApp({ includeTestRoutes: true })` para rutas de error y límite bajo.
- [x] 2.2 `tests/unit/env.test.js`: entorno válido, falta `MONGODB_URI`, falta `JWT_SECRET`, URI con formato inválido, puerto inválido, secreto corto, `CORS_ORIGINS` con `*`, producción sin `CORS_ORIGINS`, defaults aplicados.
- [x] 2.3 `tests/unit/shutdown.test.js`: cierre ordenado, idempotencia ante segunda señal y cierre forzado por timeout, con stubs.
- [x] 2.4 `tests/integration/health.test.js`: `200`, forma del cuerpo, `timestamp` ISO y `dbState` informativo sin base.
- [x] 2.5 `tests/integration/notFound.test.js`: ruta desconocida y `/api/inexistente` devuelven `404` con `NOT_FOUND` y sobre consistente.
- [x] 2.6 `tests/integration/errorHandler.test.js`: excepción no controlada devuelve `500` sin `stack`; JSON malformado devuelve `400` con `details`; 4xx controlado conserva su código.
- [x] 2.7 `tests/integration/security.test.js`: cabeceras de Helmet, origen permitido con credenciales, origen denegado sin `Access-Control-Allow-Origin`, preflight, CSP relajada solo en docs.
- [x] 2.8 `tests/integration/rateLimit.test.js`: superar el máximo devuelve `429` con `RATE_LIMITED` y `Retry-After`.
- [x] 2.9 `tests/integration/swagger.test.js`: `/api/docs.json` responde `200` con `openapi: 3.0.3` y la ruta de salud; `/api/docs` sirve la interfaz.
- [x] 2.10 `tests/integration/logging.test.js`: el log incluye `requestId` y no registra credenciales; Pino redacta campos sensibles.
- [x] 2.11 `tests/integration/startup.test.js`: proceso hijo sin `MONGODB_URI`/`JWT_SECRET` termina con código ≠ 0 y sin filtrar secretos.
- [x] 2.12 Ejecutar `npm test` y registrar salida real; no marcar pruebas no ejecutadas.

## 3. Documentación (Swagger, README y entorno)
- [x] 3.1 Documentar en Swagger `GET /api/health`, el sobre `ErrorResponse`, respuestas `400/404/429/500` y la nota de que la autenticación llega en 02.
- [x] 3.2 Ampliar `README.md` conservando el contenido actual de planificación: requisitos, instalación, `.env`, scripts, arranque, endpoints, Swagger, pruebas y limitaciones.
- [x] 3.3 Revisar `.env.example` contra `src/config/env.js` para que cada variable documentada coincida con la validación real.
- [x] 3.4 Verificar que no se agregaron secretos, tokens ni credenciales a archivos versionados.

## 4. Verificación y evidencia
- [x] 4.1 Confirmar que la implementación satisface todos los escenarios de `specs/base-servidor/spec.md` (verificado con Atlas y Ctrl+C real: conexión, salud, Swagger, errores y cierre con Mongoose en `disconnected`).
- [x] 4.2 Arranque manual con `.env` válido contra MongoDB Atlas; registrar resultado (verificado en puerto 3999: `mongodb_connected`, `server_started` y health con `dbState: connected`).
- [x] 4.3 Verificación manual de fallo controlado con variable obligatoria ausente, sin secretos en consola.
- [x] 4.4 Verificación manual de `GET /api/health`, `GET /api/docs` y una ruta inexistente en un proceso escuchando.
- [x] 4.5 Completar la sección "Evidencia de verificación" de `modules/01-base.md` con fecha, archivos, comandos, resultados y limitaciones.
- [x] 4.6 Registrar cualquier desviación justificada en `reference/07-registro-de-decisiones.md` (sin desviaciones funcionales; ubicación de `shutdown.js` reflejada en el diseño).
- [x] 4.7 Revisar el diff completo y las dependencias antes de archivar; no archivar con pruebas críticas fallidas.

## 5. Fuera de alcance de este cambio
- No implementar login, cookies, sesiones, CSRF ni rutas de usuarios (módulo 02).
- No crear modelos de negocio, índices ni transacciones.
- No agregar frontend, ARCA ni pasarelas de pago.
- No modificar otros cambios de OpenSpec ni las reglas de `reference/`.
