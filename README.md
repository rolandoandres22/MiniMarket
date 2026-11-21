# MiniMarket API — OpenSpec + OpenCode

API REST de gestión y ventas para una sucursal de minimercado, desarrollada con Spec-Driven Development (OpenSpec) para la Diplomatura en Programación Backend de UNTREF.

**Estado:** módulo `01-base` implementado. Autenticación, catálogos, ventas y demás módulos permanecen pendientes.

## Empezá por `GUIA_WINDOWS.md`

- `AGENTS.md`: reglas generales del agente.
- `reference/`: requisitos definitivos de 7 rondas funcionales y 6 críticas, contratos, aceptación y plan.
- `openspec/config.yaml`: contexto y reglas para el flujo de OpenSpec.
- `openspec/changes/01-base` … `10-entrega`: 10 cambios independientes con `proposal.md`, `design.md`, `tasks.md` y `specs/<dominio>/spec.md`.
- `openspec/specs/`: se completa únicamente al archivar cambios ya implementados y verificados.
- `modules/`: listas detalladas por etapa y evidencias.
- `prompts/`: prompts anteriores opcionales, no necesarios para lanzar los cambios OpenSpec.
- `originales/`: conservación de artefactos anteriores, incluido el Word borrador.

**Importante:** los comandos de OpenSpec se generan con `openspec init` seleccionando **OpenCode**. No se versionan comandos inventados.

## Requisitos

- Node.js 22.12 o superior (probado con Node 24).
- npm.
- MongoDB Atlas con un despliegue compatible con transacciones para los módulos que las requieran.
- Git.

## Instalación

```bash
npm install
cp .env.example .env
# completar .env con credenciales reales, sin versionarlas
```

`.env` está ignorado por Git. `.env.example` solo contiene valores de ejemplo sin credenciales reales.

## Variables de entorno

| Variable | Obligatoria | Default | Descripción |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development`, `test` o `production` |
| `PORT` | No | `3000` | Puerto HTTP (1–65535) |
| `MONGODB_URI` | Sí | — | URI `mongodb://` o `mongodb+srv://` |
| `JWT_SECRET` | Sí | — | Secreto de al menos 32 caracteres |
| `CORS_ORIGINS` | En producción | vacío | Orígenes exactos separados por comas, sin `*` |
| `RATE_LIMIT_WINDOW_MS` | No | `900000` | Ventana de rate limit en milisegundos |
| `RATE_LIMIT_MAX` | No | `300` | Máximo de solicitudes por ventana e IP |
| `LOG_LEVEL` | No | `info` | Nivel de Pino |
| `TRUST_PROXY` | No | `false` | `true` solo detrás de un proxy confiable |

La configuración se valida antes de conectar a MongoDB o abrir el puerto. Si falta una variable obligatoria o es inválida, el proceso termina con código distinto de cero y sin mostrar secretos.

## Scripts

```bash
npm run dev    # node --watch src/server.js
npm start      # node src/server.js
npm test       # node --test
```

## Endpoints del módulo 01

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/api/health` | Público | Liveness: estado, uptime, timestamp y estado de MongoDB |
| GET | `/api/docs` | Público | Swagger UI |
| GET | `/api/docs.json` | Público | Especificación OpenAPI 3.0.3 |

Toda respuesta de error usa el sobre:

```json
{ "error": { "code": "NOT_FOUND", "message": "Recurso no encontrado", "details": [] } }
```

## Seguridad

- Helmet con valores por defecto; la CSP se relaja únicamente en `/api/docs` para que funcione Swagger UI.
- CORS con credenciales y orígenes explícitos (`CORS_ORIGINS`), sin comodines.
- Rate limiting configurable sobre `/api` (300 solicitudes cada 15 minutos por defecto).
- Pino en JSON con redacción de cookies, autorización, contraseñas, tokens y secretos.
- Cierre ordenado ante `SIGINT`/`SIGTERM`, con timeout de 10 segundos.
- CSRF se definirá en el módulo 02, cuando existan mutaciones autenticadas por cookie.

## Estructura

```
src/
  app.js                 # fábrica createApp(): no escucha ni conecta
  server.js              # validación, conexión, arranque y cierre
  config/                # env, logger y database
  controllers/           # controladores HTTP
  docs/                  # OpenAPI y Swagger UI
  middlewares/           # requestId, logging, 404 y errores
  routes/                # rutas de la API
  utils/                 # helpers reutilizables (cierre)
tests/
  unit/                  # configuración y cierre
  integration/           # endpoints, seguridad, errores y Swagger
  helpers/               # fábrica de app para pruebas
```

## Pruebas

Las pruebas usan `node:test` y Supertest. No requieren MongoDB porque la aplicación se construye con `createApp()` y la salud es un chequeo de liveness.

Casos cubiertos: validación de entorno, arranque fallido sin secretos, contrato de salud, 404, 400 por JSON inválido, 500 sanitizado, cabeceras Helmet, CORS permitido/denegado, preflight, rate limit 429, Swagger y cierre ordenado/idempotente/forzado.

Limitación actual: el arranque exitoso contra MongoDB Atlas y el cierre real de Mongoose deben verificarse manualmente con credenciales válidas; no se declaran aprobados hasta ejecutarlos.

## Documentación y flujo OpenSpec

- Revisar `openspec/changes/01-base/` antes de implementar.
- Trabajar un change a la vez y respetar el orden de `GUIA_WINDOWS.md`.
- No archivar un cambio con pruebas críticas fallidas.
- `openspec/specs/` comienza vacío y solo se completa al archivar cambios verificados.
