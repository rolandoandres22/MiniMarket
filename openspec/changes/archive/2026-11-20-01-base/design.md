# Diseño: Configuración de servidor HTTP y conexión MongoDB

## Alcance y límites
- Implementa solo el módulo 01: base HTTP, configuración, seguridad, salud, errores, logging, cierre y Swagger inicial.
- No implementa autenticación, cookies de sesión, CSRF, modelos de negocio ni rutas de módulos posteriores.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md` y `modules/01-base.md`.
- Node.js 22.12+ (LTS), JavaScript ESM, Express 5, Mongoose 8, MongoDB Atlas.

## Arquitectura
- `src/app.js` exporta `createApp(options)`: fábrica pura que arma la aplicación Express (middlewares, rutas, docs, 404 y error handler) sin escuchar ni conectar a MongoDB. Permite pruebas con Supertest sin base.
- `src/server.js` es el único punto de arranque: valida configuración, conecta MongoDB, escucha y registra manejadores de cierre.
- `src/config/env.js` expone `loadEnv(rawEnv)` puro y valida; no imprime valores.
- `src/config/logger.js` crea el logger Pino con redacción y nivel configurable.
- `src/config/database.js` encapsula `connectDatabase(uri, logger)` y `disconnectDatabase()`.
- `src/middlewares` contiene `requestId`, `requestLogger`, `notFound` y `errorHandler`.
- `src/routes/health.routes.js` + `src/controllers/health.controller.js` implementan `GET /api/health`.
- `src/docs/openapi.js` define el documento OpenAPI 3.0.3; `src/docs/swagger.js` monta UI y JSON.

## Estructura de archivos prevista
```
package.json
.env.example
.gitignore
README.md
src/
  app.js
  server.js
  config/
    env.js
    logger.js
    database.js
  controllers/
    health.controller.js
  docs/
    openapi.js
    swagger.js
  middlewares/
    requestId.js
    requestLogger.js
    notFound.js
    errorHandler.js
  routes/
    health.routes.js
  utils/
    shutdown.js
tests/
  unit/
    env.test.js
    shutdown.test.js
  integration/
    health.test.js
    notFound.test.js
    errorHandler.test.js
    security.test.js
    logging.test.js
    rateLimit.test.js
    swagger.test.js
    startup.test.js
  helpers/
    buildApp.js
```

## Decisiones técnicas

### Express 5
- Se adopta Express 5 (compatible con Node 22 y con el estilo de rutas/controladores del curso).
- No se usan comodines de cadena como `app.use('*')`; el 404 se monta con un middleware final sin ruta.
- Express 5 propaga automáticamente los rechazos de handlers `async` al error handler; igualmente se envuelve explícitamente cuando aporte claridad.
- `req.query` es de solo lectura: no se reasigna.

### Arranque en dos fases
1. `src/server.js` ejecuta `dotenv.config()` (solo aquí; `app.js` no carga `.env`).
2. `loadEnv(process.env)` valida y devuelve configuración tipada.
3. Se crea el logger con el nivel validado.
4. `connectDatabase()` con `serverSelectionTimeoutMS = 10000`.
5. `createApp()` con la configuración.
6. `server.listen(PORT)`.
7. Registro de `SIGINT`/`SIGTERM`.

Si falla cualquier paso previo al `listen`, se registra un error sanitizado y se sale con código 1.

### Variables de entorno
| Variable | Obligatoria | Valor por defecto | Validación |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development` \| `test` \| `production` |
| `PORT` | No | `3000` | entero 1–65535 |
| `MONGODB_URI` | Sí | — | comienza con `mongodb://` o `mongodb+srv://` |
| `JWT_SECRET` | Sí | — | mínimo 32 caracteres; nunca se registra |
| `CORS_ORIGINS` | No en desarrollo, sí en producción | vacío | lista separada por comas de orígenes absolutos `http(s)://host[:puerto]`, sin `/` final ni `*` |
| `RATE_LIMIT_WINDOW_MS` | No | `900000` (15 min) | entero positivo |
| `RATE_LIMIT_MAX` | No | `300` | entero positivo |
| `LOG_LEVEL` | No | `info` | `fatal`\|`error`\|`warn`\|`info`\|`debug`\|`trace`\|`silent` |
| `TRUST_PROXY` | No | `false` | `true`/`false` |

