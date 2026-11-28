# MiniMarket API — OpenSpec + OpenCode

API REST de gestión y ventas para una sucursal de minimercado, desarrollada con Spec-Driven Development (OpenSpec) para la Diplomatura en Programación Backend de UNTREF.

**Estado:** módulos `01-base`, `02-auth` y `03-catalogos` implementados, verificados y archivados. `03-catalogos` se archivó el 2026-11-21 en `openspec/changes/archive/2026-11-21-03-catalogos/` y su spec principal quedó en `openspec/specs/categorias-proveedores/`. `04-productos` tiene los Incrementos 1 a 5 implementados y auditados (modelo, precios, servicios transaccionales, controladores, rutas HTTP, Swagger/OpenAPI y carreras reales en Atlas), pero sigue **sin archivar**: faltan las integraciones con 05/08 y algunos escenarios de snapshots históricos. `05-inventario` tiene cierre técnico local aprobado y sigue abierto. `06-ventas` tiene los Incrementos 1 a 6 implementados y verificados (modelos, revisiones, configuración comercial, preview, confirmación transaccional e idempotente, consulta de detalle, cancelación única con concurrencia real, contrato OpenAPI, trazabilidad 14/45 y regresión final); tiene **cierre técnico local declarado el 2026-11-22** y sigue **sin archivar**. `07-tickets` tiene I2 corregido, I3 verificado e I4 implementado y verificado (frontera HTTP, ticket PDF histórico de 58 mm, errores seguros, OpenAPI binario y pruebas); I5 sigue pendiente. `08-pedidos` tiene P1–P7 implementados y verificados (54/54): sugerencias, borradores, confirmación con guarda ADR-033, recepciones idempotentes, cierre y cancelación, y OpenAPI definitivo; tiene **cierre técnico local declarado el 2026-11-23** y sigue **sin archivar**. `09-reportes` tiene los Incrementos I1, I2 e I3 implementados, verificados con MongoDB real y aprobados funcionalmente (`GET /api/reports/sales`, `GET /api/reports/top-products` y `GET /api/reports/low-stock`, integraciones opt-in 8/8 cada una); I4 completó la auditoría integral con **cierre técnico local, 14/14, sin archivar OpenSpec**. `10-entrega` sigue sin iniciarse.

> **Estado vigente (auditoría D30, 2026-11-27).** El párrafo anterior se conserva como registro histórico fechado y queda subordinado a este bloque: hay **8 changes archivados** (`01-base`, `02-auth`, `03-catalogos`, `04-productos`, `05-inventario`, `06-ventas`, `08-pedidos` y `09-reportes`) y **8 especificaciones base** en `openspec/specs/`. Los changes activos son `07-tickets` (**31/32**; falta solo el checklist físico de impresora con Global TP-POS58-USB) y `10-entrega` (abierto; D30 completó su primer incremento de auditoría documental, **1/15** tareas canónicas). OpenSpec 2.1.1. El inventario real es de **52 operaciones en 40 paths** OpenAPI, 11 routers, 12 controladores, 24 servicios, 12 modelos, 11 validadores y 8 middlewares. D30 **no repitió la regresión general**: la última registrada es D9, 1066/1066, `EXIT 0`. La auditoría técnica, de seguridad y el detalle de tareas están en `docs/ANEXO_AUDITORIA_ENTREGA_D30.md` y `modules/10-entrega.md`.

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
| `TRUST_PROXY` | No | `false` | `false` o lista explícita de IP/CIDR del proxy inverso, p. ej. `127.0.0.1/32`. `true` y los saltos numéricos se rechazan: permiten suplantar `X-Forwarded-For` y evadir los rate limits por IP. |

La configuración se valida antes de conectar a MongoDB o abrir el puerto. Si falta una variable obligatoria o es inválida, el proceso termina con código distinto de cero y sin mostrar secretos.

## Scripts

```bash
npm run dev         # node --watch src/server.js
npm start           # node src/server.js
npm run seed:admin  # crea el primer admin de forma idempotente
npm test            # node --test --test-concurrency=1
```

`npm run db:prepare-entrega` prepara la base aislada `minimarket_entrega_test` sin insertar documentos. Requiere que el operador exporte explícitamente `ENTREGA_MONGODB_URI` y `ENTREGA_DB_CONFIRM=prepare`; no lee `.env` ni ejecuta el seed. Ver la [guía de preparación](docs/GUIA_PREPARACION_ENTREGA_DB.md).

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

### Preparación para un futuro despliegue (no realizado)

Esta sección describe **preparación documental**, no un despliegue ejecutado. El proyecto sigue siendo una API REST sin frontend y no se probó en producción.

