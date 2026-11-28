# Anexo de auditoría de Entrega — D30 (2026-11-27)

**Alcance:** primer incremento controlado de `openspec/changes/10-entrega`. Solo tareas canónicas T1, T3, T5, T9 y T11. No se modificó producción, pruebas, OpenAPI, contratos ni dependencias. No se archivó ningún change.

**Estado del repositorio al inicio:** rama `main`, HEAD `245bc7329bbd69e64ae64eb7e146f61df43e751d`, `git status --porcelain=v1` = 212 entradas (24 `M`, 20 `D`, 168 `??`, 0 en staging). Sin secretos expuestos.

**Respaldo previo a cualquier edición:** `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D29-PRE-D30-BACKUP-20261127`; 334 archivos; `MANIFEST.sha256` SHA-256 `8c072dadba4d51e2ba3083282d247150fecce08c52d96087ec23a26033440d5d`. Verificación: 0 ausentes, 0 hashes diferentes, 0 archivos extraños, 0 `.env` real incluido, 45 respaldos previos preservados.

**Leyenda de evidencia:** `[V-código]` inspección estática D30 · `[E-histórica]` registro/prueba previa no reejecutada · `[P-D30]` prueba focal ejecutada en D30 · `[NO probado]` sin verificación en este entorno.

---

## 1. Inventario real de componentes

| Concepto | Conteo D30 | Evidencia |
|---|---:|---|
| Routers | 11 | `src/routes/*.routes.js` |
| Operaciones HTTP (incluye health) | 52 | 51 en routers + 1 health (`src/routes/health.routes.js:6`) |
| Paths OpenAPI | 40 | `src/docs/openapi.js:1037-2520` |
| `operationId` presentes | 39/52 | 13 ausentes (4 de inventario, 9 de pedidos) |
| Controladores | 12 | 11 factories + `getHealth` |
| Servicios | 24 | `src/services/` |
| Modelos | 12 | `src/models/` |
| Validadores | 11 | `src/validators/` |
| Middlewares | 8 | `src/middlewares/` |
| Specs base | 8 | 133 requisitos / 605 escenarios |
| Changes archivados | 8 | `openspec/changes/archive/` |
| `07-tickets` | 31/32 | `openspec list` |
| `10-entrega` | 0/15 al inicio | `openspec list` |

Desglose de operaciones: health 1 · auth 5 · users 6 · categories 5 · suppliers 5 · products 7 · inventory 4 · business-settings 2 · sales 5 · purchase-orders 9 · reports 3.

---

## 2. Matriz Ruta → controlador → servicio → modelo → autorización → transacción → idempotencia → evidencia → reserva

`R`/`C`/`S` indican la línea del router, controlador o servicio citado. `TX` = `withTransaction` (`src/utils/transaction.js:46-81`: snapshot, `w:'majority'`, 5 reintentos, 20 ms). `Idem` = `IdempotencyRecord` con índice único `{scope:1,key:1}` y sin TTL (ADR-003).

### Health y autenticación

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| GET `/api/health` | `getHealth` | — | — | pública + limiter global | No | No aplica | R6 / C3 / `app.js:131` `[V-código]` | Sin sondeo real a Atlas |
| POST `/api/auth/login` | `login` | `login` | User, Session | pública + `loginLimiter` | No | No aplica | R6 / C51 / S25 `[V-código]` | CSRF se emite en la respuesta |
| POST `/api/auth/logout` | `logout` | `logout` | Session | JWT + CSRF | No | No aplica | R7 / C59 / S55 `[V-código]` | Revoca solo el `jti` actual |
| GET `/api/auth/me` | `me` | `getProfile` | User | JWT | No | No aplica | R8 / C67 / S59 `[V-código]` | — |
| PATCH `/api/auth/me` | `updateMe` | `updateProfile` | User | JWT + CSRF | No | No aplica | R9 / C73 / S67 `[V-código]` | Sin revalidación de rol |
| PATCH `/api/auth/change-password` | `changePassword` | `changePassword` | User, Session | JWT + CSRF | Sí (S92) | No aplica | R10 / C79 / S92 `[V-código]` | Revoca todas las sesiones |

