# Diseño: Reportes comerciales

## I0 — estado y alcance

Ronda **I0, documental** (2026-11-23): se congelan decisiones y contratos para auditoría. **No** se implementan endpoints, servicios, agregaciones, modelos, índices ni pruebas; **no** se marca ninguna de las 14 casillas; **no** se archiva ningún módulo ni se inicia 10-entrega. `09-reportes` permanece **0/14** y lo aquí descrito está **especificado, no verificado funcionalmente**.

## Fuentes y tareas canónicas

Fuentes de verdad: `AGENTS.md`, `reference/01-requisitos.md:15,28`, `reference/02-arquitectura.md:17,20`, `reference/03-contratos-api.md:40-42`, `reference/04-datos-y-reglas.md:18-23`, `reference/05-criterios-aceptacion.md:6,17`, `reference/06-plan.md:15`, `reference/07-registro-de-decisiones.md` (ADR-001, ADR-003, ADR-008, ADR-012, ADR-016, ADR-023, ADR-028, ADR-034 y sección I0), además de `modules/09-reportes.md` y los cuatro artefactos de este cambio.

Las 14 tareas canónicas son las de `tasks.md` (8 de implementación + 6 de validación SDD). En este diseño se denominan `T1`…`T14` solo para la matriz de incrementos; no se reescriben, no se fusionan y no se agregan casillas.

## Decisiones congeladas

| ID | Tema | Registro completo |
|---|---|---|
| P09-00 | Dependencia de 08 con cierre técnico local, sin archivar | `reference/07-registro-de-decisiones.md`, sección I0 |
| P09-01 | `/sales`: días UTC, resumen del período, `salesCount`, `revenueCents` | ídem |
| P09-02 | Sin filtros `sellerId` ni `paymentMethod` en I1 | ídem |
| P09-03 | `status: 'confirmed'`; canceladas fuera de ingresos, cantidades y ranking | ídem |
| P09-04 | ISO 8601 con zona, UTC, `createdAt`, `[from, to)`, `from < to`, día UTC | ídem |
| P09-05 | Tope de 366 días (limitación técnica, no requisito original) | ídem |
| P09-06 | `/top-products`: unidades desc, `productId` asc, paginación 10/100, snapshots | ídem |
| P09-07 | Neto global desde `totalCents`; ranking con importe bruto por líneas, sin prorrateo | ídem |
| P09-08 | `/low-stock`: activos, faltante, pendiente aparte, solo pedidos `pending` | ídem |

La corrección de trazabilidad (un identificador por cuestión; `P09-07` ya no designa stock bajo) está registrada en la misma sección.

## Arquitectura y límites

- Node.js + JavaScript ESM + Express + Mongoose; capas `routes` → `controllers` → `services` → `models`, con validación en `validators` y middlewares de `auth`/roles/errores.
- Únicamente los tres `GET` de `03:40-42`. No se crean `GET /api/sales`, variantes propietarias ni reportes adicionales.
- Router de reportes con `requireAuth` + `authorize('admin')` en el propio router, igual que `users` y `purchase-orders`. `seller` → `403 FORBIDDEN` sin cuerpo de datos; anónimo o sesión revocada → `401 UNAUTHORIZED`.
- Los `GET` autenticados por cookie están **exentos de CSRF** (ADR-001). Aplica el rate limit global de `/api` → `429 RATE_LIMITED` (ADR-012).
- **Solo lectura:** `find`/`lean`/`aggregate` de solo lectura y funciones puras. Prohibido `$out`, `$merge`, transacciones, `Idempotency-Key`, contadores, escrituras en `Product`/`Sale`/`PurchaseOrder` y cualquier movimiento de stock. No se confía en parámetros del cliente para cálculos monetarios.
- Errores ADR-008: sobre `{ error: { code, message, details: [] } }`; solo `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED` y `500 INTERNAL_ERROR`. **Sin `422`** y sin trazas, credenciales, cookies, tokens ni secretos en logs o respuestas.
- ADR-023: las verificaciones con MongoDB real quedan detrás de flags opt-in; en I0 no se ejecuta ninguna.