1. **HTTPS y cookies:** `NODE_ENV=production` activa `Secure` en la cookie de sesión. Sin HTTPS, el navegador no la acepta. La cookie JWT es `HttpOnly`, `Path=/api` y `SameSite=Lax`.
2. **Proxy:** mantener `TRUST_PROXY=false` salvo que exista un proxy inverso de confianza. Desde D31 solo se acepta una lista explícita de IP/CIDR (p. ej. `127.0.0.1/32` si el proxy está en el mismo host); `true` y los saltos numéricos se rechazan en la validación de entorno. Los saltos numéricos fijos solo serían seguros si la topología y todas las rutas de acceso al backend estuvieran controladas; al no haber una topología verificada, D31 no los admite. Además de declarar el CIDR, el backend debe ser inalcanzable por una ruta directa que omita al proxy: si un cliente llega directamente desde una IP incluida en la lista, podría falsificar `X-Forwarded-For`. Con `TRUST_PROXY=true`, express-rate-limit emitía `ERR_ERL_PERMISSIVE_TRUST_PROXY` y un `X-Forwarded-For` suplantado creaba contadores distintos (prueba focal de D30); esa configuración ya no es aceptada.
3. **CORS:** en producción `CORS_ORIGINS` es obligatoria, con orígenes absolutos exactos (`https://...`), sin `*` ni barra final. `CSRF_COOKIE_DOMAIN=.example.com` solo si el frontend y la API están en subdominios del mismo dominio registrable; dominios registrables distintos requieren otra decisión de diseño.
4. **Variables y secretos:** `MONGODB_URI` y `JWT_SECRET` son obligatorios (mínimo 32 caracteres el secreto); `SEED_ADMIN_*` solo para el seed manual. Todo secreto vive en `.env` local, ignorado por Git; nunca se imprime en logs. `.env.example` contiene solo ejemplos.
5. **Base de datos:** MongoDB Atlas con replica set y nodo primario para las operaciones transaccionales. El seed se ejecuta una sola vez con `npm run seed:admin`, de forma idempotente por email.
6. **Límites operativos:** el contador del rate limit y del login es en memoria: varias instancias no comparten estado. No se midió rendimiento ni se verificó conmutación por error.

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

## Módulo 04: productos y precios

Siete operaciones HTTP, todas con sesión válida de `admin` o `seller`. `GET` no exige CSRF; `POST` y `PATCH` sí. No hay `DELETE`: las bajas son lógicas y el código de barras nunca se libera.

| Método | Ruta | CSRF | Descripción |
|---|---|---|---|
| POST | `/api/products` | Sí | Alta; calcula precio en `CALCULATED` y exige precio en `MANUAL` |
| GET | `/api/products` | No | Listado paginado; no admite `q` |
| GET | `/api/products/search` | No | Búsqueda parcial por `name`; exige `q` |
| GET | `/api/products/barcode/:code` | No | Coincidencia exacta, activos e inactivos |
| GET | `/api/products/:id` | No | Detalle por ObjectId |
| PATCH | `/api/products/:id` | Sí | Edición comercial con `expectedVersion`; nunca escribe `stock` ni `isActive` |
| PATCH | `/api/products/:id/status` | Sí | Única ruta que cambia `isActive`; exige `expectedVersion` |

`search` y `barcode/:code` se registran antes de `/:id`. Los listados responden `{ items, page, limit, total, totalPages }` con `page=1`, `limit=20` (máx. `100`) y orden `createdAt DESC, _id DESC`. Aceptan `categoryId`, `supplierId` (pertenencia a `suppliers`, incluidos inactivos conservados) e `isActive` (`"true"`/`"false"`), combinados con AND. `q` es exclusivo de `/search`: se recorta, mide 1–100 puntos de código, es insensible a mayúsculas, escapa metacaracteres regex y solo consulta `name`. Parámetros desconocidos, repetidos, exponenciales, ObjectIds inválidos y `q` en el listado responden `400 VALIDATION_ERROR` con detalle por campo; nunca `422`.

Las respuestas públicas omiten `barcodeNormalized`, `profitPercentageScaled`, `guardRevision`, `pendingOrderGuardRevision` y cualquier hash o token; `version` sí es pública. Los importes son centavos ARS enteros y `profitPercentage` se emite como número sin ceros decimales finales. La desactivación efectiva de un producto consulta el puerto `hasPendingOrders`; desde P4 de 08 existe un adaptador real que consulta los pedidos `pending` con la sesión de la transacción. Solo `pending` bloquea la baja (decisión E); `draft`, `received` y `cancelled` no. Un fallo de consulta, resultado inesperado o adaptador ausente conserva `unavailable` y bloquea con `409 CONFLICT` (fail-closed). La prioridad es adaptador explícito > adaptador real de 08 > `unavailable`. Toda respuesta de error mantiene el sobre de ADR-008.

Las siete operaciones de productos están publicadas en `/api/docs.json` bajo el tag `Productos`, con esquemas para ambas modalidades de precio, parámetros, envelope paginado, CSRF y respuestas `400/401/403/404/409/429/500`. **Swagger UI no gestiona automáticamente las cookies de sesión ni el token CSRF**: un cliente debe conservar `minimarket_session` y `XSRF-TOKEN` y repetir este último en `X-CSRF-Token` en `POST`/`PATCH`.

Las cuatro operaciones de inventario (`POST /api/inventory/entries`, `POST /api/inventory/adjustments`, `GET /api/inventory/stock`, `GET /api/inventory/movements`) están publicadas bajo el tag `Inventario`. Requieren JWT en cookie, roles `admin`/`seller` y `X-CSRF-Token` solo en los `POST`; las mutaciones exigen además `Idempotency-Key` (1..255 caracteres `[A-Za-z0-9._:-]`). Los esquemas y descripciones cubren replay, commit ambiguo y conflicto por clave reutilizada con carga distinta, sin exponer fingerprints, claves ni `stockRevision`. La integración con ventas (06/I4) ya descuenta stock mediante movimientos `sale` con la misma sesión transaccional. Desde P5 de 08, las recepciones incrementan stock con movimientos `purchaseOrderReceipt` en la sesión del pedido; la confirmación sigue sin escribir stock y solo incrementa el guarda técnico de ADR-033. Swagger sincronizó el enum de `StockMovement` y, desde P7 de 08, publica también las nueve operaciones de pedidos bajo el tag `Pedidos`, incluida la ruta de recepciones.