### Usuarios (`authenticate` R6, `authorize('admin')` R7)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| POST `/api/users` | `create` | `create` | User | admin + CSRF | No (`save` S91) | No aplica | R9 / C12 / S86 `[V-código]` | — |
| GET `/api/users` | `list` | `list` | User | admin | No | No aplica | R10 / C18 / S63 `[V-código]` | Paginación |
| GET `/api/users/:id` | `getById` | `getById` | User | admin | No | No aplica | R11 / C23 / S82 `[V-código]` | — |
| PATCH `/api/users/:id` | `update` | `update` | User, AdminIntegrity, Session | admin + CSRF | Sí (S109) | No aplica | R12 / C29 / S109 `[V-código]` | Revoca sesiones si cambia rol |
| PATCH `/api/users/:id/password` | `resetPassword` | `resetPassword` | User, Session | admin + CSRF | Sí (S154) | No aplica | R13 / C35 / S154 `[V-código]` | Hash ajeno nunca se loguea |
| PATCH `/api/users/:id/status` | `setStatus` | `setStatus` | User, AdminIntegrity, Session | admin + CSRF | Sí (S134) | No aplica | R14 / C41 / S134 `[V-código]` | Guarda «último admin activo» |

### Catálogos (`admin`/`seller` en R7 de cada router)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| POST `/api/categories` | `create` | `create` | Category | admin/seller + CSRF | No | No aplica | R9 / C11 / S34 `[V-código]` | Índice único |
| GET `/api/categories` | `list` | `list` | Category | admin/seller | No | No aplica | R10 / C16 / S135 `[V-código]` | — |
| GET `/api/categories/:id` | `getById` | `getById` | Category | admin/seller | No | No aplica | R11 / C20 / S42 `[V-código]` | — |
| PATCH `/api/categories/:id` | `update` | `update` | Category | admin/seller + CSRF | No | No aplica | R12 / C25 / S51 `[V-código]` | — |
| PATCH `/api/categories/:id/status` | `setStatus` | `setStatus` | Category, Product | admin/seller + CSRF | Sí (S132) | No aplica | R13 / C30 / S86 `[V-código]` | Guarda fail-closed |
| POST `/api/suppliers` | `create` | `create` | Supplier | admin/seller + CSRF | No | No aplica | R9 / C11 / S41 `[V-código]` | CUIT único |
| GET `/api/suppliers` | `list` | `list` | Supplier | admin/seller | No | No aplica | R10 / C16 / S91 `[V-código]` | — |
| GET `/api/suppliers/:id` | `getById` | `getById` | Supplier | admin/seller | No | No aplica | R11 / C20 / S49 `[V-código]` | — |
| PATCH `/api/suppliers/:id` | `update` | `update` | Supplier | admin/seller + CSRF | No | No aplica | R12 / C25 / S58 `[V-código]` | — |
| PATCH `/api/suppliers/:id/status` | `setStatus` | `setStatus` | Supplier | admin/seller + CSRF | No | No aplica | R13 / C30 / S76 `[V-código]` | Baja lógica |

### Productos (`admin`/`seller` en R7)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| POST `/api/products` | `create` | `create` | Product, Category, Supplier | admin/seller + CSRF | Sí (S298) | No aplica | R9 / C8 / S295 `[V-código]` | `translateWriteConflict: true` |
| GET `/api/products` | `list` | `list` | Product | admin/seller | No | No aplica | R10 / C13 / S521 `[V-código]` | Envelope paginado |
| GET `/api/products/search` | `search` | `search` | Product | admin/seller | No | No aplica | R13 / C18 / S525 `[V-código]` | Precedencia sobre `/:id` |
| GET `/api/products/barcode/:code` | `getByBarcode` | `getByBarcode` | Product | admin/seller | No | No aplica | R14 / C22 / S484 `[V-código]` | Código no se libera |
| PATCH `/api/products/:id/status` | `setStatus` | `setStatus` | Product, Category, PurchaseOrder | admin/seller + CSRF | Sí (S440) | No aplica | R16 / C34 / S436 `[V-código]` | Guarda pedidos `pending` |
| GET `/api/products/:id` | `getById` | `getById` | Product | admin/seller | No | No aplica | R17 / C26 / S475 `[V-código]` | — |
| PATCH `/api/products/:id` | `update` | `update` | Product, Category, Supplier, PurchaseOrder | admin/seller + CSRF | Sí (S326) | No aplica | R18 / C30 / S322 `[V-código]` | `expectedVersion` optimista |

