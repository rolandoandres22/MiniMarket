# Guía breve de defensa oral — MiniMarket API

Documento de apoyo para explicar el proyecto en una defensa académica. No modifica contratos ni código; resume lo que ya está implementado y verificado. Estado al cierre de D35: `10-entrega` 13/15, `07-tickets` 31/32, ocho changes archivados y ocho specs base válidas.

## 1. Objetivo

MiniMarket API es una API REST para gestionar una sucursal de minimercado: usuarios, catálogos, productos, inventario, ventas, pedidos de reposición, reportes y tickets PDF. No incluye frontend, facturación electrónica ARCA ni pagos externos. Está pensada para que un futuro frontend consuma los endpoints.

## 2. Arquitectura

- **Stack:** JavaScript ESM, Node.js >= 22.12, Express 5, MongoDB Atlas y Mongoose.
- **`src/app.js`** exporta `createApp(options)`: arma Express sin escuchar ni conectar. Permite inyectar modelos, servicios, logger y rutas de prueba.
- **`src/server.js`** carga `.env`, valida configuración, conecta MongoDB, escucha y cierra de forma ordenada con `SIGINT`/`SIGTERM`.
- **Capas:** `routes/` define URLs y permisos; `controllers/` traduce HTTP; `services/` concentra reglas de negocio; `models/` define esquemas e índices. `validators/`, `middlewares/`, `utils/` y `config/` dan soporte.
- **Infraestructura transversal:** Pino con redacción de secretos, Helmet, CORS de orígenes explícitos, limitadores global y de login, `requestId`, middleware 404 y manejador global de errores.
- **Seed:** `scripts/seedAdmin.js` crea el primer administrador de forma manual e idempotente; no hay registro público.

## 3. Autenticación, roles, cookies y CSRF

- Hay dos roles: `admin` y `seller`. El JWT HS256 viaja solo en la cookie HTTPOnly `minimarket_session`, con `Path=/api`, `SameSite=Lax` y `Secure` en producción; dura 8 horas.
- Cada sesión queda persistida con `jti`, fecha de expiración y revocación. Logout, cambio de rol, baja y cambio de contraseña revocan sesiones dentro de la misma transacción. El rol efectivo se lee de MongoDB.
- La defensa CSRF es de doble envío: cookie legible `XSRF-TOKEN` más cabecera `X-CSRF-Token`, con firma HMAC vinculada al `jti`. CORS y `SameSite` complementan, pero no reemplazan el token.
- Desde D31, las **28 mutaciones protegidas** exigen cookie **y** CSRF en el mismo objeto de seguridad (AND). Los `GET` y el login no exigen CSRF.
- `TRUST_PROXY=false` por defecto; solo se aceptan IP/CIDR explícitas. `TRUST_PROXY=true` se rechaza porque permitiría suplantar la IP del cliente.
- Swagger UI no conserva automáticamente la cookie ni envía la cabecera CSRF: el frontend real debe hacerlo.

## 4. Dominio principal

- **Catálogos y productos:** categorías y proveedores con baja lógica, nombres normalizados y CUIT validado. Productos con precios en centavos, modos `CALCULATED`/`MANUAL`, `expectedVersion`, barcode normalizado y relaciones que se conservan aunque se desactiven. El precio calculado usa aritmética exacta y redondeo half-up una sola vez.
- **Inventario:** el saldo se modifica solo mediante movimientos auditables (`StockMovement`). Entradas y ajustes usan `Idempotency-Key`; hay historial paginado y revisiones técnicas ocultas. Se permiten saldos negativos cuando la operación de venta lo acepta explícitamente.
- **Ventas:** preview sin escrituras, token firmado con vigencia de 10 minutos, confirmación idempotente con contador `S-…`, snapshot del comercio y de productos, movimientos de stock en la misma transacción. La cancelación compensa con `saleCancellation` y respeta permisos por rol. `GET /api/sales` lista todas las ventas para admin y seller; detalle, ticket y cancelación de ventas ajenas siguen restringidos al admin.
- **Pedidos:** operaciones de admin, con borradores, confirmación, recepciones parciales o excedentes, cierre y cancelación. La sugerencia usa `faltante = max(0, minStock - stock)` y muestra lo pendiente aparte, sin descontarlo del stock disponible. Las recepciones son idempotentes y generan movimientos `purchaseOrderReceipt`.
- **Reportes:** ventas, ranking de productos y stock bajo; consultas de solo lectura para admin, sin exponer campos técnicos ni recalcular ventas históricas.
- **Tickets:** PDF de 58 mm generado en memoria desde los snapshots congelados de la venta; sin ARCA ni datos fiscales. La impresora física Global TP-POS58-USB sigue pendiente de prueba.

