# MiniMarket API — OpenSpec + OpenCode

API REST de gestión y ventas para una sucursal de minimercado, desarrollada con Spec-Driven Development (OpenSpec) para la Diplomatura en Programación Backend de UNTREF.

**Estado:** módulos `01-base`, `02-auth` y `03-catalogos` implementados, verificados y archivados. `03-catalogos` se archivó el 2026-11-21 en `openspec/changes/archive/2026-11-21-03-catalogos/` y su spec principal quedó en `openspec/specs/categorias-proveedores/`. Ventas y módulos posteriores siguen pendientes.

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
| `LOGIN_RATE_LIMIT_WINDOW_MS` | No | `900000` | Ventana del limitador estricto de login (ms) |
| `LOGIN_RATE_LIMIT_MAX` | No | `5` | Intentos fallidos de login por IP y ventana |
| `SEED_ADMIN_EMAIL` | Para el seed | vacío | Email del primer administrador |
| `SEED_ADMIN_PASSWORD` | Para el seed | vacío | 8–72 bytes, con letras y dígitos |
| `SEED_ADMIN_FIRST_NAME` | Para el seed | vacío | Nombre del primer administrador (1–50) |
| `SEED_ADMIN_LAST_NAME` | Para el seed | vacío | Apellido del primer administrador (1–50) |
| `CSRF_COOKIE_DOMAIN` | No | vacío | `Domain` de `XSRF-TOKEN`; ej. `.example.com` para subdominios |
| `LOG_LEVEL` | No | `info` | Nivel de Pino |
| `TRUST_PROXY` | No | `false` | `true` solo detrás de un proxy confiable |

La configuración se valida antes de conectar a MongoDB o abrir el puerto. Si falta una variable obligatoria o es inválida, el proceso termina con código distinto de cero y sin mostrar secretos.

## Scripts

```bash
npm run dev         # node --watch src/server.js
npm start           # node src/server.js
npm run seed:admin  # crea el primer admin de forma idempotente
npm test            # node --test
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
- Rate limiting configurable sobre `/api` (300 solicitudes cada 15 minutos por defecto) y un limitador estricto adicional de 5 intentos fallidos de login por IP cada 15 minutos, con `429 RATE_LIMITED` y `Retry-After`.
- Pino en JSON con redacción de cookies, autorización, contraseñas, tokens y secretos.
- Cierre ordenado ante `SIGINT`/`SIGTERM`, con timeout de 10 segundos.
- JWT HS256 en cookie HTTPOnly `minimarket_session` (`Path=/api`, `SameSite=Lax`, `Secure` en producción, 8 h). El `jti` se persiste en `Session` para permitir revocación efectiva.
- Doble envío firmado de CSRF: cookie `XSRF-TOKEN` legible (`Path=/`) y cabecera `X-CSRF-Token`. Ver la sección siguiente.

## Módulo 02: autenticación y usuarios

### Endpoints

| Método | Ruta | Acceso | CSRF | Descripción |
|---|---|---|---|---|
| POST | `/api/auth/login` | Público | No | Devuelve 200, usuario público y dos cookies |
| POST | `/api/auth/logout` | Autenticado | Sí | Revoca el `jti` actual y expira las cookies |
| GET | `/api/auth/me` | Autenticado | No | Perfil propio |
| PATCH | `/api/auth/me` | Autenticado | Sí | Solo `firstName` y `lastName` |
| PATCH | `/api/auth/change-password` | Autenticado | Sí | Verifica la actual, revoca todas las sesiones y expira cookies |
| POST | `/api/users` | `admin` | Sí | Crear empleado; sin registro público |
| GET | `/api/users` | `admin` | No | Lista paginada (`page`, `limit`) |
| GET | `/api/users/:id` | `admin` | No | Detalle |
| PATCH | `/api/users/:id` | `admin` | Sí | Edición; cambiar `role` revoca sesiones |
| PATCH | `/api/users/:id/password` | `admin` | Sí | Restablece contraseña y revoca sesiones |
| PATCH | `/api/users/:id/status` | `admin` | Sí | Activa/desactiva; desactivar revoca sesiones |

Desactivar o degradar al último administrador activo responde `409 CONFLICT`. La invariante se protege con el documento único `AdminIntegrity` y un conflicto de escritura dentro de una transacción Mongoose; no hay locks temporales. Ante `TransientTransactionError` se reintenta la transacción completa y se recalcula el conteo.

### Contrato CSRF para el futuro frontend

1. Después de `POST /api/auth/login`, leer `XSRF-TOKEN` con `document.cookie` (gracias a `Path=/`).
2. Enviar ese mismo valor sin modificaciones en `X-CSRF-Token` en cada mutación autenticada.
3. Usar `credentials: 'include'` y un origen listado en `CORS_ORIGINS`.
4. La cookie JWT es HTTPOnly y no es legible desde JavaScript; solo el navegador la adjunta a `/api`.
5. El token tiene formato `<nonce>.<exp>.<firma>`; la firma usa una clave derivada del `jti` de la sesión, que nunca viaja. Un token de otra sesión falla aunque sea del mismo usuario.
6. Mismo host con puertos distintos funciona sin configuración extra. Para subdominios (`app.example.com` → `api.example.com`) configurar `CSRF_COOKIE_DOMAIN=.example.com` y HTTPS. Dominios registrables distintos **no** son compatibles con `SameSite=Lax`: requieren otro ADR.

### Seed del primer administrador

No hay registro público. Configurar las cuatro variables `SEED_ADMIN_*` y ejecutar:

```bash
npm run seed:admin
```

El script es manual e idempotente por email: si el usuario ya existe, no sobrescribe su contraseña ni sus datos. Las credenciales nunca se versionan ni se registran en logs.

## Módulo 03: categorías y proveedores

Diez operaciones, todas con sesión válida de `admin` o `seller`. `GET` no exige CSRF; `POST` y `PATCH` sí.

| Método | Ruta | CSRF | Descripción |
|---|---|---|---|
| GET | `/api/categories` | No | Lista paginada (`page`, `limit`, `isActive`, `q`) |
| POST | `/api/categories` | Sí | Alta; `isActive` opcional (default `true`) |
| GET | `/api/categories/:id` | No | Detalle |
| PATCH | `/api/categories/:id` | Sí | Solo `name` y `description`; `isActive` → `400` |
| PATCH | `/api/categories/:id/status` | Sí | Única ruta que cambia `isActive` |
| GET | `/api/suppliers` | No | Lista paginada (`page`, `limit`, `isActive`, `q`) |
| POST | `/api/suppliers` | Sí | Alta; CUIT opcional con o sin guiones |
| GET | `/api/suppliers/:id` | No | Detalle |
| PATCH | `/api/suppliers/:id` | Sí | Edición general; `isActive` → `400` |
| PATCH | `/api/suppliers/:id/status` | Sí | Única ruta que cambia `isActive` |

- No hay `DELETE` ni borrado físico. La baja es lógica y conserva los ObjectIds y las referencias históricas.
- `Category.name` se conserva tal cual para visualización; `nameNormalized` (`trim`, NFKC, minúsculas, colapso de espacios, sin quitar acentos) es interno y único globalmente, incluso entre inactivos.
- El CUIT se normaliza a 11 dígitos con dígito verificador válido y es único solo cuando está informado. Ausente, `null` y `""` equivalen a "sin CUIT"; no hay unicidad de razón social, email ni teléfono.
- Listados: `{ items, page, limit, total, totalPages }`, `page=1`, `limit=20` (máx. `100`), orden `createdAt` desc con desempate por `_id`.
- Un error de índice duplicado se traduce en `409 CONFLICT` con detalle `{ field, message }`.

**Guarda fail-closed de categorías:** desactivar consulta el puerto inyectable `hasActiveProducts(categoryId)`. Con productos activos responde `409`; sin adaptador real (default) responde `409 CONFLICT` con el detalle `{ field: "isActive", message: "Verificación de productos activos no disponible" }` y no escribe cambios. La integración real y la concurrencia con productos se implementan en `04-productos`; hasta entonces la desactivación de categorías está restringida a efectos de verificación.

## Estructura

```
src/
  app.js                 # fábrica createApp(): no escucha ni conecta
  server.js              # validación, conexión, arranque y cierre
  config/                # env, logger y database
  controllers/           # auth, users, categories y suppliers
  docs/                  # OpenAPI y Swagger UI
  middlewares/           # requestId, logging, auth, roles, CSRF, 404 y errores
  models/                # User, Session, AdminIntegrity, Category y Supplier
  routes/                # health, auth, users, categories y suppliers
  services/              # auth, users, catálogos, puerto fail-closed e infraestructura
  utils/                 # httpError, normalize, transacciones y cierre