### Inventario (`admin`/`seller` en R7)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| POST `/api/inventory/entries` | `registerEntry` | `registerEntry` | Product, StockMovement, IdempotencyRecord | admin/seller + CSRF | Sí (S277) | `inventory.entry:<userId>` | R9 / C13 / S303 `[V-código]` | Sin TTL; OpenAPI omite `429` |
| POST `/api/inventory/adjustments` | `registerAdjustment` | `registerAdjustment` | ídem | admin/seller + CSRF | Sí (S277) | `inventory.adjustment:<userId>` (S331) | R10 / C24 / S327 `[V-código]` | Motivo obligatorio |
| GET `/api/inventory/stock` | `getStock` | `getStock` | Product | admin/seller | No | No aplica | R11 / C34 / S487 `[V-código]` | — |
| GET `/api/inventory/movements` | `listMovements` | `listMovements` | StockMovement | admin/seller | No | No aplica | R12 / C39 / S496 `[V-código]` | Desempate por `_id` |

### Configuración comercial

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| GET `/api/business-settings` | `get` | `get` | BusinessSettings | JWT (R11) | No | No aplica | R14 / C5 / S53 `[V-código]` | `404` si no configurado |
| PATCH `/api/business-settings` | `update` | `update` | BusinessSettings | JWT + admin (R15) + CSRF | No | No aplica | R15 / C10 / S61 `[V-código]` | Snapshot congelado (`getSnapshot` S99) |

### Ventas (`admin`/`seller` en R13; `sale.routes.js`)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| POST `/api/sales/preview` | `preview` | `salePreviewService.preview` | Product | admin/seller + CSRF | No | No aplica | R14 / C20 / S59 `[V-código]` | Token de revisión 10 min |
| POST `/api/sales` | `confirm` | `saleConfirmationService.confirm` | Sale, Counter, Product, StockMovement, IdempotencyRecord, BusinessSettings | admin/seller + CSRF | Sí (S441) | `sales.confirm:<userId>` | R15 / C30 / S195 `[V-código]` | Replay por fingerprint; commit ambiguo → `500` |
| GET `/api/sales/:id/ticket` | `getTicket` | `saleCancellationService.getById` | Sale | admin / seller propietario | No | No aplica | R16 / C76 / S75 `[V-código]` | PDF desde snapshots; impresora física no probada |
| GET `/api/sales/:id` | `getById` | `saleCancellationService.getById` | Sale | admin / seller propietario (`assertPermission` S64-79) | No | No aplica | R17 / C39 / S75 `[V-código]` | Conflicto con `01-requisitos.md:15` |
| PATCH `/api/sales/:id/cancel` | `cancel` | `saleCancellationService.cancel` | Sale, StockMovement | admin / seller propietario + CSRF | Sí (S153) | **No** (explícito) | R18 / C49 / S83 `[V-código]` | Segunda cancelación → `409` |

**Operación ausente:** `GET /api/sales` (`reference/03-contratos-api.md:29`, `openspec/specs/ventas-cancelaciones/spec.md:274`, `openspec/changes/archive/2026-11-26-06-ventas/design.md:43`). No registrada en `src/routes/sale.routes.js:14-18` ni publicada en `src/docs/openapi.js:1752-1802`.