## 5. Transacciones e idempotencia

- Las mutaciones críticas usan sesiones de Mongoose y `withTransaction`, con reintento completo ante `TransientTransactionError`. Si una escritura de control falla, la operación se aborta: no se aceptan efectos parciales.
- La idempotencia se apoya en `IdempotencyRecord` con índice único por `scope + key`, huella canónica del DTO y sin expiración. Misma clave y misma carga devuelven la respuesta original; misma clave con carga distinta da `409 CONFLICT`.
- Las claves receptoras de stock (entradas, ajustes, confirmación de venta y recepciones) son independientes y no se reutilizan entre operaciones.
- Los puertos de integración usan tri-estado y fail-closed: si no hay adaptador seguro, bloquean la mutación en vez de asumir que no hay productos o pedidos pendientes.

## 6. OpenAPI y pruebas

- `/api/docs.json` publica OpenAPI 3.0.3 con **53 operaciones en 40 paths**; `/api/docs` sirve Swagger UI. Incluye requests, respuestas, errores ADR-008 (`400/401/403/404/409/429/500`, sin `422`) y seguridad por operación.
- D31 corrigió la seguridad de mutaciones a AND y la configuración de proxy; D32 agregó `GET /api/sales` con el esquema `SaleList` y la frontera de permisos seller.
- Pruebas con `node:test`, `node:assert/strict` y Supertest. `npm test` usa `--test-concurrency=1` porque las suites comparten la conexión global de Mongoose.
- Evidencia vigente: instalación limpia `npm ci` EXIT 0; regresión D34 **814 pruebas, 788 aprobadas, 0 fallidas, 26 omitidas, EXIT 0**; suite corregida de productos 11/11. Las 26 omisiones requieren `MONGODB_URI` o flags opt-in y no se declaran aprobadas.

## 7. Decisiones técnicas para destacar

- Importes en ARS con dos decimales; internamente se guardan centavos enteros.
- Errores uniformes con sobre `{ error: { code, message, details: [] } }`.
- `bcryptjs` con costo 10 y validadores propios, sin dependencias extras.
- Helmet estricto; CSP relajada solo en Swagger UI.
- Rate limits configurables; contador de login en memoria, documentado como limitación.
- No se versionan credenciales: `.env.example` solo contiene placeholders y los flags opt-in nunca entran en la aplicación.
- Prioridad de fuentes: requisitos y reglas aprobadas, luego contratos, luego specs; las desviaciones se registran, no se resuelven cambiando contratos.

## 8. Limitaciones reales y no demostrado

- No se completó arranque real de `src/server.js` con MongoDB aislada: el host de `.env.example` es de ejemplo y no hay `mongod`, `mongosh`, Docker ni URI de prueba segura. Por eso T7 y T10 siguen pendientes y Entrega no se archivó.
- No se ejecutaron en la ronda final las suites opt-in que escriben en Atlas, las dos integraciones HTTP omitidas por falta de URI ni concurrencia natural adicional. Las ejecuciones históricas se presentan como antecedentes fechados.
- No se probó HTTPS real, despliegue multi-instancia, comportamiento visual del navegador ni impresión física. `07-tickets` queda 31/32.
- Commit ambiguo real, `WriteConflict` natural agotado y fallos de compensación se cubren con inyección controlada, no como reproducción natural.
- ADR-002 sigue parcial para revisión de precio y `revisionToken`; `R10.3` de inventario continúa parcial.

## 9. Guion breve de presentación

1. «Es una API REST para una sucursal; el objetivo es gestionar catálogos, stock, ventas, pedidos y reportes sin frontend propio».
2. «El código está separado en rutas, controladores, servicios y modelos; `createApp` permite probar sin base y `server.js` hace arranque y cierre ordenado».
3. «La seguridad combina JWT en cookie HTTPOnly, sesiones revocables, CSRF de doble envío, roles, Helmet y rate limits; desde D31 cookie y CSRF son AND en mutaciones».
4. «Las operaciones críticas son transaccionales e idempotentes; los snapshots históricos no se recalculan».
5. «Swagger documenta 53 operaciones y errores uniformes; la regresión vigente pasó 788 de 814 con 26 omisiones declaradas».
6. «Lo que falta no se oculta: arranque con MongoDB aislada, integraciones opt-in finales e impresión física; por eso Entrega queda 13/15 y no se archiva».