## Contratos HTTP

### Común a los tres endpoints

- Parámetros **desconocidos o repetidos** → `400 VALIDATION_ERROR` con un `details[]` por campo; sin conversión silenciosa ni defaults para valores inválidos. Notación exponencial y valores no seguros se rechazan en `page`/`limit`.
- Paginación ADR-028: envelope `{ items, page, limit, total, totalPages }`, `page=1`, `limit` entero `1..100` con default `20`, salvo `/top-products` (default `10`). `totalPages = ceil(total / limit)` y `0` cuando `total = 0`. `total` se calcula con el mismo filtro que `items` y **no** depende de la página.
- Fechas de período (cuando apliquen): `from` y `to` obligatorios como parámetros ISO 8601 con zona explícita; normalización a UTC; `from < to` estricto; intervalo semicerrado `[from, to)`; diferencia máxima de `366 * 24 * 60 * 60 * 1000` ms, comparada en milisegundos exactos. Fuera de esos límites → `400 VALIDATION_ERROR`.
- Orden estable: criterios explícitos y desempate determinista; repetir la consulta sin cambios no altera la paginación. No se promete paginación congelada ante inserciones concurrentes.
- Valores nulos: no se exponen campos opcionales del catálogo en estos reportes; los importes, conteos y cantidades son enteros y usan `0` cuando corresponde; las fechas siempre se devuelven como ISO 8601 con zona. Un error de dato interno se traduce a `500 INTERNAL_ERROR` (fail-closed), nunca a `null` ni a un cálculo parcial.

### `GET /api/reports/sales`

- **Entrada:** `from` (requerido, ISO 8601 con zona), `to` (requerido, ISO 8601 con zona), `page` (opcional, entero positivo, default `1`), `limit` (opcional, `1..100`, default `20`). Sin otros parámetros (P09-02).
- **Fuente y filtro:** `Sale` con `status: 'confirmed'` y `createdAt` en `[from, to)`. Ningún filtro por `sellerId` ni `paymentMethod`.
- **Respuesta:** `{ summary: { from, to, salesCount, revenueCents }, items: [{ date, salesCount, revenueCents }], page, limit, total, totalPages }`.
- **Métricas:** `salesCount` = cantidad de ventas confirmadas; `revenueCents` = `sum(Sale.totalCents)` (neto de descuento, centavos enteros). `summary` cubre **todo el período** y es independiente de `page`/`limit`; `items` es la lista de días paginada y `total` cuenta los días. `date` es el día UTC en formato `YYYY-MM-DD`.
- **Agregación prevista:** `$match` por estado y rango → `$group` por día UTC → `$sum` de `1` y de `totalCents` → `$sort` por `date` ascendente → `$skip`/`$limit` para `items`; el resumen se calcula sobre el mismo `$match` sin paginar.
- **Orden:** `date` ascendente, sin desempate adicional (un día es una sola fila).
- **Errores/permisos:** `400/401/403/429/500` según la tabla común; admin autorizado, seller `403`, GET sin CSRF; cero escrituras.

### `GET /api/reports/top-products`

- **Entrada:** `from` y `to` opcionales pero **indivisibles** (si se aporta uno se exigen ambos, con las mismas reglas y tope de 366 días); sin ellos no hay filtro de fecha. `page` (default `1`) y `limit` (default `10`, máx `100`, P09-06). Sin filtros adicionales.
- **Fuente y filtro:** `Sale` con `status: 'confirmed'` y, si se aporta rango, `createdAt` en `[from, to)`. `Sale.items` se usa como **snapshot histórico**; no se consulta `Product` para nombre ni barcode (sin `$lookup`).
- **Respuesta:** `{ items: [{ productId, name, barcode, unitsSold, grossLineAmountCents }], page, limit, total, totalPages }`.
- **Métricas:** `unitsSold = sum(items.quantity)`; `grossLineAmountCents = sum(items.subtotalCents)`, denominado explícitamente **importe bruto por líneas**. Es un importe de líneas históricas, **no** un ingreso neto por producto: no se presenta como tal y no se prorratea `discount.amountCents` (P09-07). El ingreso neto global solo existe en `/sales` y proviene de `Sale.totalCents`.
- **Agregación prevista:** `$match` → `$unwind '$items'` → `$group` por `items.productId`, conservando `name`/`barcode` del snapshot → `$sum` de `quantity` y `subtotalCents` → `$sort` por `unitsSold` descendente y `productId` ascendente → `$skip`/`$limit`. `total` = cantidad de productos distintos del ranking con el mismo filtro.
- **Orden y nulos:** `unitsSold DESC`, desempate `productId ASC`. Productos históricos dados de baja o renombrados siguen visibles con los valores del snapshot; `name`/`barcode` son required en el esquema embebido, por lo que no se emiten `null`.
- **Errores/permisos:** tabla común; admin, seller `403`, GET sin CSRF, cero escrituras.

