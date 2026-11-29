# Diseño: Dashboard individual del vendedor

## Contexto

`frontend/js/pages/dashboard.js` decide entre admin y seller, pero siempre obtiene el listado de `GET /api/sales`. El admin completa sus cifras con `GET /api/reports/sales`; el seller reutiliza ese mismo `summary` esperado sobre una respuesta que no lo contiene. El listado `GET /api/sales` hace `countDocuments({})` y `find({})`, y D32 fijó que el seller ve todas las ventas. El usuario aprobó superar esa parte de D32 para impedir exposición entre vendedores; el resto de D32 (envelope, proyección, orden, paginación, sin CSRF) se conserva.

`Sale.sellerId` es `ObjectId`, requerido e indexado junto a `createdAt`; `status` solo admite `confirmed` y `cancelled`; `totalCents` es el importe persistido. No hay que escribir ni recalcular ventas. No se agrega dependencia ni variable de entorno: la zona del negocio es `America/Argentina/Buenos_Aires`, fija por requisito.

## Decisiones

1. **Contrato nuevo:** `GET /api/sales/mine`, declarado en `src/routes/sale.routes.js` antes de `/:id`, con la autenticación y el `authorize('admin', 'seller')` heredados del router y una restricción adicional de rol `seller` solo para esta ruta. No registra CSRF porque es lectura. Un admin recibe `403 FORBIDDEN`; el admin seguirá usando `GET /api/reports/sales`.
2. **Identidad:** el controlador toma `req.user.id` / `req.user.role` de la sesión verificada y nunca lee `req.query`, `req.params` ni encabezados para identificar al vendedor. El validador nuevo rechaza cualquier query parameter con `400 VALIDATION_ERROR`, de modo que ni `sellerId` ni rangos manipulados puedan alterar el filtro.
3. **Respuesta:** `{ summary: { salesCount, revenueCents, from, to, timezone }, items: [...] }`. `summary` usa los nombres ya consumidos por el Dashboard admin (`salesCount`, `revenueCents`) y añade los límites calculados para transparencia. `items` es una proyección pública idéntica a la de D32, incluido `cancellation` cuando exista. Se reexporta `toPublicSale` desde `saleListingService.js` para no duplicar la allowlist; no se expone `confirmation`.
4. **Lectura única:** `sellerDashboardService` ejecuta una sola `aggregate` con `$match` por `sellerId` y dos `$facet`: `summary` filtra `status: 'confirmed'` y `createdAt` dentro del día; `items` ordena `createdAt DESC, _id DESC` y limita a 5 sin filtrar por día ni por estado. Así las canceladas aparecen en el historial pero no en importes. El resulto se valida: enteros seguros no negativos y arreglo; cualquier anomalía produce `500 INTERNAL_ERROR` sin exponer datos parciales.
5. **Día ART:** un resolver puro calcula los límites con `Intl.DateTimeFormat` en `America/Argentina/Buenos_Aires`. Obtiene la fecha local del instante actual, deriva el desplazamiento respecto de UTC y devuelve `[inicio, siguienteInicio)` en milisegundos UTC; el `$match` usa `$gte` / `$lt`. El navegador no participa. Argentina no observa horario de verano desde 2009, pero el cálculo deriva el offset en lugar de fijar `-03:00` a mano; para el cambio de día se usa la fecha local siguiente, de modo que el algoritmo siga siendo correcto si la zona cambiara.
6. **Listado D32 acotado:** `saleListingService.list` recibe el `viewer` (`{ id, role }`) desde el controlador. Si `role === 'seller'`, agrega `{ sellerId: viewer.id }` a `countDocuments` y `find`; si es `admin`, mantiene `{}`. Se rechaza internamente un seller sin `id`. El validador sigue aceptando solo `page` y `limit`, sin filtros de vendedor ni período.
7. **Frontend:** `salesService.mine()` apunta a `/sales/mine`. En `dashboard.js`, la rama seller usa una sola llamada a `mine()` para el listado y el resumen; la rama admin mantiene `reportService.sales(...)` y `salesService.list(...)` sin cambiar cálculos. Los rótulos y subtítulos cambian solo para seller: «Mis ventas de hoy», «Mi facturación de hoy», «Mis últimas ventas», con cero y `emptyState` cuando no haya ventas. Las tarjetas de stock y catálogo no se tocan.
8. **Documentación:** OpenAPI pasa de 53 a 54 operaciones y de 40 a 41 paths; `GET /api/sales` describe el filtro por rol y `GET /api/sales/mine` documenta 403, 400, envelope y ausencia de parámetros. README registra el contrato. `reference/07-registro-de-decisiones.md` incorpora ADR-038: supera **únicamente** la frase «puede consultar todas las ventas» de `reference/01-requisitos.md:15` y el «sin filtrado por sellerId» de D32; conserva detalle, ticket, cancelación, D9/D16 y el resto de ADR-001–ADR-037. `.env.example` no necesita cambios porque no hay configuración nueva.

