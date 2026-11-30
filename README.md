# MiniMarket API — OpenSpec + OpenCode

API REST de gestión y ventas para una sucursal de minimercado, desarrollada para la Diplomatura en Programación Backend de UNTREF.

## Aplicación web local y Vercel

### Arquitectura

La API permanece en la raíz del repositorio para no romper imports, scripts, pruebas. Se agregó `frontend/` junto a `src/`.

- `src/app.js`: fábrica pura de Express. No escucha puertos ni conecta a MongoDB.
- `src/server.js`: arranque local con `app.listen()` y cierre ordenado.
- `src/vercelHandler.js`: adaptador `Request`/`Response` → Express. Cachea la app y la conexión Mongoose por instancia de función; nunca llama a `listen()` ni desconecta por request. Toma la IP pública de `X-Forwarded-For` (escrita por Vercel) para el socket simulado y elimina esa cabecera antes de pasarla a Express, de modo que el limitador no advierta con `trust proxy = false`. El socket simulado también expone `_writableState.corked`, que Node exige al terminar respuestas por stream.
- `api/index.js`: Web Handler de Vercel (`export default { fetch(request) }`, `runtime: nodejs`).
- `vercel.json`: `framework: null`, `outputDirectory: frontend`, rewrite de `/api/(.*)` a `/api/index` e `includeFiles` para `node_modules/swagger-ui-dist/**`, necesario porque los assets de Swagger UI se leen por filesystem y Node File Trace no los detecta solo. No hay catch-all: un 404 real de la API sigue siendo 404 JSON.
- `frontend/`: HTML5, CSS3 y módulos ES de JavaScript, sin frameworks ni bundler. Enrutamiento por hash (`#/ruta`), por lo que el servidor solo entrega archivos estáticos reales.
- `scripts/serveFrontend.js`: servidor estático de desarrollo con proxy explícito `/api` → `http://127.0.0.1:${API_PORT}`.
- `scripts/devAll.js`: inicia backend y frontend con un solo comando.

### Comandos locales

```bash
npm install
cp .env.example .env        # completar con credenciales reales, sin versionarlas

npm start                   # solo API en http://localhost:3000/api
npm run dev                 # API con recarga automática
npm run dev:frontend        # solo frontend en http://localhost:5173 (requiere API en :3000)
npm run dev:web             # API + frontend juntos; Ctrl+C detiene ambos
npm test                    # suite completa
node --test tests/unit/vercelHandler.test.js
```

El frontend siempre pide a `/api` relativo al mismo origen: en local va por el proxy y en Vercel al mismo dominio. No hay que editar URLs por archivo. `API_PORT` y `FRONTEND_PORT` permiten cambiar los puertos del desarrollo sin tocar el código.

### Configuración en Vercel

Al importar el repositorio:

| Opción | Valor |
|---|---|
| Framework Preset | **Other** (`framework: null` en `vercel.json`) |
| Root Directory | raíz del repositorio |
| Install Command | `npm install --include=dev` (definido en `vercel.json`) |
| Build Command | dejar vacío / valor por defecto (no hay bundler) |
| Output Directory | `frontend` |
| Function | `api/index.js`, detectada automáticamente como Web Handler de Node (`runtime: nodejs`) |
| Node.js Version (Project Settings) | 22.x (coherente con `engines.node >= 22.12.0`) |

Variables de entorno del proyecto (Project Settings → Environment Variables):

- `NODE_ENV=production`
- `MONGODB_URI`: base y usuario **propios de despliegue**, distintos de la base histórica y de `minimarket_entrega_test`.
- `JWT_SECRET`: secreto propio de al menos 32 caracteres.
- `CORS_ORIGINS`: origen exacto de la app, p. ej. `https://<proyecto>.vercel.app` (obligatorio en producción).
- `CSRF_COOKIE_DOMAIN`: dejar vacío porque frontend y API comparten dominio.
- `TRUST_PROXY`: `false` por defecto; solo cambiar por una lista explícita de IP/CIDR verificada. Nunca `true`.
- Opcionales: `LOG_LEVEL`, `RATE_LIMIT_*`, `LOGIN_RATE_LIMIT_*`.

El frontend usa `fetch` con `credentials: 'include'`; la cookie HttpOnly `minimarket_session` viaja a `/api` y la cookie legible `XSRF-TOKEN` se copia a la cabecera `X-CSRF-Token` en mutaciones. El JWT nunca se guarda en `localStorage`/`sessionStorage`. Los importes se muestran en ARS pero se envían y reciben como centavos enteros. La confirmación de venta y las operaciones de inventario/recepciones envían `Idempotency-Key`.