#### Precisión técnica implementada en I2: snapshot representativo

P09-06 fija la fuente (`Sale.items`) y el orden del ranking, pero no especifica qué snapshot mostrar cuando un mismo `productId` cambia de nombre o barcode entre ventas. Durante I2 se adoptó una **precisión técnica**, no un contrato comercial nuevo: un `$sort` previo al `$group` por `createdAt: 1`, `_id: 1`, `lineIndex: 1` y `$last` para conservar el snapshot de la línea más reciente del conjunto consultado, desempatado por identificador de venta y posición de línea. `unitsSold` y `grossLineAmountCents` siguen sumando **todas** las líneas del grupo; no se consulta `Product`, no se reescriben nombres históricos y no se agregan campos. Fuera del rango consultado, ese snapshot puede diferir del ranking histórico sin fecha, de forma determinista. Registrado como interpretación en `reference/07-registro-de-decisiones.md`, sin crear ADR ni nuevo `P09-*`.

### `GET /api/reports/low-stock`

- **Entrada:** `page` (default `1`) y `limit` (`1..100`, default `20`). Sin filtros de categoría, proveedor ni estado: el reporte considera solo productos activos (P09-08).
- **Fuente:** `Product.find({ isActive: true })` con proyección de `name`, `barcode`, `stock`, `minStock`; pedidos `PurchaseOrder.find({ status: 'pending' }).select('items').lean()`. La derivación de pendientes reutiliza la función pura ya verificada `collectPendingByProduct` de `src/services/purchaseOrderSuggestionService.js` mediante inyección, sin importar servicios de 08 en el modelo ni modificarlos en I0.
- **Respuesta:** `{ items: [{ productId, name, barcode, stock, minStock, shortage, pendingInOrder }], page, limit, total, totalPages }`.
- **Métricas:** `shortage = max(0, minStock - stock)` con stock negativo sin acotar (stock `-5`, mínimo `10` → `15`). `pendingInOrder = sum(max(0, ordered - received))` por producto sobre pedidos `status: 'pending'`; un producto en varios pedidos suma todos sus pendientes. `pendingInOrder` es un campo **independiente**: no se suma al `stock`, no se descuenta del `shortage` y `0` significa «sin pedidos pendientes». Se excluyen `draft`, `received` y `cancelled`, aunque tengan unidades sin recibir.
- **Orden:** `shortage DESC`, `stock ASC`, `productId ASC`. `total` = cantidad de productos activos con el filtro aplicado.
- **Nulos:** todos los campos numéricos son enteros, incluido `0`; no se exponen `primarySupplier` ni otros campos opcionales, por lo que no hay valores `null` en la respuesta. No se altera `ProductModel` ni su `toJSON`.
- **Errores/permisos:** tabla común; admin, seller `403`, GET sin CSRF, cero escrituras.

### Ejemplos de fechas y límites (P09-04)

- `from=2026-11-23T00:00:00Z`, `to=2026-11-24T00:00:00Z`: se incluye una venta exactamente a las `00:00:00Z` del 23 y se excluye una a las `00:00:00Z` del 24 (semicerrado).
- `from=2026-11-23T03:00:00-03:00` (= `06:00Z`) y `to=2026-11-24T03:00:00-03:00` (= `06:00Z` del 24): una venta a las `02:59:59-03:00` del 23 (= `05:59:59Z`) queda **fuera**, aunque localmente sea 23; la agrupación es por día UTC, no por el horario de impresión del ticket (D23).
- `from` igual a `to`, o posterior, → `400`. Una diferencia de exactamente `366 * 86400000` ms es válida; un milisegundo más → `400` (P09-05).