## Módulo 08 (P3–P7): pedidos de reposición, confirmación, recepciones, cierre y cancelación

Todas las rutas son exclusivas de `admin`, con JWT en cookie, sesión no revocada y `X-CSRF-Token` en mutaciones. `seller` recibe `403` también en consultas; sin sesión `401`. La documentación OpenAPI definitiva de 08 se publicó en P7: las siete rutas canónicas de `reference/03-contratos-api.md:33-39` (nueve operaciones HTTP, porque `POST/GET` en `/` y `GET/PATCH` en `/:id` combinan dos métodos) están en `/api/docs.json` bajo el tag `Pedidos`, con esquemas públicos, cabecera `Idempotency-Key` solo en recepciones, CSRF en mutaciones y respuestas ADR-008 sin `422`.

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

`POST /api/purchase-orders/:id/receipts` exige además la cabecera `Idempotency-Key` (1..255 caracteres `[A-Za-z0-9._:-]`). El cuerpo solo acepta `items[{productId, quantity}]` y `note` opcional; se rechazan `idempotencyKey`, `originRef`, duplicados, cantidades no enteras positivas y productos ajenos al pedido. Solo pedidos `pending`; 20/25 conserva `ordered = 20` y `received = 25`, con `pending = 0` y stock +25. La huella v1 usa `scope = purchaseOrders.receipt:<userId>`, `orderId` e ítems ordenados; replay devuelve el resultado original sin mover stock y otra carga con la misma clave responde `409`. Cada recepción genera movimientos `purchaseOrderReceipt` con `originRef` servidor `purchaseOrders.receipt:<orderId>:<receiptId>`. La estimación BSON preventiva es 12 MiB y responde `409` antes de escribir; no se trunca ni borra `receipts[]`.

`PATCH /api/purchase-orders/:id/close` (P6) exige motivo obligatorio y deriva `closureOutcome` por producto: `none` sin unidades recibidas, `short` si algún producto conserva faltante y `complete` solo si todos están completos; un excedente no compensa faltantes ajenos. `received` es terminal administrativo y no prueba recepción física completa; no escribe stock, movimientos ni contadores. `PATCH /api/purchase-orders/:id/cancel` (P6, decisión B) cancela `draft` o `pending` únicamente con cero unidades recibidas y `receipts[]` vacío; cualquier recepción previa o estado terminal responde `409`. El motivo es opcional (`04:22` solo lo exige al cerrar) y, si se aporta, se audita como `cancellationReason`. Ambas transiciones conservan `orderNumber`, incrementan `version` una vez y no generan compensaciones.

Errores `400/401/403/404/409/500` con el sobre de ADR-008, sin `422`, trazas ni errores MongoDB. Carreras A–E verificadas sobre MongoDB Atlas aislado con `PURCHASE_ORDER_RACE_TESTS=1`; F es simulación de fallo inyectado, no carrera natural. Las recepciones se verificaron con `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1`: 7 flujos HTTP y 4 carreras reales; bajo barrera artificial un WriteConflict agotado puede responder `409` sin efectos parciales, sin garantizar que todas las solicitudes concurrentes prosperen. El commit ambiguo real no se reprodujo; se cubre con inyección controlada.

## Módulo 09 (I1–I3): reporte de ventas, ranking de productos y stock bajo

Los endpoints de reportes disponibles son `GET /api/reports/sales` (I1), `GET /api/reports/top-products` (I2) y `GET /api/reports/low-stock` (I3). Son exclusivos de `admin` con la cookie JWT vigente, sesión no revocada y usuario activo; `seller` recibe `403`, sin sesión `401`. Al ser `GET`, no exigen `X-CSRF-Token` y aplica el limitador global compartido (`429`).

Query estricta: `from` y `to` obligatorios, timestamps ISO 8601 con zona explícita (`Z` o `±HH:MM`, hasta 3 decimales), `from < to` y período máximo de 366 días; `page` (default 1) y `limit` (default 20, máx 100). Se rechazan parámetros desconocidos o repetidos, fechas sin zona, decimales, notación exponencial y conversiones silenciosas con `400 VALIDATION_ERROR` de ADR-008.

La agregación consulta solo `Sale` con `status: 'confirmed'` y `createdAt ∈ [from, to)`. Los días se agrupan en UTC, `summary` cubre todo el período y no depende de la paginación; `items` contiene solo los días de la página, ordenados de forma ascendente; `total` cuenta días con ventas y `totalPages = ceil(total / limit)`. Los ingresos son `Sale.totalCents` (centavos enteros, ya netos de descuentos), nunca renglones, movimientos ni precios actuales. Sin ventas se responden ceros y `items: []`. Ante agregados no representables como enteros seguros se responde `500 INTERNAL_ERROR`, nunca cero. Solo lectura: sin transacciones, `$out`, `$merge` ni colecciones intermedias.