### Funcionalidades del frontend

Login con recuperación de sesión (`GET /api/auth/me`) y cierre de sesión; dashboard con datos reales; punto de venta con búsqueda unificada por nombre o código de barras, carrito, preview/confirmación y diálogo de ticket (imprimir, descargar PDF o no imprimir); productos, categorías, proveedores, inventario, ventas, pedidos de reposición, reportes, usuarios, perfil y configuración comercial. Las opciones de administración se ocultan al rol `seller`, sin que eso sustituya la autorización del backend.


### Swagger UI en Vercel (`20-swagger-ui-vercel`, 2026-11-29)

`https://mini-market-livid.vercel.app/api/docs` 


## Requisitos

- Node.js 22.12 o superior (probado con Node 24).
- npm.
- MongoDB Atlas con un despliegue compatible con transacciones para los módulos que las requieran.
- Git.

## Instalación

```bash
npm install
cp .env.example .env
# completar .env con credenciales reales
```

`.env` está ignorado por Git. `.env.example` solo contiene valores de ejemplo.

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
| `TRUST_PROXY` | No | `false` | `false` o lista explícita de IP/CIDR del proxy inverso, p. ej. `127.0.0.1/32`. `true` y los saltos numéricos se rechazan: permiten suplantar `X-Forwarded-For` y evadir los rate limits por IP. |


## Scripts

```bash
npm run dev         # node --watch src/server.js
npm start           # node src/server.js
npm run dev:web     # API + frontend juntos (detener con Ctrl+C)
npm run dev:frontend # solo servidor estático/proxy del frontend
npm run seed:admin  # crea el primer admin de forma idempotente
npm test            # node --test --test-concurrency=1
```

`npm run db:prepare-entrega` prepara la base aislada `minimarket_entrega_test` sin insertar documentos. Requiere que el operador exporte explícitamente `ENTREGA_MONGODB_URI` y `ENTREGA_DB_CONFIRM=prepare`. Ver la [guía de preparación](docs/GUIA_PREPARACION_ENTREGA_DB.md).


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
- CORS con credenciales y orígenes explícitos (`CORS_ORIGINS`).
- Rate limiting configurable sobre `/api` (300 solicitudes cada 15 minutos por defecto) y un limitador estricto adicional de 5 intentos fallidos de login por IP cada 15 minutos, con `429 RATE_LIMITED` y `Retry-After`.
- Pino en JSON con redacción de cookies, autorización, contraseñas, tokens y secretos.
- Cierre ordenado ante `SIGINT`/`SIGTERM`, con timeout de 10 segundos.
- JWT HS256 en cookie HTTPOnly `minimarket_session` (`Path=/api`, `SameSite=Lax`, `Secure` en producción, 8 h). El `jti` se persiste en `Session` para permitir revocación efectiva.
- Doble envío firmado de CSRF: cookie `XSRF-TOKEN` legible (`Path=/`) y cabecera `X-CSRF-Token`. Ver la sección siguiente.

### Preparación para un futuro despliegue (contexto histórico)


1. **HTTPS y cookies:** `NODE_ENV=production` activa `Secure` en la cookie de sesión. Sin HTTPS, el navegador no la acepta. La cookie JWT es `HttpOnly`, `Path=/api` y `SameSite=Lax`.
2. **Proxy:** mantener `TRUST_PROXY=false` salvo que exista un proxy inverso de confianza. Solo se acepta una lista explícita de IP/CIDR (p. ej. `127.0.0.1/32` si el proxy está en el mismo host); `true` y los saltos numéricos se rechazan en la validación de entorno. 
3. **CORS:** en producción `CORS_ORIGINS` es obligatoria, con orígenes absolutos exactos (`https://...`), sin `*` ni barra final. `CSRF_COOKIE_DOMAIN=.example.com` solo si el frontend y la API están en subdominios del mismo dominio registrable; dominios registrables distintos requieren otra decisión de diseño.
4. **Variables y secretos:** `MONGODB_URI` y `JWT_SECRET` son obligatorios (mínimo 32 caracteres el secreto); `SEED_ADMIN_*` solo para el seed manual. Todo secreto vive en `.env` local, ignorado por Git; nunca se imprime en logs. `.env.example` contiene solo ejemplos.
5. **Base de datos:** MongoDB Atlas con replica set y nodo primario para las operaciones transaccionales. El seed se ejecuta una sola vez con `npm run seed:admin`, de forma idempotente por email.
6. **Límites operativos:** el contador del rate limit y del login es en memoria: varias instancias no comparten estado. 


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