## Índices y rendimiento

Índices existentes aprovechables: `Sale { createdAt: -1 }` y `{ sellerId, createdAt }`; `PurchaseOrder { status, createdAt }` y `{ 'items.productId', status }`; `Product { isActive, name }`. No se crean índices en I0 ni en I1 por defecto (P09-05, P09-08). Riesgos: `$unwind` sobre rangos amplios, recorrido de productos activos y muchos pedidos pendientes; mitigaciones previstas: tope de 366 días, `limit` acotado, proyecciones y agregación en servidor. Cualquier índice nuevo requiere evidencia de necesidad y aprobación posterior.

## Plan de incrementos (I0–I4)

Las tareas compartidas permanecen **abiertas** hasta satisfacer todos sus criterios; la tabla no marca casillas.

| Inc. | Tareas canónicas (estado previsto) | Archivos | Dependencias y pruebas | Criterio de finalización |
|---|---|---|---|---|
| **I0** (esta ronda) | Ninguna completada | Solo `proposal.md`, `design.md`, `specs/reportes/spec.md`, `tasks.md` (nota), `modules/09-reportes.md`, `reference/07` | Fuentes 01–07 y contratos reales; validación OpenSpec y Git de solo lectura; sin `npm test` | Decisiones y contratos congelados, 0/14, respaldo verificado |
| **I1** — `/reports/sales` | `T1`, `T2`, `T5`, `T7` avanzan parcialmente; `T6` se satisface | Nuevos: `report.routes.js`, `report.controller.js`, `reportSalesService.js`, `report.validator.js`. Modificados: `src/app.js`, `src/services/index.js`, `src/docs/openapi.js` | 06 (Sale/cancelación), ADR-008/012/028; unitarias de fechas, centavos y paginación; HTTP 401/403/400/429/200; integración opt-in con canceladas; `openspec validate --strict` | Endpoint documentado y verificable sin marcar tareas compartidas |
| **I2** — `/top-products` (**implementado y verificado, 2026-11-23**) | `T3` y `T2` tienen evidencia parcial; `T1`/`T5` siguen abiertas; **ninguna casilla marcada** | Nuevo `reportTopProductsService.js`; ampliación de router, controlador, validador, OpenAPI y pruebas | Agregación real (8/8 Atlas), desempate, snapshot vs. catálogo, descuentos brutos, canceladas | Ranking determinista y importe bruto por líneas correctamente denominado |
| **I3** — `/low-stock` (**implementado y verificado, 2026-11-23**) | `T1`, `T4`, `T5`, `T6` y `T8` quedan completas → **5/14**; T2/T3/T7 se reservan para revisión final de I4 | Nuevo `reportLowStockService.js`; reutilización de `collectPendingByProduct`; OpenAPI y pruebas | 04, 05, 08 (P08-D/P08-E); stock negativo, multipedido, estados terminales, cero escrituras | Faltante y pendiente separados, sin índices nuevos |
| **I4** — cierre técnico local (**auditado, 2026-11-24**) | `T1`–`T14` completadas | `modules/09-reportes.md`, README, `reference/07`, artefactos OpenSpec; `.env.example` sin cambios | Regresión única `npm test`, focales históricas, OpenSpec, diff y dependencias | **14/14 verificado; sin archivar** |

Riesgo transversal: la suite OpenAPI congelada tenía 49 operaciones y 37 rutas; I1 la amplió a 50/38, I2 a 51/39 e I3 a **52/40** (verificado, con los contratos por operación de 01–08 intactos). `.env.example` no incorporó variables nuevas: los flags `REPORTS_SALES_ATLAS_TESTS`, `REPORTS_TOP_PRODUCTS_ATLAS_TESTS` y `REPORTS_LOW_STOCK_ATLAS_TESTS` son solo opt-in de prueba y no cambian la configuración de la API.