La operación está publicada en `/api/docs.json` bajo el tag `Reportes` con ejemplos, esquemas de centavos y errores `400/401/403/429/500`, sin `422`. La suite de MongoDB real de I1 es opt-in (`REPORTS_SALES_ATLAS_TESTS=1`) y **se ejecutó en la auditoría**: 8/8 aprobadas sobre la base aislada `minimarket_test_09_reports_sales_atlas`, incluyendo offsets UTC, página fuera de rango, coherencia de sumas, snapshots intactos y ausencia de movimientos. La auditoría detectó y corrigió una expectativa errónea en `I1-ATLAS-05` (con 366 días la venta del `2026-11-25` entra en el rango); no hubo cambios de producción. I1 quedó aprobado por el usuario; esa regresión histórica (878/872/1/5) dejó el fallo intermitente `RACE-DB-05` de 08-pedidos, ajeno a I1.

### I2 — `GET /api/reports/top-products`

Query estricta: `from` y `to` son opcionales pero **indivisibles** y siguen las mismas reglas de I1 (ISO 8601 con zona, normalización UTC, `from < to`, `[from, to)`, máximo 366 días); sin ellos el ranking es histórico. `page` (default 1) y `limit` (default 10, máx 100). Parámetros desconocidos o repetidos, fechas sin zona, decimales, notación exponencial y enteros no seguros responden `400 VALIDATION_ERROR`, sin `422`.

Solo se computan ventas `Sale` con `status: 'confirmed'`; las canceladas no aportan. Se agrupan los `items` embebidos por `items.productId` sin consultar `Product` ni movimientos de stock, por lo que productos renombrados, inactivos o ausentes del catálogo siguen visibles con su snapshot histórico. `unitsSold` es la suma de `items.quantity`; `grossLineAmountCents` es la suma de `items.subtotalCents` en centavos enteros: un **importe bruto por líneas**, no un ingreso neto por producto. El descuento general no se prorratea: el neto global de `/sales` proviene de `Sale.totalCents`. Orden `unitsSold DESC` con desempate `productId ASC`; `total` cuenta `productId` distintos con el mismo filtro y `totalPages = ceil(total / limit)`, independientes de la página.

Cuando un mismo producto cambia de nombre o barcode, el snapshot representativo se elige de forma determinista: se ordenan los renglones del conjunto consultado por `createdAt`, identificador de venta y posición de línea, y se conserva el más reciente (`$last`). Es una precisión técnica de P09-06 registrada en `reference/07-registro-de-decisiones.md`; no altera las sumas ni agrega campos. Sin resultados se responde `{ items: [], ..., total: 0, totalPages: 0 }`; ante agregados no representables como enteros seguros, `500 INTERNAL_ERROR`. Solo lectura: sin transacciones, `$out`, `$merge` ni colecciones intermedias.

También está publicado en `/api/docs.json` bajo `Reportes`, con esquemas `TopProduct` y `TopProductsReportResponse`. La suite real es opt-in (`REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1`) y **se ejecutó**: 8/8 sobre la base aislada `minimarket_test_09_topproducts_atlas`, verificando canceladas, límites semicerrados, desempate y paginación, offsets UTC, snapshot sin catálogo, ausencia de escrituras y enteros seguros; sin credenciales en el log. Focales I2 90/90; focales de reportes con ambos flags 114/114; regresión final controlada única `REPORTS_SALES_ATLAS_TESTS=1 REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 npm test` → 917 pruebas, 912 aprobadas, 0 fallidas, 5 omitidas, 27 suites, `EXIT 0`, con ambas suites Atlas aprobadas. I1 e I2 fueron aprobados funcionalmente por el usuario el 2026-11-23; la auditoría final I4 se registra abajo.

### I3 — `GET /api/reports/low-stock`

Query estricta: solo `page` (default 1) y `limit` (default 20, máx 100). No admite `from`/`to` ni filtros de categoría, proveedor o estado; parámetros desconocidos, repetidos, cero, negativos, decimales, exponenciales, enteros no seguros y conversiones silenciosas responden `400 VALIDATION_ERROR`. Envelope `{ items, page, limit, total, totalPages }` con orden `shortage DESC`, `stock ASC`, `productId ASC`; `total` cuenta todos los productos del filtro y no depende de la página.

Se listan **todos los productos activos**, también los que tienen `shortage = 0`: `isActive` es el único filtro de catálogo. `shortage = max(0, minStock - stock)` admite stock negativo sin acotarlo y nunca corrige existencias. `pendingInOrder = sum(max(0, ordered - received))` se calcula solo sobre pedidos `status: 'pending'`, suma varios pedidos del mismo producto y excluye `draft`, `received` y `cancelled`; es un campo independiente que no se suma al stock ni se descuenta del faltante. Las dos colecciones se leen por separado sin fotografía transaccional; ante datos internos inválidos o fallos de lectura se responde `500 INTERNAL_ERROR` sin detalles de MongoDB. Solo lectura: cero escrituras, movimientos ni índices nuevos.

Está publicado en `/api/docs.json` bajo `Reportes` con los esquemas `LowStockProduct` y `LowStockReportResponse`, sesión `sessionCookie`, `GET` sin CSRF y errores `400/401/403/429/500` (sin `422`). La suite real es opt-in (`REPORTS_LOW_STOCK_ATLAS_TESTS=1`) y **se ejecutó**: 8/8 sobre la base aislada `minimarket_test_09_lowstock_atlas`, verificando activos con faltante cero, stock negativo, multipedido, estados terminales, paginación, enteros seguros y ausencia de escrituras. Focales I3 119/119; regresión final controlada única con los tres flags de reportes → 968 pruebas, 963 aprobadas, 0 fallidas, 5 omitidas, 28 suites, `EXIT 0`, con I1/I2/I3 Atlas en 8/8 cada una. I3 fue aprobado funcionalmente por el usuario; la auditoría I4 se registra abajo, sin archivar OpenSpec ni iniciar `10-entrega`.