### Seed del primer administrador

Configurar las cuatro variables `SEED_ADMIN_*` en el `.ENV*` y ejecutar:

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


## Módulo 04: productos y precios

Ocho operaciones HTTP, todas con sesión válida de `admin` o `seller`. `GET` no exige CSRF; `POST` y `PATCH` sí. No hay `DELETE`: las bajas son lógicas y un código de barras informado sigue siendo único mientras exista (ADR-037 permite quitarlo con `PATCH barcode: null`, sin reasignarlo automáticamente).

| Método | Ruta | CSRF | Descripción |
|---|---|---|---|
| POST | `/api/products` | Sí | Alta; calcula precio en `CALCULATED` y exige precio en `MANUAL` |
| GET | `/api/products` | No | Listado paginado; no admite `q` |
| GET | `/api/products/search` | No | Búsqueda parcial por `name`; exige `q` |
| GET | `/api/products/search/barcode` | No | Búsqueda parcial por **prefijo** de barcode normalizado; exige `barcode` |
| GET | `/api/products/barcode/:code` | No | Coincidencia exacta, activos e inactivos |
| GET | `/api/products/:id` | No | Detalle por ObjectId |
| PATCH | `/api/products/:id` | Sí | Edición comercial con `expectedVersion`; nunca escribe `stock` ni `isActive` |
| PATCH | `/api/products/:id/status` | Sí | Única ruta que cambia `isActive`; exige `expectedVersion` |

El `barcode` es **opcional**: ausencia o `null` significan "sin código", se devuelve como `null`; la identidad es el `ObjectId`. Si se informa se normaliza con `trim` → NFKC → mayúsculas, exige `^[A-Z0-9_-]{1,64}$`, conserva ceros iniciales y es único inclusive entre inactivos. En `PATCH`, omitir conserva, una cadena válida agrega/actualiza y `null` quita; la cadena vacía y los tipos inválidos responden `400 VALIDATION_ERROR`, y una colisión responde `409 CONFLICT`. Los productos sin código se encuentran por nombre en `/search` o en el listado y se venden desde el POS por `id`; sus snapshots y reportes conservan `barcode: null`.

## Módulo 08: pedidos de reposición, confirmación, recepciones, cierre y cancelación

| Método | Ruta | CSRF | Estado | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/purchase-orders/suggestions` | No | P3 | Sugerencias agrupadas; `faltante = max(0, minStock - stock)`, pendiente aparte |
| POST | `/api/purchase-orders` | Sí | P3 | Crea `draft` con número atómico `purchaseOrderNumber`; sin stock |
| GET | `/api/purchase-orders` | No | P3 | Lista con filtros y paginación |
| GET | `/api/purchase-orders/:id` | No | P3 | Detalle con `pending` derivado |
| PATCH | `/api/purchase-orders/:id` | Sí | P3/P4 | Edita `draft`; desde P4 también `pending` sin recepciones, con `version` vigente |
| PATCH | `/api/purchase-orders/:id/confirm` | Sí | P4 | `draft → pending` transaccional; valida catálogo, escribe guardas ADR-033 y no toca stock ni número |
| POST | `/api/purchase-orders/:id/receipts` | Sí | P5 | Recepciones parciales/sucesivas; acumula `received`, incrementa stock y persiste idempotencia en una transacción |
| PATCH | `/api/purchase-orders/:id/close` | Sí | P6 | Cierre administrativo `pending → received` con motivo obligatorio y `closureOutcome` derivado por producto (`none/short/complete`); sin stock ni movimientos |
| PATCH | `/api/purchase-orders/:id/cancel` | Sí | P6 | Cancelación `draft/pending → cancelled` solo sin recepciones; motivo opcional auditado como `cancellationReason`; sin stock ni compensaciones |

La confirmación relee pedido, proveedor y productos dentro de la transacción, escribe `Product.pendingOrderGuardRevision` en orden determinista con `$inc` condicional antes de persistir `pending`, incrementa `version` y responde `409` ante repetición, estado terminal o catálogo cambiado. No modifica `Counter`, `orderNumber`, stock, precios ni cantidades recibidas. La edición de `pending` cubre la unión de productos originales y nuevos con la misma guarda; con recepción previa responde `409`.


## Módulo 09: reporte de ventas, ranking de productos y stock bajo

Los endpoints de reportes disponibles son `GET /api/reports/sales`, `GET /api/reports/top-products` y `GET /api/reports/low-stock`. Son exclusivos de `admin` con la cookie JWT vigente, sesión no revocada y usuario activo; `seller` recibe `403`, sin sesión `401`. Al ser `GET`, no exigen `X-CSRF-Token` y aplica el limitador global compartido (`429`).


## Módulo 06: configuración comercial

| Método | Ruta | Permisos | CSRF | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/business-settings` | `admin` o `seller` | No | Documento único; `404 NOT_FOUND` si aún no se configuró |
| PATCH | `/api/business-settings` | `admin` | Sí | Crea o reemplaza el documento; exige `name`, `address`, `phone` y acepta `footer` opcional |