### Pedidos de reposición (`authorize('admin')` R17)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| GET `/api/purchase-orders/suggestions` | `getSuggestions` | `getSuggestions` | PurchaseOrder, Supplier, Product | admin | No | No aplica | R19 / C25 / S148 `[V-código]` | — |
| POST `/api/purchase-orders` | `create` | `create` | PurchaseOrder, Counter, Supplier, Product | admin + CSRF | Sí (S513) | No aplica | R20 / C31 / S501 `[V-código]` | Numeración separada de ventas |
| GET `/api/purchase-orders` | `list` | `list` | PurchaseOrder | admin | No | No aplica | R21 / C37 / S607 `[V-código]` | — |
| GET `/api/purchase-orders/:id` | `getById` | `getById` | PurchaseOrder | admin | No | No aplica | R22 / C43 / S620 `[V-código]` | — |
| PATCH `/api/purchase-orders/:id/confirm` | `confirm` | `confirm` | PurchaseOrder, Counter | admin + CSRF | Sí (S552) | No aplica | R23 / C56 / S547 `[V-código]` | Sin stock; guarda `pending` |
| POST `/api/purchase-orders/:id/receipts` | `receive` | `receive` | PurchaseOrder, Product, StockMovement, IdempotencyRecord | admin + CSRF | Sí (S881) | `purchaseOrders.receipt:<userId>` (S33) | R24 / C64 / S733 `[V-código]` | Límite BSON 12 MiB sin contraste empírico |
| PATCH `/api/purchase-orders/:id/close` | `close` | `close` | PurchaseOrder | admin + CSRF | Sí (S915) | No aplica | R25 / C76 / S905 `[V-código]` | `closureOutcome` derivado |
| PATCH `/api/purchase-orders/:id/cancel` | `cancel` | `cancel` | PurchaseOrder | admin + CSRF | Sí (S963) | No aplica | R26 / C83 / S956 `[V-código]` | Solo sin recepciones |
| PATCH `/api/purchase-orders/:id` | `update` | `update` | PurchaseOrder, Supplier, Product | admin + CSRF | Sí (S636) | No aplica | R27 / C50 / S628 `[V-código]` | Solo `draft`/`pending` |

### Reportes (`authorize('admin')` R17)

| Ruta | Controlador | Servicio | Modelo | Autorización | TX | Idempotencia | Evidencia | Reserva |
|---|---|---|---|---|---|---|---|---|
| GET `/api/reports/sales` | `getSalesReport` | `reportSalesService.getSalesReport` | Sale | admin | No | No aplica | R19 / C21 / S97 `[V-código]` | Sin filtros `sellerId`/`paymentMethod` |
| GET `/api/reports/top-products` | `getTopProductsReport` | `reportTopProductsService.getTopProductsReport` | Sale | admin | No | No aplica | R20 / C27 / S86 `[V-código]` | No consulta `Product` |
| GET `/api/reports/low-stock` | `getLowStockReport` | `reportLowStockService.getLowStockReport` | Product, PurchaseOrder | admin | No | No aplica | R21 / C33 / S134 `[V-código]` | Sin fotografía transaccional |

### Reglas de inventario y relaciones

- Saldos negativos permitidos, movimientos inmutables y compensación explícita (`inventoryService.js:277-340`) `[V-código]`.
- Faltante = `minimo - stock`, considerando negativos; pendiente de recibir no se cuenta como disponible (`reportLowStockService.js:134`) `[V-código]`; `[E-histórica]` en `09-reportes`.
- Confirmación de venta descuenta stock con movimiento `sale` en la misma sesión; recepción de pedido incrementa con `purchaseOrderReceipt`; cancelación repone con `saleCancellation` `[V-código]` + `[E-histórica]`.
- Snapshot comercial congelado al confirmar (`BusinessSettings.getSnapshot`) y PDF de ticket construido desde snapshots `[V-código]`.
- Baja de categoría fail-closed con productos activos y baja de producto bloqueada por pedidos `pending` `[V-código]`; `[E-histórica]` en `04/08`.

---

## 3. Auditoría de seguridad (T5)

