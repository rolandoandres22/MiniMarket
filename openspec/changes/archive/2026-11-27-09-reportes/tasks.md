# Tareas: Reportes comerciales

## Implementación
- [x] Reportes admin-only con `req.query` fechas paginadas/validadas.
- [x] Exclusión de ventas canceladas de ingresos y ranking.
- [x] Aggregation MongoDB para cantidad de productos más vendidos.
- [x] Stock real y pendiente de recibir visibles por separado.
- [x] Swagger y tests permisos/fechas.
- [x] Seller recibe 403.
- [x] Cancelaciones no inflan ingresos.
- [x] Pedidos pendientes no aumentan stock disponible.

## Validación SDD
- [x] Confirmar que la implementación satisface todos los escenarios de `specs/reportes/spec.md` de este cambio.
- [x] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [x] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [x] Completar evidencia en `modules/09-reportes.md`; no marcar pruebas sin ejecutarlas.
- [x] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [x] Revisar diff y dependencias antes de archivar.

## Nota de alcance I0 (2026-11-23)

Las 14 casillas canónicas anteriores se conservan literalmente y permanecen **pendientes (0/14)**. I0 solo formalizó decisiones y contratos: **no se marcó ninguna casilla** y no se agregaron tareas.

Correspondencia con el plan de `design.md`, sin modificar el conteo: **I0** documentación/decisiones (ninguna casilla completada); **I1** `/reports/sales` (avanza 1, 2, 5 y 7; satisface 6); **I2** `/top-products` (completa 2 y 3; avanza 1 y 5); **I3** `/low-stock` (completa 1, 4, 5 y 8); **I4** cierre técnico local (9–14 y revisión final de 1, 2 y 5).

Las tareas compartidas entre incrementos se marcan solo cuando satisfacen todos sus criterios, verificados con pruebas reales; la validación OpenSpec de I0 es consistencia estructural, no aprobación funcional.

## Nota de alcance I1 (2026-11-23)

Se implementó y verificó localmente **solo** `GET /api/reports/sales`. Las 14 casillas canónicas siguen **sin marcar (0/14)**: T1, T2, T5, T6 y T7 tienen evidencia parcial de I1, pero sus criterios alcanzan también a I2/I3 o a la revisión final de I4; T3, T4, T8 y T9–T14 permanecen intactas.

Evidencia parcial comprobada:
- T1: router `/api/reports` con `authenticate` + `authorize('admin')`, query estricta (`from`/`to`/`page`/`limit`) y paginación ADR-028.
- T2 y T7: `$match status:'confirmed'` e intervalo `[from, to)`; ventas canceladas y límites excluidas; ingresos desde `Sale.totalCents`, no desde movimientos ni renglones.
- T5: tag `Reportes` con la única operación nueva, 50 operaciones/38 rutas en OpenAPI; pruebas HTTP con dobles de sesión y JWT real.
- T6: seller → 403, anónimo/revocada/inactivo → 401 con sobre ADR-008; no se marca por compartir criterio con los tres reportes.

Comandos y resultados reales de la entrega original: focales `node --test --test-concurrency=1` sobre las cinco suites de I1 → 69 pruebas, 69 aprobadas, 0 fallidas, 1 suite de integración omitida por flag; regresión única `npm test` → 865 pruebas, 859 aprobadas, 1 fallida (`tests/integration/saleCancellationRoutes.test.js`, no reproducida al ejecutarla aislada: 7/7), 5 omitidas, 464149.3226 ms. En esa entrega no se ejecutó `REPORTS_SALES_ATLAS_TESTS=1` y no se afirmó cobertura de concurrencia.

## Nota de auditoría correctiva de I1 (2026-11-23)

Auditoría autorizada exclusivamente sobre los dos pendientes de I1: el fallo de cancelación en la regresión anterior y la integración real pendiente. **Las 14 casillas canónicas siguen sin marcar (0/14)**; no se archivó el cambio ni se iniciaron I2, I3, I4 ni 10-entrega.