## Riesgos pendientes de auditoría

- I0 no aporta evidencia funcional: ningún escenario está verificado, ninguna prueba fue ejecutada en esta ronda y la regresión 832/827/0/5 es la anterior.
- El tope de 366 días y los defaults de paginación del ranking son decisiones técnicas, no requisitos literales.
- No se han creado índices; el rendimiento con datos reales no está medido.
- La discrepancia heredada entre `01:15` («vendedor puede consultar todas las ventas») y el comportamiento actual de 06 queda fuera del alcance de 09 y no se modifica.
- I3 no ofrece fotografía transaccional: el catálogo y los pedidos se leen por separado, por lo que una escritura concurrente puede hacer que ambas lecturas correspondan a instantes distintos. El contrato no promete coherencia de snapshot bajo concurrencia y el rendimiento con datos reales sigue sin medirse.

## Registro de ejecución I2 (2026-11-23)

- Implementado **solo** `GET /api/reports/top-products` sobre el router/controlador/validador/OpenAPI existentes, más `src/services/reportTopProductsService.js`. Sin escrituras, sin `Product`, sin `StockMovement`, sin índices nuevos y sin dependencias. `SaleModel`, `withTransaction` y los servicios comerciales no se tocaron.
- El validador expone un núcleo común para `/sales` y `/top-products`; las reglas de I1 (rango obligatorio y `limit=20`) quedaron intactas, con `limit=10` y rango opcional solo para el ranking.
- Evidencia: focales I2 90/90; focales de reportes con ambos flags 114/114; integración real aislada 8/8 sobre `minimarket_test_09_topproducts_atlas`; regresión única `REPORTS_SALES_ATLAS_TESTS=1 REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 npm test` → 917 pruebas, 912 aprobadas, 0 fallidas, 5 omitidas, 27 suites, `EXIT 0`. Detalle y limitaciones en `modules/09-reportes.md`, sección «Evidencia de verificación I2».
- Las 14 casillas canónicas permanecen **0/14** porque T1/T2/T5 y T9–T14 incluyen criterios de I3/I4; este cambio **no se archiva** y no se inicia I3. I2 queda pendiente de auditoría expresa del usuario.

## Registro de ejecución I3 (2026-11-23)

- Implementado **solo** `GET /api/reports/low-stock`: nuevo `src/services/reportLowStockService.js`, validación estricta compartida, ruta/controlador/OpenAPI ampliados y registro en `src/app.js` y `src/services/index.js`. Se inyecta `collectPendingByProduct` desde 08 sin modificar ese servicio, los modelos persistentes, `withTransaction`, el inventario, las ventas, los pedidos, los tickets ni las reglas comerciales. Sin dependencias nuevas, índices nuevos ni operaciones Git de escritura.
- El filtro de producto es **solo `isActive: true`**: se listan también los productos con `shortage = 0`. El `if (faltante <= 0) continue;` de `src/utils/purchaseOrderSuggestions.js` pertenece al generador de sugerencias de 08 y no se traslada al reporte. Interpretación registrada en `reference/07-registro-de-decisiones.md`, sin nuevo ADR ni identificador `P09-*`.
- Dos lecturas de solo lectura (`Product.find({ isActive: true }).select('name barcode stock minStock').lean()` y `PurchaseOrder.find({ status: 'pending' }).select('items').lean()`); pendientes derivados con la función pura de 08. `shortage = max(0, minStock - stock)` con stock negativo sin acotar; `pendingInOrder = sum(max(0, ordered - received))` solo de pedidos `pending`, sumando varios pedidos y excluyendo los estados terminales. Ningún valor se usa para corregir existencias. Orden `shortage DESC`, `stock ASC`, `productId ASC`; `total` independiente de la página; página fuera de rango con `items: []`.
- Fail-closed: datos internos inválidos o fallos de lectura responden `500 INTERNAL_ERROR` con mensaje genérico; un error de DB nunca se trata como catálogo vacío ni como ausencia de pendientes. Query desconocida/repetida o numéricamente no canónica → `400 VALIDATION_ERROR`, sin `422`. Seguridad ADR-008/012/023/028 heredada del router de reportes; `GET` sin CSRF.
- Evidencia: focales I3 **119/119** (1841.8436 ms, 1 suite Atlas omitida); integración real **8/8** (7380.0177 ms) sobre `minimarket_test_09_lowstock_atlas` con preverificación de aislamiento (33 bytes, ruta derivada correcta, sin colisión con I1/I2/06); regresión única con tres flags **968/963/0/5**, 28 suites, 569639.7972 ms, `EXIT 0`, con I1/I2/I3 Atlas en 8/8 cada una. Detalle y limitaciones en `modules/09-reportes.md`, sección «Evidencia de verificación I3».
- Al cierre de I3 las casillas canónicas pasaron a **5/14** (T1, T4, T5, T6, T8). T2, T3 y T7 se dejaron para la revisión final de I4; T9–T14 son validación de cierre. I3 fue aprobado funcionalmente por el usuario; la auditoría I4 se registra abajo, sin archivar ni iniciar `10-entrega`.