| Ítem | Evidencia | Estado |
|---|---|---|
| Cookies `HttpOnly`, `Path=/api`, `SameSite=Lax`, `Secure` en producción, 8 h | `src/controllers/auth.controller.js:7-30`; `tests/integration/authFlows.test.js:123-135` | `[V-código]` + `[E-histórica]`; HTTPS real `[NO probado]` |
| JWT HS256, `sub/jti/role/iat/exp`, `algorithms:['HS256']` | `src/services/token.service.js:5,15-42` | `[V-código]` + `[E-histórica]` |
| Sesiones revocables por `jti`, revocación total | `src/services/session.service.js:2-36`; `tests/integration/revocation.test.js` | `[V-código]` + `[E-histórica]`; Atlas real `[NO probado]` en D30 |
| CSRF doble envío firmado, TTL 8 h, `timingSafeEqual`, GET exento | `src/services/csrf.service.js:4-56`; `src/middlewares/csrf.js:3-24`; ADR-001 | `[V-código]` + `[E-histórica]`; dominio cruzado `[NO probado]` |
| CORS orígenes exactos, `credentials`, sin `*`, obligatorio en producción | `src/app.js:84-100`; `src/config/env.js:188-191` | `[V-código]` + `[E-histórica]` |
| Rate limit global 300/15 min y login 5/15 min | `src/app.js:105-122`; `src/middlewares/loginLimiter.js:7-25`; `src/config/env.js:194-217` | `[V-código]` + `[P-D30]`; multi-instancia `[NO probado]` |
| Helmet, CSP relajada solo en `/api/docs`, `x-powered-by` desactivado | `src/app.js:78,124-128` | `[V-código]` + `[E-histórica]` |
| 404 centralizado y error global con sobre uniforme | `src/middlewares/notFound.js:1`; `src/middlewares/errorHandler.js:43-83`; `src/app.js:266-267` | `[V-código]` + `[E-histórica]` |
| Logging estructurado y redacción de secretos | `src/config/logger.js:3-35`; `src/middlewares/requestLogger.js:1-27`; `src/middlewares/errorHandler.js:67-81` | `[V-código]` + `[E-histórica]`; fuga vía query/stack `[NO probado]` |
| Fail-fast de entorno y seed admin idempotente | `src/config/env.js:161-263`; `src/server.js:14-20`; `scripts/seedAdmin.js:15-77` | `[V-código]` + `[E-histórica]` |

### Pruebas focales ejecutadas en D30

1. `createApp({ trustProxy: false })` y `createApp({ trustProxy: true })`, una petición `GET /api/health` cada una, servidor efímero en `127.0.0.1`, sin MongoDB:
   - `TRUST_PROXY=false STATUS=200`, `TRUST_PROXY=true STATUS=200`.
   - express-rate-limit v8 registró `ERR_ERL_PERMISSIVE_TRUST_PROXY` en stderr; **no produjo 500**. `getValidations` envuelve cada validación y captura el error (`node_modules/express-rate-limit/dist/index.mjs:678-692`).
2. `rateLimitMax=1`, `trustProxy=true`, dos peticiones `GET /api/health` por caso:
   - `X-Forwarded-For` distintos (`203.0.113.10`, `203.0.113.11`) → `200`, `200`.
   - Mismo `X-Forwarded-For` (`203.0.113.20`) → `200`, `429`.

**Conclusión:** con `TRUST_PROXY=true` el cliente controla `req.ip` mediante `X-Forwarded-For` y obtiene contadores independientes: evasión del limitador global y del de login. El valor por defecto `false` (`src/config/env.js:259`) no tiene ese problema. La corrección (aceptar solo saltos numéricos o CIDR confiables en `parseBoolean`/`loadEnv`, propagar el número a `app.set('trust proxy', n)`, actualizar README/`.env.example`/ADR y añadir prueba de dos XFF) **requiere modificar código/config y no está autorizada en D30**: queda pendiente de autorización separada.

**Corrección de un hallazgo previo:** la hipótesis de un `500` en `/api` con `TRUST_PROXY=true` fue descartada por la prueba focal 1. No se modificó código ni dependencias.

### Hallazgo de contrato T11 (no corregible en D30)

`src/docs/openapi.js:29` define `sessionAndCsrfSecurity = [{sessionCookie: []}, {csrfToken: []}]` (OR) en ~30 operaciones, mientras el runtime exige sesión **y** token (AND). `tests/unit/openapiContracts.test.js:20-22` aplana claves y no detecta la diferencia. `src/docs/openapi.js` no se modifica en D30.