- Diagnóstico del fallo original: el log de la regresión anterior solo registra `✖ tests\integration\saleCancellationRoutes.test.js (7392.8632ms)` sin stack, causa ni mensaje de aserción. La suite aislada pasó 7/7 en cuatro ejecuciones secuenciales. No se reproduce ni se identifica causa: se informa como **intermitencia de causa no demostrada**, sin atribuirla a Atlas ni a I1. No se modificaron servicios de cancelación ni pruebas previas.
- Aislamiento MongoDB: `MONGODB_URI_PRESENT=true`, `URI_PARSE_OK=true`, `DERIVED_PATH_OK=true`, base derivada exclusiva `minimarket_test_09_reports_sales_atlas`, distinta de `minimarket`, sin credenciales en el path. El flag real del entorno era `false`; se activó solo dentro del comando de prueba.
- Integración real ejecutada: `REPORTS_SALES_ATLAS_TESTS=1 node --test --test-concurrency=1 tests/integration/reportSalesAtlas.test.js` → primer resultado 4/5 con fallo en `I1-ATLAS-05` (`4 !== 3`). El defecto estaba en la **expectativa de la prueba**: al ampliar el rango a 366 días, la venta del `2026-11-25` entra en `[from, to)`. No había defecto en el servicio. Tras corregir la expectativa y agregar `I1-ATLAS-06/07/08` → **8/8 aprobadas, 5629.2928 ms**.
- Cobertura real añadida: normalización de offsets a UTC, página fuera de rango con `items: []` y resumen intacto, enteros seguros y coherencia `summary`/días, snapshot histórico idéntico antes y después y cero movimientos de inventario. No se agregaron endpoints ni dependencias.
- Pruebas focales posteriores: `REPORTS_SALES_ATLAS_TESTS=1 node --test --test-concurrency=1` sobre las cinco suites de I1 → **77/77, 6690.3891 ms**, sin omitidas.
- Regresión general controlada única: `REPORTS_SALES_ATLAS_TESTS=1 npm test` (concurrencia 1) → **878 pruebas, 872 aprobadas, 1 fallida, 5 omitidas, 492160.7563 ms**. El único fallo fue `RACE-DB-05` de `tests/integration/purchaseOrderTransitionRaces.test.js:235` (`assertSingleWinner`, 2 ganadores en lugar de 1). En esa misma regresión `06-ventas I5: cancelación HTTP sobre base aislada` pasó (7/7, 26822.0498 ms) y la suite I1 Atlas pasó (8/8, 4893.5844 ms).
- Diagnóstico del fallo restante: la suite de pedidos es intermitente también **aislada** (3 ejecuciones: 8/8; 7/8 con `RACE-DB-01`; 6/8 con `RACE-DB-01` y `RACE-DB-05`). Es un defecto preexistente de 08, fuera de alcance; no se modificó esa suite ni su servicio. No se repitió la regresión para buscar un resultado verde.
- Limitaciones verificadas: el desbordamiento real de `$sum` no es reproducible por los límites del esquema; se cubre con dobles y validación de enteros seguros. No se afirma concurrencia sobre el reporte. Sin cambios de producción en la auditoría: la comparación SHA-256 contra el respaldo muestra cuatro archivos distintos, todos no productivos: `tests/integration/reportSalesAtlas.test.js` (corrección y nuevas pruebas) y los documentos de evidencia `openspec/changes/09-reportes/tasks.md`, `modules/09-reportes.md` y `README.md`.

## Nota de alcance I2 (2026-11-23)

Se implementó y verificó **solo** `GET /api/reports/top-products`. **Las 14 casillas canónicas siguen sin marcar (0/14)**; no se archivó el cambio ni se iniciaron I3, I4 ni 10-entrega. T3 tiene evidencia del ranking, pero T1, T2 y T5 siguen compartiendo criterios con I3/I4, y T9–T14 son validación final.

Evidencia parcial comprobada:
- T3: agregación `$match` → `$unwind` → `$sort` → `$group` → `$facet`, solo lectura; orden `unitsSold DESC`/`productId ASC`, snapshot determinista y `grossLineAmountCents` bruto por líneas sin prorrateo; `total` = `productId` distintos.
- T2: `$match status:'confirmed'` y `[from, to)` opcional; canceladas y límites excluidos; nunca se consulta `Product` ni `StockMovement`.
- T1 y T5: validación compartida con `/sales`, sin alterar sus reglas; OpenAPI 51 operaciones/39 rutas; pruebas HTTP de admin 200, seller 403, anónimo/revocada/inactivo 401, sin CSRF y `429`.

Comandos y resultados reales: focales I2 **90/90** (1043.2816 ms); todas las focales de reportes sin flags 98/98 (2 suites omitidas); con ambos flags **114/114** (12272.1554 ms); `REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 node --test --test-concurrency=1 tests/integration/reportTopProductsAtlas.test.js` → **8/8** (5783.7419 ms) sobre `minimarket_test_09_topproducts_atlas`. Regresión final controlada, una sola ejecución: `REPORTS_SALES_ATLAS_TESTS=1 REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 npm test` → **917 pruebas, 912 aprobadas, 0 fallidas, 5 omitidas**, 27 suites, `502007.8482 ms`, `EXIT 0`. No se repitió la regresión para forzar otro resultado.

Las tres correcciones de esta ronda fueron solo de pruebas: nombre de base de 42 bytes rechazado por Atlas (36 bytes), ObjectId no hexadecimal en el seed y expectativa de `totalPages` con `limit` distinto. No hubo defecto de producción ni cambio de reglas. Detalle completo en `modules/09-reportes.md`. I2 fue aprobado funcionalmente por el usuario; el cierre I4 se registra abajo.

## Nota de alcance I3 (2026-11-23)