## Registro de cierre I4 (2026-11-24)

- **Auditoría integral:** se revisaron las fuentes de producto, los 22 escenarios del delta, las 14 tareas canónicas, los tres reportes, seguridad transversal, validadores, paginación, integridad de agregaciones, OpenAPI y límites. Dos contraauditorías de solo lectura no encontraron discrepancias funcionales. No se agregaron decisiones funcionales: P09-00…P09-08 siguen vigentes y las precisiones técnicas ya registradas no se modifican.
- **Trazabilidad completa:** la matriz literal tarea → escenario → endpoint → validador/controlador/servicio/modelo → prueba unitaria/HTTP/MongoDB real/OpenAPI → cobertura y limitación está en `modules/09-reportes.md`, sección «Auditoría y cierre técnico local I4». La evidencia distingue ejecución real, dobles simulados, suites opt-in y verificaciones no ejecutadas.
- **Respaldo y diff:** respaldo post-I3 en `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-I4-BACKUP-20261124`, 327/327 archivos y `MANIFEST.sha256` verificado (EXIT 0; SHA-256 `8a8c35725b5cdbf21a4a2e7075ea15d9dacdb18b935df5838f5b6886541115cb`), 0 diferencias contra el origen antes de I4. No se ejecutaron operaciones Git de escritura.
- **Pruebas:** no se repitieron focales; se conservan I1 77/77, I2 114/114 e I3 119/119. Aislamiento Atlas preverificado sin secretos con tres bases dedicadas. Una sola regresión con los tres flags → **968 pruebas, 963 aprobadas, 0 fallidas, 5 omitidas, 28 suites, 550348.2765 ms**, I1/I2/I3 Atlas en 8/8 cada una, sin credenciales en el log. No se repitió para forzar otro resultado.
- **OpenAPI:** verificado por import en **40 rutas y 52 operaciones**, tres `operationId` únicos para reportes, `sessionCookie`, respuestas `200/400/401/403/429/500`, 0 `$ref` rotos y sin `422`. Los 13 `operationId` ausentes en operaciones preexistentes de 05/08 quedan fuera de alcance. `.env.example` no cambió: los flags son solo opt-in de prueba.
- **Resultado:** las 14 casillas canónicas quedan satisfechas (**14/14**) y la ficha registra 8/8 casillas de módulo. Veredicto: **Cierre técnico local de 09-reportes, 14/14, sin archivar OpenSpec**. `10-entrega` no se inicia y el usuario debe aprobar expresamente este cierre antes de cualquier archivado.
- **Riesgos aceptados:** rendimiento no medido, sin índices nuevos, `/low-stock` sin fotografía transaccional, overflow real no reproducible cubierto con dobles, fail-closed dependiente del resultado agregado ante documentos corruptos, posible `details[]` duplicado si falta solo una fecha en `/top-products`, ausencia de escrituras verificada por guardias y conteos, y las anomalías heredadas de 05/08 señaladas arriba. Ninguno modifica el contrato aprobado.