`JWT_SECRET` se exige desde el módulo 01 por el criterio de aceptación 1, aunque su uso efectivo sea en 02. No se agrega `JWT_EXPIRES_IN` todavía.

### Conexión MongoDB
- `mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })`.
- Los errores de conexión se registran con `name` y `message`; la URI y credenciales nunca se loguean.
- El puerto se abre solo tras conexión exitosa.

### Endpoint de salud
`GET /api/health` es liveness: siempre `200` si el proceso responde, sin auth ni consulta a la base. Respuesta:
```json
{ "status": "ok", "uptime": 12.34, "timestamp": "2026-11-20T12:00:00.000Z", "dbState": "connected" }
```
`dbState` se deriva de `mongoose.connection.readyState` (`disconnected`, `connected`, `connecting`, `disconnecting`) y es informativo. Un readiness con `503` queda fuera del alcance.

### Seguridad HTTP
- **Helmet** global con valores por defecto. La CSP se relaja únicamente en `/api/docs` montando un `helmet({ contentSecurityPolicy: false })` específico antes del middleware global, de modo que Swagger UI funcione sin debilitar el resto de la API.
- **CORS**: `origin` se resuelve contra `CORS_ORIGINS`; `credentials: true`; métodos `GET,POST,PATCH,PUT,DELETE,OPTIONS`; cabeceras `Content-Type,Authorization,X-Request-Id,Idempotency-Key`; `optionsSuccessStatus: 204`. Nunca `*`.
- **Rate limiting**: `express-rate-limit` sobre `/api` con ventana y máximo por entorno. Valores por defecto: 300 solicitudes / 15 min por IP. Respuesta `429` con sobre `RATE_LIMITED` y `Retry-After`. Se omite el preflight `OPTIONS`. Un limitador más estricto para login queda para 02.
- **Trust proxy**: `TRUST_PROXY=false` por defecto; en despliegue tras proxy debe configurarse para que el rate limit use la IP real.
- **CSRF**: no aplica en 01 porque no hay mutaciones autenticadas por cookie. ADR-001 sigue pendiente para el módulo 02. CORS no se considera defensa CSRF.

### Errores
Sobre único:
```json
{ "error": { "code": "NOT_FOUND", "message": "Recurso no encontrado", "details": [] } }
```
| Código | HTTP | Uso en 01 |
|---|---|---|
| `VALIDATION_ERROR` | 400 | JSON malformado o entrada inválida |
| `UNAUTHORIZED` | 401 | Reservado para 02 |
| `FORBIDDEN` | 403 | Reservado para 02 |
| `NOT_FOUND` | 404 | Ruta inexistente |
| `CONFLICT` | 409 | Reservado para módulos con estado |
| `RATE_LIMITED` | 429 | Límite excedido |
| `INTERNAL_ERROR` | 500 | Error inesperado |

Reglas:
- `details` siempre arreglo; vacío si no hay detalle.
- El `errorHandler` reconoce `err.status`/`err.statusCode` 4xx controlados y respeta su código; todo lo demás es `INTERNAL_ERROR`.
- Los errores de parseo de JSON de Express (`err.type === "entity.parse.failed"`) se traducen a `VALIDATION_ERROR` 400 con `details: [{ field: "body", message: "JSON inválido" }]`.
- Nunca se devuelve `stack`, `err.message` crudo de un error inesperado, rutas de archivo ni secretos.
- El `requestId` se genera con `crypto.randomUUID()`, se devuelve en `X-Request-Id` y se incluye en el log.