Se implementó y verificó **solo** `GET /api/reports/low-stock`. Sin I4, sin `10-entrega`, sin archivar el cambio y sin operaciones Git de escritura. El conteo canónico pasa a **5/14**: se marcan T1, T4, T5, T6 y T8 porque sus criterios quedan completamente cubiertos con los tres endpoints verificados. T2, T3 y T7 se dejan para la revisión final de I4 (aunque I1/I2 aporten evidencia), al igual que T9–T14, que son validación SDD de cierre.

Evidencia completa verificada:
- T1: los tres `GET` heredan `authenticate` + `authorize('admin')`; `/low-stock` admite únicamente `page`/`limit` con defaults 1/20 y máximo 100, rechazando desconocidos, repetidos, cero, negativos, decimales, exponenciales, no seguros y conversiones silenciosas.
- T4: `stock`, `minStock`, `shortage = max(0, minStock - stock)` y `pendingInOrder` se emiten como campos separados; el pendiente nunca se suma al stock ni se descuenta del faltante.
- T5: OpenAPI pasa a 52 operaciones y 40 rutas; la única operación nueva se publica con tag `Reportes`, `sessionCookie`, esquemas públicos, ejemplo y errores `400/401/403/429/500`, sin `422`.
- T6: admin `200`, seller `403`, anónimo/revocada/inactivo `401`, GET sin CSRF y `429` global, con sobre ADR-008.
- T8: solo pedidos `status: 'pending'`; se suman varios pedidos, se respetan recepciones parciales y excedentes, y se excluyen `draft`/`received`/`cancelled`. Cero escrituras verificadas en MongoDB real.

Comandos y resultados reales: focales I3 → **119/119, 1841.8436 ms**, 1 suite Atlas omitida por flag; `REPORTS_LOW_STOCK_ATLAS_TESTS=1 node --test --test-concurrency=1 tests/integration/reportLowStockAtlas.test.js` → **8/8, 7380.0177 ms** sobre `minimarket_test_09_lowstock_atlas` (33 bytes); regresión única `REPORTS_SALES_ATLAS_TESTS=1 REPORTS_TOP_PRODUCTS_ATLAS_TESTS=1 REPORTS_LOW_STOCK_ATLAS_TESTS=1 npm test` → **968 pruebas, 963 aprobadas, 0 fallidas, 5 omitidas, 28 suites, 569639.7972 ms, EXIT 0**, con I1/I2/I3 Atlas en 8/8 cada una. Detalle y limitaciones en `modules/09-reportes.md`. I3 fue aprobado funcionalmente por el usuario; el cierre I4 se registra abajo.

## Nota de cierre I4 (2026-11-24)

Auditoría integral de solo lectura sobre código, 22 escenarios, tres reportes, seguridad transversal, validadores, paginación, integridad de consultas, OpenAPI y límites. Respaldo previo verificado en `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-I4-BACKUP-20261124`: 327/327 archivos, `MANIFEST.sha256` con `sha256sum -c` → EXIT 0 y SHA-256 `8a8c35725b5cdbf21a4a2e7075ea15d9dacdb18b935df5838f5b6886541115cb`; 0 archivos diferentes contra el origen antes de I4. Dos contraauditorías independientes no encontraron discrepancias funcionales. OpenAPI verificado por import: 40 rutas, 52 operaciones, 0 `$ref` rotos, tres `operationId` únicos para reportes y sin `422`; los 13 `operationId` ausentes son preexistentes de 05/08 y quedan fuera de alcance.

FASE 11: no se repitieron focales; se conservan las evidencias recientes I1 77/77, I2 114/114 e I3 119/119. El aislamiento Atlas se preverificó sin secretos con `dotenv/config`: URI `mongodb+srv:` con host, bases distintas `minimarket_test_09_reports_sales_atlas`, `minimarket_test_09_topproducts_atlas` y `minimarket_test_09_lowstock_atlas`, todas fuera de `minimarket` y `minimarket_test_06_sales_atlas`, y flags sin activar en el entorno.

FASE 12: una sola regresión con los tres flags y concurrencia 1 → log `C:/Users/MaxPower117/AppData/Local/Temp/opencode/i4-final-regression.log`, **968 pruebas, 963 aprobadas, 0 fallidas, 5 omitidas, 28 suites, 550348.2765 ms**, sin `✖`, sin `npm error` y con 0 coincidencias de credenciales, tokens o URI. I1/I2/I3 Atlas quedaron en **8/8 cada una**. Las cinco omisiones son suites opt-in heredadas, ejecutadas en sus rondas originales; no se reclaman como aprobadas en esta corrida. No se repitió la regresión para forzar otro resultado.

Con esta evidencia se marcan las **14 casillas canónicas (14/14)**: T1–T8 de implementación y T9–T14 de validación SDD. No se agregaron tareas, dependencias, endpoints ni decisiones funcionales nuevas. Veredicto: **Cierre técnico local de 09-reportes, 14/14, sin archivar OpenSpec**. No se inicia `10-entrega` ni se ejecuta `openspec archive`.