`name` (1..150), `address` (1..200), `phone` (1..30) y `footer` (0..500) se miden en puntos de código y se recortan. No hay valores por defecto ni campos técnicos en la respuesta. El proveedor interno `businessSettingsService.getSnapshot({ session })` lee con la sesión de la confirmación, copia el snapshot a `Sale.businessSnapshot` y falla con `409 CONFLICT` «configuración del comercio no disponible» si falta la configuración; las ventas históricas no se recalculan si cambia la configuración. El ticket PDF histórico de 07-I4 se documenta más abajo.

## Módulo 06: preview, confirmación y cancelación de ventas

| Método | Ruta | Permisos | CSRF | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/sales` | `admin` (todas) o `seller` (solo propias) | No | Listado paginado; proyección pública y solo lectura (D32/ADR-038) |
| GET | `/api/sales/mine` | solo `seller` | No | Resumen de hoy y últimas cinco ventas propias para el Dashboard (ADR-038) |
| POST | `/api/sales/preview` | `admin` o `seller` | Sí | Calcula importes y déficit sin escribir; emite un `revisionToken` con TTL de 10 minutos |
| POST | `/api/sales` | `admin` o `seller` | Sí | Confirma de forma transaccional; exige además la cabecera `Idempotency-Key` |
| GET | `/api/sales/:id` | `admin` o cualquier `seller` propietario | No | Detalle de la venta para reconciliación; sin CSRF por ser lectura |
| GET | `/api/sales/:id/ticket` | `admin` o el `seller` propietario | No | Ticket PDF térmico histórico no fiscal de 58 mm (07-I4); sin CSRF ni cuerpo |
| PATCH | `/api/sales/:id/cancel` | `admin` o el `seller` propietario | Sí | Cancela una sola vez con motivo obligatorio y reposición exacta; **no** usa `Idempotency-Key` |

`GET /api/sales` admite solo `page` (default `1`) y `limit` (default `20`, máximo `100`); cualquier otro parámetro se rechaza con `400 VALIDATION_ERROR`. Devuelve `{ items, page, limit, total, totalPages }` ordenado por `createdAt DESC, _id DESC`, con la misma proyección pública del detalle: nunca aparecen `confirmation`, revisiones técnicas, tokens ni claves de idempotencia. No escribe ventas, movimientos, contadores ni registros de idempotencia. Según ADR-038, un admin consulta el listado general y un seller solo sus propias ventas, con `total` acotado a su historial; esa visibilidad **no** amplía sus permisos sobre detalle, ticket ni cancelación, que para el seller siguen limitados a sus propias ventas (D9/D16).

## Estructura

```
src/
  app.js                 # fábrica createApp(): no escucha ni conecta
  server.js              # validación, conexión, arranque y cierre
  config/                # env, logger y database
  controllers/           # auth, users, categories, suppliers, products, inventory, settings y sales
  docs/                  # OpenAPI y Swagger UI (productos, inventario, settings, ventas, pedidos y reportes)
  middlewares/           # requestId, logging, auth, roles, CSRF, 404 y errores
  models/                # User, Session, AdminIntegrity, Category, Supplier, Product, StockMovement, IdempotencyRecord, BusinessSettings, Counter y Sale
  routes/                # health, auth, users, categories, suppliers, products, inventory, settings y sales
  services/              # auth, users, catálogos, productos, inventario, preview y confirmación de ventas, settings, puertos fail-closed e infraestructura
  utils/                 # httpError, normalize, transacciones y cierre
scripts/
  seedAdmin.js           # seed manual e idempotente
tests/
  unit/                  # env, modelos, validadores, servicios, catálogos y transacciones
  integration/           # flujos, revocación, concurrencia, seed y catálogos
  helpers/               # fábricas de app y base de prueba aislada
```