### I4 — cierre técnico local

La auditoría integral verificó los 22 escenarios del delta contra las 14 tareas canónicas, el código de los tres reportes, la seguridad transversal, los validadores, la paginación, la integridad de las agregaciones y el contrato OpenAPI. Se conserva un respaldo post-I3 en `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-I4-BACKUP-20261124` (327/327 archivos, `MANIFEST.sha256` verificado, 0 diferencias previas). No se crearon funcionalidades, dependencias, índices ni decisiones funcionales nuevas; no se ejecutaron operaciones Git de escritura.

No se repitieron focales: se conservan I1 77/77, I2 114/114 e I3 119/119. Tras preverificar el aislamiento de tres bases Atlas dedicadas, se ejecutó una sola regresión con los tres flags: `REPORTS_SALES_ATLAS_TESTS=1 REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 REPORTS_LOW_STOCK_ATLAS_TESTS=1 npm test` → **968 pruebas, 963 aprobadas, 0 fallidas, 5 omitidas, 28 suites, 550348.2765 ms**, con I1/I2/I3 Atlas en 8/8 cada una, sin credenciales en el log y sin repetir la corrida para forzar otro resultado. Las cinco omisiones son suites opt-in heredadas, ejecutadas en sus rondas originales. OpenAPI quedó en 40 rutas y 52 operaciones, 0 `$ref` rotos y sin `422` en reportes; `.env.example` no cambió porque los flags son solo opt-in de prueba.

Veredicto: **Cierre técnico local de 09-reportes, 14/14, sin archivar OpenSpec**. La trazabilidad completa, la matriz por tarea y las limitaciones aceptadas —rendimiento no medido, sin índices nuevos, `/low-stock` sin fotografía transaccional, overflow cubierto con dobles y anomalías heredadas de 05/08— están en `modules/09-reportes.md` y `openspec/changes/09-reportes/design.md`. No se inicia `10-entrega`.

## Módulo 06 (I2): configuración comercial