### Logging
- Pino en JSON a stdout; sin `pino-pretty` para no sumar dependencias.
- Middleware propio `requestLogger` (no `pino-http`) que registra método, ruta, estado, duración y `requestId`.
- Redacción: `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`, `password`, `passwordHash`, `token`, `jwt`, `secret`, `*.password`, `*.token`.
- El nivel se toma de `LOG_LEVEL`; en `test` se usa `silent` salvo que la prueba lo requiera.

### Cierre controlado
- `createShutdownHandler({ server, disconnect, logger, timeoutMs = 10000 })` inyectable para pruebas.
- `SIGINT`/`SIGTERM` → bandera `closing` para idempotencia → `server.close()` → `disconnect()` → `process.exit(0)`.
- Temporizador de 10 s: si no termina, log de cierre forzado y `process.exit(1)`.
- En Windows, Ctrl+C emite `SIGINT`; `SIGTERM` queda soportado para despliegue Linux y pruebas programáticas.

### Swagger
- OpenAPI 3.0.3 en `/api/docs.json`; Swagger UI en `/api/docs`.
- `components.schemas.ErrorResponse` y `HealthResponse`; `paths./api/health`.
- `servers: [{ url: "http://localhost:3000" }]`.
- Sin esquemas de seguridad todavía; se agregan en 02.

### Pruebas
- `node:test` + `node:assert/strict` + Supertest; script `npm test` = `node --test`.
- `tests/helpers/buildApp.js` usa `createApp({ includeTestRoutes: true })` para exponer una ruta que lanza un error y otra con límite bajo. `includeTestRoutes` es una opción explícita, no depende de `NODE_ENV`, para que nunca se active por accidente en producción.
- Unitarias: `loadEnv` (válido, faltantes, URI inválida, puerto inválido, secreto corto, CORS con `*`), `createShutdownHandler` con stubs.
- Integración sin base: health, 404, 400 por JSON inválido, 500 sanitizado, cabeceras Helmet, CORS permitido/denegado/preflight, 429, `/api/docs.json`.
- Arranque: prueba de proceso hijo con entorno incompleto que verifica código de salida ≠ 0 y ausencia de secretos en la salida. El hijo se ejecuta con `cwd` en un directorio temporal sin `.env` y un entorno mínimo, para que `dotenv` no reponga las variables ausentes.
- Limitación declarada: el arranque exitoso con Atlas y el cierre real de Mongoose se verifican manualmente; no se declaran aprobados sin ejecutarlos.

## Índices, atomicidad y datos
- No aplica en 01: no se crean modelos, índices ni operaciones de inventario. Se documentará por módulo.
- No se agregan transacciones ni idempotencia en este cambio.

## Dependencias previstas (se instalan en la implementación, no ahora)
- Producción: `express` 5, `mongoose` 8, `helmet`, `cors`, `express-rate-limit`, `pino`, `dotenv`, `swagger-ui-express`.
- Desarrollo: `supertest`.
- Verificar compatibilidad de versiones al instalar y registrar las elegidas en `package.json`.

## Riesgos y mitigaciones
- **Express 5 y comodines**: usar middleware final sin ruta; nunca `'*'`.
- **Swagger UI con Express 5**: verificar `swagger-ui-express` al instalar; si presenta incompatibilidad, servir el JSON con `res.json` y montar los estáticos de Swagger UI sin cambiar el contrato.
- **Helmet vs Swagger UI**: CSP relajada solo en `/api/docs`.
- **Rate limit detrás de proxy**: documentar `TRUST_PROXY`; sin él todas las IPs pueden verse iguales.
- **Rate limit en tests**: instanciar el limitador con máximo bajo mediante opciones de `createApp`.
- **Fuga de secretos en logs de error**: redacción + mensajes construidos, nunca `err` completo con configuración.
- **Cierre en Windows**: `SIGINT` funciona; `SIGTERM` se cubre con prueba programática y se documenta.