scripts/
  seedAdmin.js           # seed manual e idempotente
tests/
  unit/                  # env, modelos, validadores, servicios, catálogos y transacciones
  integration/           # flujos, revocación, concurrencia, seed y catálogos
  helpers/               # fábricas de app y base de prueba aislada
```

## Pruebas

Las pruebas usan `node:test` y Supertest. Las de `01-base` no necesitan MongoDB; las de `02-auth` y `03-catalogos` usan bases aisladas derivadas de `MONGODB_URI` (por ejemplo `minimarket_test_02_auth_flows`, `minimarket_test_03_categories` y `minimarket_test_03_suppliers`) y nunca tocan la base de desarrollo. Si no hay `MONGODB_URI`, esas suites se omiten y así se informa.

Casos cubiertos además de `01-base`: cookies y claims JWT, credenciales inválidas, rutas protegidas, roles, CRUD administrativo, paginación, perfil, logout, revocación individual y total, cambio de contraseña, último administrador, CSRF vinculado a la sesión, límite de login, ausencia de secretos, seed idempotente, concurrencia real con write conflict y reintento transaccional. En catálogos: normalización y límites, índices únicos global/parcial, CUIT y duplicados, diez flujos HTTP con CSRF real, guarda fail-closed con dobles `true`/`false`/sin adaptador, exclusividad de `/status`, listados y contrato OpenAPI.

Resultado verificado en este entorno: `npm test` → 130/130 aprobadas, 0 fallidas, 0 omitidas, 6 suites. No se declaran aprobadas pruebas no ejecutadas.

Limitaciones reales: el comportamiento visual de `document.cookie` y de Swagger UI en un navegador no se ejecuta en CI; se verifican atributos de cookie, preflight CORS y la especificación OpenAPI. La comprobación manual de Swagger UI de `03-catalogos` (16 casos) quedó registrada en `modules/03-catalogos.md`. El contador del limitador de login está en memoria: varias instancias no comparten el estado. La desactivación de categorías sigue restringida hasta conectar el adaptador real de productos en `04-productos`.

## Documentación y flujo OpenSpec

- Revisar los cambios archivados en `openspec/changes/archive/` antes de implementar.
- Trabajar un change a la vez y respetar el orden de `GUIA_WINDOWS.md`.
- No archivar un cambio con pruebas críticas fallidas.
- `openspec/specs/` comienza vacío y solo se completa al archivar cambios verificados.