## Alternativas descartadas

- Filtrar en el navegador: descargaría ventas ajenas y no puede calcular facturación diaria con exactitud.
- Reutilizar `GET /api/reports/sales`: es solo admin, usa período UTC y no filtra por vendedor; habilitarlo para seller ampliaría reportes generales.
- Agregar `sellerId` a `GET /api/sales`: permitiría manipular el parámetro y dependería de que el frontend envíe la identidad correcta.
- Consultas separadas de resumen y listado: dos lecturas podrían observar estados distintos; el `$facet` mantiene una única instantánea.

## Riesgos y mitigación

- **Contrato existente:** la página `/sales` del seller verá menos filas; se actualizan pruebas y documentación como cambio `BREAKING` parcial.
- **Zona horaria:** se prueban los instantes inmediatamente anterior y exactamente inicial del día ART; no se usa `toISOString()` del navegador para el resumen.
- **Datos inválidos:** el servicio valida tipos y enteros antes de responder, evitando `$0,00` silencioso por un campo ausente.
- **Regresión:** se ejecutan las suites focales de listado, Dashboard, contratos OpenAPI y luego `npm test` completo; se informan comandos, resultados y limitaciones reales.

## Corrección posterior a la verificación (2026-11-29)

La prueba en navegador con el vendedor Cosme Fulanito mostró tres ventas en `GET /api/sales` y cero en `GET /api/sales/mine`. La causa fue una diferencia de casteo: `saleListingService` usa `find()`/`countDocuments()`, donde Mongoose aplica el esquema y convierte el string de la sesión a `ObjectId`, mientras que `sellerDashboardService` usaba `aggregate()` con `$match: { sellerId: userId }` y MongoDB **no** castea el filtro de una agregación. Consulta de solo lectura sobre la base `test`: para `S-000000000006` (`sellerId` BSON `ObjectId`, `createdAt` `2026-11-29T03:21:05.813Z`), `find` con string dio 0 y con `ObjectId` dio 3; `aggregate` con string dio 0 y con `ObjectId` dio 3.

9. **Casteo explícito:** `sellerObjectId()` valida el `req.user.id` con `/^[0-9a-fA-F]{24}$/` y `mongoose.Types.ObjectId.isValid()` y construye un `new mongoose.Types.ObjectId(...)` antes del `$match`. El `$facet`, `$sort`, `$limit` y los límites ART no cambian; se mantiene una sola agregación. Una identidad inválida falla con `500 INTERNAL_ERROR` sin consultar.
10. **Formato horario:** `frontend/js/core/format.js` usa `Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hourCycle: 'h23', ... })`. El `toLocaleString('es-AR')` anterior mostraba la medianoche como `12:21:05` sin AM/PM; con la corrección el mismo instante se muestra `29/11/2026, 00:21:05`. No se modifica ninguna venta ni su `createdAt`.

## Open questions

Ninguna. El usuario ya resolvió el alcance de API (restringir también `GET /api/sales`) y el encuadre OpenSpec (change `12-dashboard-seller`).