| Método | Ruta | Permisos | CSRF | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/business-settings` | `admin` o `seller` | No | Documento único; `404 NOT_FOUND` si aún no se configuró |
| PATCH | `/api/business-settings` | `admin` | Sí | Crea o reemplaza el documento; exige `name`, `address`, `phone` y acepta `footer` opcional |

`name` (1..150), `address` (1..200), `phone` (1..30) y `footer` (0..500) se miden en puntos de código y se recortan. No hay valores por defecto ni campos técnicos en la respuesta. El proveedor interno `businessSettingsService.getSnapshot({ session })` lee con la sesión de la confirmación, copia el snapshot a `Sale.businessSnapshot` y falla con `409 CONFLICT` «configuración del comercio no disponible» si falta la configuración; las ventas históricas no se recalculan si cambia la configuración. El ticket PDF histórico de 07-I4 se documenta más abajo.

## Módulo 06 (I3–I6): preview, confirmación y cancelación de ventas

| Método | Ruta | Permisos | CSRF | Descripción |
| --- | --- | --- | --- | --- |
| GET | `/api/sales` | `admin` o `seller` | No | Listado paginado de todas las ventas; proyección pública y solo lectura (D32) |
| POST | `/api/sales/preview` | `admin` o `seller` | Sí | Calcula importes y déficit sin escribir; emite un `revisionToken` con TTL de 10 minutos |
| POST | `/api/sales` | `admin` o `seller` | Sí | Confirma de forma transaccional; exige además la cabecera `Idempotency-Key` |
| GET | `/api/sales/:id` | `admin` o cualquier `seller` propietario | No | Detalle de la venta para reconciliación; sin CSRF por ser lectura |
| GET | `/api/sales/:id/ticket` | `admin` o el `seller` propietario | No | Ticket PDF térmico histórico no fiscal de 58 mm (07-I4); sin CSRF ni cuerpo |
| PATCH | `/api/sales/:id/cancel` | `admin` o el `seller` propietario | Sí | Cancela una sola vez con motivo obligatorio y reposición exacta; **no** usa `Idempotency-Key` |

`GET /api/sales` admite solo `page` (default `1`) y `limit` (default `20`, máximo `100`); cualquier otro parámetro se rechaza con `400 VALIDATION_ERROR`. Devuelve `{ items, page, limit, total, totalPages }` ordenado por `createdAt DESC, _id DESC`, con la misma proyección pública del detalle: nunca aparecen `confirmation`, revisiones técnicas, tokens ni claves de idempotencia. No escribe ventas, movimientos, contadores ni registros de idempotencia. Admin y seller consultan el listado general; esa visibilidad **no** amplía sus permisos sobre detalle, ticket ni cancelación, que para el seller siguen limitados a sus propias ventas (D9/D16).

Flujo: primero se llama al preview con `items` (`productId`, `quantity`), `discount`, `paymentMethod` y `acceptsNegativeStock` opcional. El token-resultado se envía como `revisionToken` en la confirmación, junto con la misma carga comercial y una `Idempotency-Key` de 1..255 caracteres `[A-Za-z0-9._:-]`. El token es un HMAC-SHA256 de tres segmentos con payload Base64URL legible: firma, **no cifra**; lleva revisiones de precio y stock, `deficitFinal` por renglón y la huella del preview, todas firmadas, sin publicarlas como propiedades JSON.

La confirmación sigue un orden estricto: validación sintáctica → huella canónica de la request → consulta del registro de idempotencia → replay/conflicto → validación del token solo si es operación nueva → transacción. Con la misma clave y huella se devuelven el status y el body originales, aunque el token haya vencido o el catálogo haya cambiado; con la misma clave y otra carga responde `409 CONFLICT` «La Idempotency-Key ya fue usada con una carga distinta». En operaciones nuevas, un token vencido, alterado, de otro usuario o con revisiones desactualizadas responde `409 CONFLICT` «preview obsoleto»; detecta cambios A→B→A aunque el precio vuelva al original. La bandera `acceptsNegativeStock` debe coincidir con el saldo negativo firmado.

Dentro de una sola transacción se releyen los productos, se aumenta `Counter`, se inserta `Sale` con snapshots de producto y comercio, se descuenta el stock con un movimiento `sale` por producto y se cierra el registro de idempotencia sin exponer campos técnicos. Cualquier error aborta todo; el `saleNumber` tiene formato `S-<12 dígitos>`. La inicialización del contador usa `$setOnInsert` fuera de la transacción; dentro solo hay `$inc` sin `upsert`, y un `E11000` inesperado responde `500` sin reintentos transitorios.

La cancelación (I5) exige un `reason` de 1..500 puntos de código y ocurre en una sola transacción: filtro condicional `status: 'confirmed'`, relectura de permisos y renglones en cada intento, deltas históricos exactos (sin `previousStock`, catálogo vigente ni importes recalculados), movimientos `saleCancellation` con `originRef` `sales.cancel:<saleId>` y `stockRevision +1`, y auditoría en `Sale.cancellation` con `requestId` solo para correlación. Una segunda cancelación responde `409 CONFLICT` sin reponer otra vez; un seller ajeno recibe `403` y una venta inexistente `404`. No se usa `Idempotency-Key` ni se crea `IdempotencyRecord`. Si el commit queda ambiguo, la respuesta es `500 INTERNAL_ERROR` con orientación a `GET /api/sales/:id` **solo para reconciliar**, nunca como replay ni autorización para reenviar; un WriteConflict identificado con certeza y agotado se traduce a `409`, las demás fallas conservan su error. El detalle es de solo lectura y no exige CSRF.

El ticket de `07-tickets` I4/I5 se sirve solo en `GET /api/sales/:id/ticket`: misma sesión JWT y permisos que el detalle, sin CSRF, sin cuerpo, sin configuración en query y sin `Idempotency-Key`. Devuelve `200 application/pdf` de 58 mm con `Content-Disposition: inline` y filename seguro derivado de `saleNumber`; no consulta catálogo, usuarios ni configuración vigente: usa únicamente los snapshots persistidos en `Sale`, también para ventas canceladas (leyenda `CANCELADA`). Errores `400/401/403/404/500` con sobre ADR-008 y sin `422`; una proyección histórica incoherente o un fallo de render da `500 INTERNAL_ERROR` sin detalles ni PDF parcial. I5 verificó R09-S03 con preview/confirmación reales, cambios vigentes posteriores, extracción del PDF y cero escrituras; la actualización de 06 se propone, sin editarlo. La compatibilidad con la Global TP-POS58-USB sigue sin probar físicamente.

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

## Pruebas

Las pruebas usan `node:test` y Supertest. Las de `01-base` no necesitan MongoDB; las de `02-auth`, `03-catalogos`, `04-productos`, `05-inventario` y `06-ventas` usan bases aisladas derivadas de `MONGODB_URI` (por ejemplo `minimarket_test_02_auth_flows`, `minimarket_test_03_categories`, `minimarket_test_03_suppliers`, `minimarket_test_04_products`, `minimarket_test_04_transactions`, `minimarket_test_04_races`, `minimarket_test_05_inventory`, `minimarket_test_05_inventory_http`, `minimarket_test_06_business_settings`, `minimarket_test_06_sales_preview`, `minimarket_test_06_sales_confirm`, `minimarket_test_06_sales_cancel`, `minimarket_test_07_tickets`, `minimarket_test_07_tickets_history` y, solo con `SALES_ATLAS_TESTS=1`, `minimarket_test_06_sales_atlas`) y nunca tocan la base de desarrollo. Si no hay `MONGODB_URI`, esas suites se omiten y así se informa.

Las suites transaccionales verifican que la base derivada pertenece a un replica set y que el nodo es primario. Las carreras reales son opt-in porque escriben concurrentemente en Atlas: se omiten en `npm test` y solo se ejecutan de forma explícita:

```bash
PRODUCT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/productRaces.test.js
INVENTORY_ATLAS_TESTS=1 node --test --test-concurrency=1 tests/integration/inventoryTransactions.test.js
SALES_ATLAS_TESTS=1 node --test --test-concurrency=1 tests/integration/saleAtlasRaces.test.js
PURCHASE_ORDER_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderRaces.test.js
PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js
```

En PowerShell: `$env:PRODUCT_RACE_TESTS='1'; node --test --test-concurrency=1 tests/integration/productRaces.test.js`, `$env:INVENTORY_ATLAS_TESTS='1'; node --test --test-concurrency=1 tests/integration/inventoryTransactions.test.js`, `$env:SALES_ATLAS_TESTS='1'; node --test --test-concurrency=1 tests/integration/saleAtlasRaces.test.js`, `$env:PURCHASE_ORDER_RACE_TESTS='1'; node --test --test-concurrency=1 tests/integration/purchaseOrderRaces.test.js` y `$env:PURCHASE_ORDER_RECEIPT_RACE_TESTS='1'; node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js`. Ejecutarlas de una por vez: comparten la conexión global de Mongoose. Estos flags son exclusivos de pruebas: no se leen en la aplicación, no cambian variables de ejecución y por eso no se agregaron a `.env.example`; las bases se derivan de `MONGODB_URI` (`minimarket_test_04_races`, `minimarket_test_05_inventory`, `minimarket_test_06_sales_atlas`, `minimarket_test_08_po_races` y `minimarket_test_08_po_receipts`).

#### Inventario completo de los diez flags opt-in (D30)

| Flag | Suite / finalidad |
|---|---|
| `PRODUCT_RACE_TESTS` | `tests/integration/productRaces.test.js` — carreras de alta/activación/reasignación de productos |
| `INVENTORY_ATLAS_TESTS` | `tests/integration/inventoryTransactions.test.js` — transacciones y concurrencia de inventario en Atlas |
| `SALES_ATLAS_TESTS` | `tests/integration/saleAtlasRaces.test.js` — carreras de confirmación/cancelación de ventas |
| `PURCHASE_ORDER_RACE_TESTS` | `tests/integration/purchaseOrderRaces.test.js` — carreras de transiciones de pedidos |
| `PURCHASE_ORDER_RECEIPT_RACE_TESTS` | `tests/integration/purchaseOrderReceipt.test.js` — recepciones concurrentes |
| `REPORTS_SALES_ATLAS_TESTS` | `tests/integration/reportSalesAtlas.test.js` — reporte de ventas sobre datos reales |
| `REPORTS_TOP_PRODUCTS_ATLAS_TESTS` | `tests/integration/reportTopProductsAtlas.test.js` — ranking real |
| `REPORTS_LOW_STOCK_ATLAS_TESTS` | `tests/integration/reportLowStockAtlas.test.js` — stock bajo real |
| `PURCHASE_ORDER_SNAPSHOT_TESTS` | `tests/integration/purchaseOrderDeactivationSnapshots.test.js` — snapshots al desactivar productos |
| `PRODUCT_INVENTORY_INTEGRATION_TESTS` | `tests/integration/productInventoryIntegration.test.js` — integración producto/inventario |

Los dos últimos se documentan aquí porque D29 los detectó en el código pero no figuraban en el README. **Los diez flags son exclusivos de pruebas**: no los lee la aplicación, no se agregan a `.env.example` y sus bases se derivan de `MONGODB_URI`. Requieren **bases aisladas** y deben ejecutarse de a una, nunca contra datos productivos; D30 no los ejecutó.

`npm test` usa `node --test --test-concurrency=1`. Se limitó a un worker porque con `--test-concurrency=4` la regresión completa falló en cuatro pruebas de `tests/integration/productRoutes.test.js` (401/404/`E11000`): varias suites de integración comparten la conexión global de `mongoose` y sus helpers de `connect`/`disconnect`, por lo que en paralelo se contaminan bases y sesiones entre suites. El mismo archivo aislado pasa 16/16. El cambio es de infraestructura de pruebas: no omite ni relaja ninguna aserción. Si los helpers se refactorizan a conexiones aisladas, se puede reevaluar la concurrencia.

Casos cubiertos además de `01-base`: cookies y claims JWT, credenciales inválidas, rutas protegidas, roles, CRUD administrativo, paginación, perfil, logout, revocación individual y total, cambio de contraseña, último administrador, CSRF vinculado a la sesión, límite de login, ausencia de secretos, seed idempotente, concurrencia real con write conflict y reintento transaccional. En catálogos: normalización y límites, índices únicos global/parcial, CUIT y duplicados, diez flujos HTTP con CSRF real, guarda fail-closed con dobles `true`/`false`/sin adaptador, exclusividad de `/status`, listados y contrato OpenAPI. En productos: precios exactos, versionado transaccional, fail-closed de pedidos, siete endpoints HTTP, validación estricta de consultas, precedencia de rutas estáticas, envelope paginado, paginación extrema con `page=9007199254740991`, consultas de solo lectura, trece flujos HTTP contra base aislada, contrato OpenAPI de las siete operaciones, rollback y sesión compartida en Atlas, y cinco carreras reales de alta/activación/reasignación frente a baja de categoría con productos activos e inactivos. En inventario: doce suites unitarias/HTTP/OpenAPI, saldos negativos, historial con desempate por `_id`, paginación segura, roles y CSRF, replay y conflicto de idempotencia, y veinte pruebas Atlas opt-in de transacciones y concurrencia. En ventas I3/I4: preview sin escrituras y token firmado, cálculo de déficit con `BigInt`, denegación de negativo sin aceptación explícita, confirmación con replay exacto, clave reutilizada con otra carga, token vencido/alterado/ajeno, cambios A→B→A y `stockRevision`, bandera de negativo coherente, configuración ausente, rollback, contador, snapshots y movimientos en un solo commit, yendo todo ello contra bases Atlas aisladas. En ventas I5: cancelación HTTP con CSRF y permisos por rol, doble cancelación y carrera concurrente con una sola reposición, movimientos `saleCancellation` inmutables, inyección de fallo en la reposición con abort, commit ambiguo con orientación al detalle, relectura de estado/deltas en el reintento, seis pruebas de carreras reales opt-in (contador, idempotencia, stock, precio y cancelación), y contrato OpenAPI de las dos nuevas operaciones. En ventas I6: 29 paths y 58 esquemas con 10 pruebas de contrato, trazabilidad 14/45, ocho carreras Atlas con diagnóstico por resultado, causa de `409`, `Sale`, `Counter`, stock/`stockRevision`, movimientos e `IdempotencyRecord`, y replay idempotente posterior a conflicto con token vencido (cuando el WriteConflict agotado no aparece naturalmente se inyecta en una sola solicitud y se declara simulado).

En pedidos 08: sugerencias puras y HTTP admin-only, numeración separada de ventas, creación/edición de borradores con versión optimista, confirmación multiproducto con guardas ordenadas y sin stock, adaptador real tri-estado fail-closed, edición de `pending` sin recepciones, HTTP real sobre base aislada y seis carreras (A–E reales, F por inyección) sobre Atlas. En P5: recepciones parciales/excedentes, DTO estricto, CSRF y clave de cabecera, huella v1 con replay y `409`, stock y movimientos `purchaseOrderReceipt` en la misma transacción, rollback inyectado y cuatro carreras reales con barreras de sincronización. En P6: cierre administrativo con `closureOutcome` derivado por producto (`none/short/complete`) y cancelación solo sin recepciones, motivo opcional auditado, estimación BSON fail-closed de 12 MiB y carreras de transiciones terminales. En P7: contrato OpenAPI definitivo de las nueve operaciones (siete rutas canónicas), 20 verificaciones nuevas de la suite OpenAPI y regresión única de 04/05/06/07.

Resultados verificados en este entorno (registros históricos por módulo; el estado vigente y las pruebas de D30 están al inicio y en `docs/ANEXO_AUDITORIA_ENTREGA_D30.md`): `npm test` (concurrencia 1) al cierre de P7/08 → **832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas**, 25 suites, `duration_ms 501286.0848`; las omitidas son las cinco suites opt-in conocidas (`INVENTORY_ATLAS_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `SALES_ATLAS_TESTS`), ejecutadas en sus rondas originales. Historial de regresión: 356/354/0/2 antes de 04, 399/397/0/2 tras I1 de 06, 427/425/0/2 tras I2, 448/446/0/2 tras I3, 482/480/0/2 tras I4, 502/499/0/3 tras I5 de 06, 503/500/0/3 al cierre técnico de 06, 567/564/0/3 tras I3 de 07, 605/602/0/3 tras I4, 607/604/0/3 tras I5 de 07, 633/630/0/3 tras la auditoría de P2, 678/675/0/3 tras P3, 698/694/0/4 tras P4, 715/711/0/4 tras la auditoría de P4, 742/737/0/5 tras P5, 812/807/0/5 tras P6 y **832/827/0/5 tras P7**. Paralelamente: focales P5 91/91; `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js` 11/11; `tests/integration/purchaseOrderConfirmation.test.js` 5/5; `PURCHASE_ORDER_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderRaces.test.js` 6/6 y focales de P4 72/72. No se declaran aprobadas pruebas no ejecutadas: las carreras opt-in se ejecutaron en rondas anteriores y R09-S03 quedó verificado por integración real en I5 de 07.