Además, `/api/docs` y `/api/docs.json` están montados (`src/app.js:125,130`) pero no figuran como `paths` OpenAPI. No hay obligación contractual explícita de auto-documentarlos (`reference/03-contratos-api.md:7-43`; ADR-015 en `reference/07-registro-de-decisiones.md:21`). Decisión de alcance propuesta para T2 con autorización posterior; no se añaden por iniciativa propia.

---

## 4. T9 — funcionalidades no acordadas

1. **No hay endpoints nuevos injustificados.** Las 52 operaciones se corresponden con los módulos 01–09 más health (ADR-014) y documentación (ADR-015). Las rutas `/api/__test__/error` y `/api/__test__/conflict` solo existen con `includeTestRoutes=true` (`src/app.js:253-264`), no en producción.
2. **No hay roles nuevos.** Solo `admin` y `seller`, según `src/middlewares/authorize.js` y los routers.
3. **Discrepancia funcional 1:** falta `GET /api/sales`, exigido en `reference/03-contratos-api.md:29`, `openspec/specs/ventas-cancelaciones/spec.md:274` y el design archivado de 06. Impide el listado de ventas.
4. **Discrepancia funcional 2:** `reference/01-requisitos.md:15` dice que el vendedor consulta todas las ventas; `src/services/saleCancellationService.js:64-79` limita a las propias, coherente con `reference/07-registro-de-decisiones.md:141,184` (D9/D16) y con `openspec/changes/07-tickets/design.md:18`. Resolución de prioridad pendiente de decisión formal; D30 no la reinterpreta.
5. **Residuo documental:** `reference/02-arquitectura.md:20` menciona `422`, excluido por ADR-008 (`reference/07-registro-de-decisiones.md:14`); el handler conserva el mapeo pero no se encontró endpoint que lo emita.
6. **Diferencias de Git preexistentes:** 24 `M`, 20 `D` y 168 `??` son el estado heredado verificado contra el manifiesto D29; solo difería `openspec/specs/reportes/spec.md` por el cambio autorizado de D29. No se ejecutó `git add`, `commit`, `restore`, `reset`, `stash` ni `clean`.

---

## 5. Decisiones de marcado D30

| Tarea | Decisión | Motivo |
|---|---|---|
| T1 Auditar rutas/modelos/permisos/reglas/TX/idempotencia | **Sin marcar** | Auditoría realizada, pero hay discrepancias funcionales reales (`GET /api/sales`, permiso seller). La consigna prohíbe marcarla en ese caso. |
| T3 README, `.env.example`, seed y despliegue futuro | **Marcada** | README actualizado con estado vigente, Node ≥22.12, scripts, seed, variables, despliegue futuro y 10 flags; `.env.example` intacto por estar completo y correcto; seed auditado. |
| T5 Revisar seguridad | **Sin marcar** | Revisión completada, pero hay un riesgo real de evasión de rate limit con `TRUST_PROXY=true` que exige corrección separada autorizada. |
| T9 Ninguna funcionalidad nueva no acordada | **Sin marcar** | Existen discrepancias funcionales preexistentes contra contrato/spec base; no se resolvieron en D30. |
| T11 Swagger, README y `.env.example` | **Sin marcar** | Swagger no se modificó (prohibido en D30) y persisten OR/AND de seguridad y paths de documentación ausentes. |

**Resultado real: 1/15.** No se marcaron T2, T4, T6, T7, T8, T10, T12, T13, T14 ni T15.

---

## 6. Límites y reservas

- No se ejecutó la regresión general. Última registrada: D9, 1066/1066, `EXIT 0` (`reference/07-registro-de-decisiones.md:450`).
- No se ejecutaron instalación limpia, suites completas ni pruebas de infraestructura en producción.
- No se verificaron dominios registrables distintos, HTTPS real con `Secure`, topologías con múltiples instancias ni bases Atlas en D30.
- No se modificaron `src/`, `tests/`, OpenAPI, specs normativas, proposal/design, changes archivados, Tickets, ADR, `reference/07`, `package.json` ni lockfiles.
- No se instalaron dependencias, no se archivaron changes, no se cerró la prueba física de impresora y no se expusieron secretos.
- El respaldo D30 se preserva; no se borró ningún respaldo previo.