Limitaciones reales: el comportamiento visual de `document.cookie` y de Swagger UI en un navegador no se ejecuta en CI; se verifican atributos de cookie, preflight CORS y la especificación OpenAPI. La comprobación manual de Swagger UI de `03-catalogos` (16 casos) quedó registrada en `modules/03-catalogos.md`. El contador del limitador de login está en memoria: varias instancias no comparten el estado. La desactivación de categorías sigue restringida hasta conectar el adaptador real de productos en `04-productos`. Las rutas de 04, 05 y los cuatro endpoints de 06 (preview, confirmación, detalle y cancelación), junto con `business-settings`, están documentados en OpenAPI. Bajo contención real en `Counter` se observaron `409` «Conflicto de concurrencia» sin efectos parciales: las suites verifican unicidad y reposición única, no éxito forzado de todas las operaciones concurrentes. El `WriteConflict` agotado, el fallo de compensación y el commit ambiguo se cubren con inyección controlada; no se afirma que el commit ambiguo real del driver haya ocurrido en Atlas. De pedidos 08 están implementados y verificados P1–P7 (sugerencias, borradores, confirmación, guarda ADR-033, adaptador real, recepciones idempotentes, cierre, cancelación y OpenAPI definitivo); el módulo tiene **cierre técnico local declarado el 2026-11-23 sin archivar**. El adaptador real ya no conserva `unavailable` por omisión cuando hay conexión: solo lo devuelve ante fallo o dato inesperado. R10.3 parcial de 05 (WriteConflict natural no capturado) y el archivado formal de 04/05/06; R13.2 de 05 quedó verificado y 06 tiene cierre técnico local sin archivado. En 07, R09-S03 quedó verificado por PDF real y el checklist con Global TP-POS58-USB por USB sigue pendiente; no se declara compatibilidad física ni se archivó 06/07.

## Documentación y flujo OpenSpec

- Revisar los cambios archivados en `openspec/changes/archive/` antes de implementar.
- Trabajar un change a la vez y respetar el orden de `GUIA_WINDOWS.md`.
- No archivar un cambio con pruebas críticas fallidas.
- `openspec/specs/` comenzó vacío y solo se completa al archivar cambios verificados; a 2026-11-27 contiene las 8 especificaciones base de los cambios archivados.
