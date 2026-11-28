# Módulo 08 — Pedidos, reposición y recepciones

**Estado:** formalización documental completada; **P2 auditado y corregido el 2026-11-22**; **P3 implementado y verificado el 2026-11-23**; **P4 implementado, verificado y auditado el 2026-11-23**; **P5 implementado, verificado y auditado el 2026-11-23**; **P6 implementado y verificado el 2026-11-23**; **P08-D formalizada el 2026-11-23**; **P7 completado y verificado el 2026-11-23; cierre técnico local declarado sin archivar** | **Objetivo:** Sugerencias agrupadas, pedidos de reposición a proveedores y recepciones auditables. | **Dependencias:** 04 y 05 funcionales, utilidades transaccionales/idempotencia existentes, 06 con cierre técnico local aprobado y archivado en D22 (2026-11-26). 07 no bloquea y tampoco está archivado.

## Fuentes y autoridad

- Funcionales: `reference/01-requisitos.md:9-13`, `reference/03-contratos-api.md:33-39`, `reference/04-datos-y-reglas.md:12,19-22`, `reference/05-criterios-aceptacion.md:6,8,12,15,16`, `reference/06-plan.md:14`.
- Decisiones: ADR-001, ADR-002, ADR-003, ADR-008, ADR-031, ADR-032 y ADR-033 de `reference/07-registro-de-decisiones.md`.
- Especificación operativa: `openspec/changes/08-pedidos/` (`proposal.md`, `design.md`, `tasks.md` y `specs/pedidos-reposicion/spec.md`).
- `reference/specs/` no existe; no se usa como fuente. No se modificaron 04, 06 ni 07. P2 agregó archivos nuevos de modelo, utilidades, validadores y pruebas; no tocó modelos ni servicios existentes. P3 agregó servicios, controlador, router y pruebas propias; montó `/api/purchase-orders` y registró los servicios en `src/services/index.js`. P4 agregó `src/services/pendingOrderAdapter.js`, la ruta `/confirm`, el handler y las suites HTTP/de carreras; registró el adaptador real en `createServices` sin importar servicios de 08 desde `productService`. P5 implementó `/receipts`, la huella, la idempotencia y la transacción conjunta; la única modificación contractual en 05 fue el enum de `StockMovement` y la operación participante (Decisión A autorizada). Swagger solo sincronizó ese enum; la documentación HTTP completa sigue en P7.

## Permisos exactos

Las siete rutas canónicas de `03:33-39` (nueve operaciones HTTP: `POST/GET` en `/` y `GET/PATCH` en `/:id`) son **exclusivas de `admin`**, incluidas las consultas. `01:13` atribuye al admin crear, editar, confirmar, recibir, cerrar y cancelar; `05:6` impide al seller modificar pedidos sin otorgarle lectura; `03` marca `admin` en todas las filas. No hay contradicción y no se inventa acceso de lectura para seller.

- `admin`: `GET /suggestions`, `POST`/`GET /`, `GET`/`PATCH /:id`, `PATCH /:id/confirm`, `POST /:id/receipts`, `PATCH /:id/close`, `PATCH /:id/cancel`.
- `seller`: `403 FORBIDDEN` en las nueve operaciones, sin datos de pedidos.
- Sin sesión válida: `401 UNAUTHORIZED`. Mutaciones con CSRF inválido: `403 FORBIDDEN`. `GET` exento de CSRF.

## Diseño resumido

- `PurchaseOrder` con `orderNumber` único, `supplierId`, estados `draft`/`pending`/`received`/`cancelled`, ítems con `ordered` y `received` acumulado, `receipts[]` append-only, cierre con motivo y `closureOutcome` `none`/`short`/`complete`, auditoría y versión propia. `pending` se deriva y no se persiste para evitar duplicar datos.
- Fórmula sin clamp: `faltante = max(0, minStock - stock)`. Ejemplo `-3`/`10` → `13`; `-5`/`10` → `15`; `2`/`10` → `8`; `10`/`10` → `0`. Lo pendiente en camino se muestra aparte, no como stock disponible. **P08-D aprobada formalmente el 2026-11-23: no descontar** `pendingInOrder` del faltante ni sumarlo al stock; el algoritmo de P2/P3 se preserva sin cambios.
- Proveedor principal inactivo: advertencia y elección manual de alternativo activo; sin reemplazo automático. Si no hay principal identificable, se deja `null`, se advierte la falta y se muestran alternativas activas sin inferir una ni crear pedidos.
- `draft` editable; `pending` editable solo antes de cualquier recepción (`04:22`). Recepciones no cambian el estado a `received`: ese estado es cierre administrativo terminal y no prueba recepción física completa.
- Recepciones parciales, sucesivas y excedentes con `Idempotency-Key` obligatoria **en cabecera**, scope por usuario, huella v1 con `orderId`, transacción única con stock, movimientos, acumulados y resultado. Replay sin duplicar; carga distinta `409`; commit ambiguo sin reejecución. `originRef` se genera en el servidor con `purchaseOrders.receipt:<orderId>:<receiptId>`; `note` solo existe en la recepción, nunca en el pedido.
- `InventoryService` sigue siendo propietario de stock y movimientos. Decisión A aprobada e implementada en P5: `purchaseOrderReceipt` como tipo específico, sin migrar historial; la operación participante usa la sesión del pedido, sin transacción, `endSession` ni idempotencia propia.
- ADR-033: adaptador real inyectado en `createServices`, tri-estado fail-closed, sin importaciones cruzadas. Decisión E formalizada: solo pedidos `pending` bloquean la desactivación; `draft`, `received` y `cancelled` no. La consulta sigue fail-closed y ADR-033 no se reescribió.

## Trazabilidad verificada (2026-11-22)

| Fuente | Diseño | Delta | Prueba futura |
|---|---|---|---|
| `01:11-13`, `04:21` | `design.md` §6 | R02, R03 | `-3`/`10` → `13`; pendiente separado; warning |
| `03:33-39`, `05:6` | `design.md` §3, §12 | R04, R16 | 401/403 en siete rutas; CSRF; sin `422` |
| `04:12`, `04:22` | `design.md` §5, §7 | R05, R06, R13, R14 | 20/25; cierre `none`/`short`/`complete`; terminales `409` |
| `04:19-20`, `05:10-12` | `design.md` §10 | R01, R10, R12 | Movimientos con `originRef`; todo o nada |
| ADR-003 | `design.md` §10 | R11 | Replay, carga distinta, `E11000`, commit ambiguo |
| ADR-033 | `design.md` §8, §9 | R07, R15 | Guarda técnico; tri-estado y carreras |

Resumen del delta: 17 requisitos SHALL, 56 escenarios verificables al cierre de P6 (52 al cierre de P2; se agregaron R13-S04, R12-S05 y R14-S04), 17 filas de matriz en `design.md` §14.

## Estado de incrementos

- **P1** Formalización documental: completada.
- **P2** Modelo, numeración, validadores y sugerencias puras: completado, verificado y auditado (6/6 tareas; correcciones de auditoría aplicadas el 2026-11-22 sin cambiar el total de tareas).
- **P3** Consultas y borradores HTTP: completado y verificado el 2026-11-23 (5/5 tareas canónicas).
- **P4** Confirmación y guarda ADR-033: completado y verificado el 2026-11-23 (6/6 tareas canónicas con decisión E formalizada).
- **P5** Recepciones idempotentes: completado, verificado y auditado el 2026-11-23 (6/6 tareas; Decisión A autorizada).
- **P6** Cierre y cancelación: completado y verificado el 2026-11-23 (5/5 tareas canónicas; Decisión B aprobada y corrección BSON fail-closed incluida).
- **P7** OpenAPI, integración, regresión y cierre técnico local: completado y verificado el 2026-11-23 (5/5 tareas canónicas; OpenAPI 31/31, regresión 832/827/0/5, cierre técnico local sin archivar).

Se marcaron las seis tareas de P2, las cinco de P3, las seis de P4, las seis de P5, las cinco de P6 y las cinco de P7 (54/54). La decisión D se marcó el 2026-11-23 con evidencia de verificación (9/9 y comprobaciones explícitas). A, B, C y E quedaron formalizadas e implementadas en P5, P6, P4 y P4 respectivamente; D se formalizó sin modificar el algoritmo. P7 se verificó el 2026-11-23 y se declaró cierre técnico local sin archivar.

## Decisiones respaldadas y pendientes

**Respaldadas por fuentes:** fórmula de faltante; estados; edición de `draft` y de `pending` antes de recepciones (`04:22`); recepciones parciales/sucesivas/excedentes; cierre con motivo y `closureOutcome`; cancelación sin recepciones; admin-only en todas las rutas; atomicidad, idempotencia y propiedad de inventario.

**Pendientes:** ninguna decisión A–E. D quedó aprobada formalmente el 2026-11-23 (**no descontar** `pendingInOrder`; solo mostrarlo) y se formalizó en P7 preservando el algoritmo de P2/P3. A quedó aprobada e implementada en P5: `purchaseOrderReceipt`, con extensión mínima de 05 y sin migrar historial. B quedó aprobada formalmente e implementada en P6: `draft → cancelled` y `pending → cancelled` solo sin recepciones, sin stock, movimientos ni compensaciones; motivo opcional auditado. C está respaldada por `04:22` y se implementó en P4. E quedó aprobada e implementada en P4: solo `pending` bloquea, sin cambios en ADR-033. Detalles e impactos en `reference/07-registro-de-decisiones.md`, sección «Formalización documental de 08-pedidos». Las cinco tareas de P7 se verificaron el 2026-11-23 (54/54) y se declaró cierre técnico local sin archivar.

## Pruebas de aceptación previstas

- [x] Pedido 20 recibido 25 conserva ambos números; stock +25. Verificado en P5 (HTTP real H01).
- [x] Pedido sin recepciones cerrado con motivo tiene `closureOutcome = none`. Verificado en P6 (CLOSE-U01, LIFE-HTTP-01).
- [x] Recepción parcial mantiene `pending`; cierre parcial da `short`; excedente da `complete` solo si todos los productos están completos. Verificado en P6 (CLOSE-U02..04, LIFE-HTTP-02..05).
- [x] `seller` recibe `403` también en consultas; anónimo recibe `401`. Verificado en P3 y en la ruta de recepción P5.
- [x] Reintento idéntico no duplica stock ni movimiento; clave con otra carga da `409`. Verificado en P5 (H03/H04 y carreras R02/R03).
- [x] Producto con pedido `pending` no se desactiva; fallo del adaptador bloquea. Verificado en P4 (HTTP 23–28 y carreras A/F sobre base aislada).
- [x] Regresión de 04/05/06/07 sin fallas nuevas y con limitaciones reales documentadas. `npm test` de P7 (concurrencia 1) → 832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas (opt-in conocidas), 25 suites, `duration_ms 501286.0848`. Verificado el 2026-11-23.

## Evidencia de verificación (documental)

- Fecha: 2026-11-22.
- Archivos cambiados en esta ronda: `openspec/changes/08-pedidos/proposal.md`, `design.md`, `tasks.md`, `specs/pedidos-reposicion/spec.md`, `modules/08-pedidos.md` y la sección de 08 en `reference/07-registro-de-decisiones.md`.
- Comandos ejecutados y salida relevante: se registran en el informe final de la ronda; incluyen las validaciones de OpenSpec, `git diff --check`, `git status` y `git diff --stat`. No se ejecutó `npm test`.
- Pruebas pasadas/fallidas/no ejecutadas: no se ejecutaron pruebas funcionales; las unitarias y de integración quedan previstas en P2–P7. La validación de OpenSpec es estructural, no aprobación funcional.
- Desviaciones/ADR: no se modificaron ADR aprobados; se agregó una sección identificada con propuestas y pendientes de 08. No se archivó ningún módulo.
- Pendientes para siguiente módulo: validar la auditoría correctiva de P2 antes de autorizar P3; resolver A, B, D y E antes de P4/P5/P6; no iniciar 09 ni 10.

## Verificación de P2 (2026-11-22)

### Archivos nuevos

- `src/models/purchaseOrder.model.js`: esquema, invariantes, índices y `toJSON` con `pending` derivado; oculta `idempotencyKey`.
- `src/utils/purchaseOrderNumber.js`: clave `purchaseOrderNumber`, `ensurePurchaseOrderNumberCounter`, proyección del `$inc` sin `upsert` y lectura de secuencia.
- `src/validators/purchaseOrder.validator.js`: DTOs estrictos de creación, edición y recepción; enums y campos internos prohibidos; `validatePurchaseOrderIdempotencyHeader` delega en el validador de 05 y la clave no forma parte del cuerpo.
- `src/utils/purchaseOrderSuggestions.js`: `calculateShortage` y `buildReplenishmentSuggestions`, puras y deterministas, con validación entera estricta y `PurchaseOrderSuggestionDataError` para datos internos inválidos.
- `tests/unit/purchaseOrderModel.test.js`, `tests/unit/purchaseOrderNumber.test.js`, `tests/unit/purchaseOrderValidator.test.js`, `tests/unit/purchaseOrderSuggestions.test.js`.

### Pruebas y resultados

- Focalizadas (verificación original): `node --test --test-concurrency=1` sobre las cuatro suites nuevas → **20 pruebas, 20 aprobadas, 0 fallidas** (~0,82 s).
- Focalizadas tras la auditoría correctiva: **26 pruebas, 26 aprobadas, 0 fallidas** (~0,83 s); cubren las 13 correcciones exigidas sin crear servicios ni endpoints.
- Regresión completa: `npm test` (el script ya fija `--test-concurrency=1`) → **627 pruebas, 624 aprobadas, 0 fallidas, 3 omitidas**, 307,71 s. Las 3 omisiones son las mismas de partida: integración Atlas de inventario, carreras Atlas de productos y carreras Atlas de ventas; requieren variables de entorno no habilitadas. No se registraron errores de recursos.
- Las 20 pruebas nuevas cubren los 22 puntos solicitados: algunos casos (por ejemplo, stock negativo `-3` y `-5`, o proveedor activo/inactivo) se verifican dentro de una misma prueba.
- No se ejecutaron pruebas de persistencia real de 08: P2 usa validación de esquema Mongoose y un doble de `Counter`. La concurrencia HTTP transaccional de creación **no está verificada**; corresponde a P3.

### Comandos ejecutados

- `node --test --test-concurrency=1 tests/unit/purchaseOrder{Model,Number,Validator,Suggestions}.test.js` (original y tras la corrección).
- `npm test` (regresión original; la nueva se registra en la sección de auditoría correctiva).
- `openspec validate 08-pedidos --strict` → válido (tras acortar los requisitos R06 y R13; el detalle se movió a escenarios existentes, sin cambiar el número de 52).
- `openspec validate --specs` → 3 especificaciones, 0 fallos.
- `openspec instructions apply --change 08-pedidos --json` → 22/54 tareas completas, estado `ready`.
- `openspec list` → 08-pedidos 22/54; P3–P7 siguen pendientes.
- `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF del entorno Windows en archivos preexistentes).

### Límites y observaciones

- No se impusieron límites comerciales de productos por pedido ni de recepciones por pedido; no aparecen en las fuentes. Sí se usan límites técnicos: cantidades enteras seguras `1..999999999`, `received >= 0`, nota de recepción y motivo de cierre hasta 500 puntos de código y clave idempotente `1..255` con patrón `[A-Za-z0-9._:-]`, siempre en cabecera.
- Riesgo para P5: `receipts[]` crece sin tope declarado; conviene revisar el tamaño BSON y definir una política antes de habilitar recepciones masivas.
- `pendingInOrder` permanece informativo: no se descuenta del faltante. La decisión D sigue pendiente y no se presenta como aprobada en todos sus aspectos.
- La numeración evita duplicados por diseño (`$inc` atómico sobre un único documento `Counter` inicializado fuera de la transacción), pero en P2 solo se probó con dobles; no se afirma concurrencia real verificada.
- No se crearon endpoints, no se implementaron confirmación, recepciones, cierre, cancelación, adaptador `hasPendingOrders` ni escrituras de stock. `StockMovement`, `InventoryService`, `withTransaction` y el enum de movimientos quedaron intactos.
- Riesgos pendientes para P3: requiere transacción real de creación con `$inc` sin `upsert`, control de `E11000`, versión optimista, proveedor activo y CSRF; sin esos controles no debe habilitarse `POST /purchase-orders`.

## Auditoría correctiva de P2 (2026-11-22)

### Hallazgos y correcciones

| Hallazgo | Resolución |
|---|---|
| `idempotencyKey` se aceptaba en el cuerpo de recepción | Nueva `validatePurchaseOrderIdempotencyHeader` valida solo la cabecera reutilizando `validateIdempotencyKey` de 05; el DTO de recepción rechaza el campo y no lo normaliza ni lo expone. |
| `originRef` lo podía enviar el cliente | Eliminado del DTO público y marcado como técnico; el servidor lo generará en P5 como `purchaseOrders.receipt:<orderId>:<receiptId>`. |
| `note` se aceptaba en creación/edición pero el modelo no la persistía | Eliminada de ambos DTO; conservada solo en `receiptSchema`, con `trim` y 500 puntos de código. El esquema `PurchaseOrder` no tiene path `note`. |
| Sugerencias con `Number(x) \|\| 0`, fracciones, no seguros y pendientes negativos | Validación entera estricta con límites; `PurchaseOrderSuggestionDataError` (`PURCHASE_ORDER_SUGGESTION_DATA_INVALID`) para datos internos, clasificable como `500` en la futura frontera HTTP. |
| Sin control de overflow | `addSafe` valida cada suma de `pendingInOrder` y `totalFaltante`. |
| Sin principal declarado se infería el primero del arreglo | Sin fallback: `primarySupplierId = null`, advertencia de asignación faltante, alternativas activas y ninguna selección automática ni pedido creado. |
| Sin hallazgos | Numeración, índices, `pending` derivado y ocultamiento de `idempotencyKey` en `toJSON` quedaron intactos. |

### Contratos definitivos de P2

- **Idempotency-Key:** obligatoria en `POST /:id/receipts`, exclusivamente como cabecera HTTP; string único de 1..255 caracteres `[A-Za-z0-9._:-]`; se valida aparte del DTO; nunca en logs ni en respuestas. El fingerprint y el registro idempotente quedan para P5.
- **originRef:** campo técnico persistente, generado por el servidor en P5 a partir del pedido y la recepción realmente registrados; el cliente no puede enviarlo ni sobrescribirlo.
- **note:** solo en cada recepción; se normaliza con `trim` y máximo 500 puntos de código. No existe nota de pedido.
- **Sugerencias:** puras, deterministas, sin MongoDB, sin mutación de entrada; `faltante = max(0, minStock - stock)` y `pendingInOrder` separado, sin descontarlo (decisión D sigue pendiente).

### Pruebas correctivas

- `tests/unit/purchaseOrderValidator.test.js`: DTO sin campos técnicos, cabecera válida/ausente/repetida/inválida, rechazo de `idempotencyKey`/`originRef`/nota de pedido, ausencia de claves en DTO/errores y serialización.
- `tests/unit/purchaseOrderSuggestions.test.js`: enteros seguros, fracciones, no seguros, pendiente negativo, overflow, sin mutación, sin escrituras, determinismo, principal ausente e inactivo.
- `tests/unit/purchaseOrderModel.test.js`: `note` solo en la recepción, `originRef` técnico persistente, sin `note` en el esquema ni en `toJSON` del pedido.
- `tests/unit/purchaseOrderNumber.test.js`: ejecutado sin cambios.

### Comandos y resultados de la auditoría

- `node --test --test-concurrency=1 tests/unit/purchaseOrderValidator.test.js tests/unit/purchaseOrderSuggestions.test.js tests/unit/purchaseOrderModel.test.js tests/unit/purchaseOrderNumber.test.js` → **26/26 aprobadas**.
- `npm test` → **633 pruebas, 630 aprobadas, 0 fallidas, 3 omitidas** (~307,46 s), una sola ejecución con concurrencia 1. Las omisiones son las mismas de partida: integración Atlas de inventario y carreras Atlas de productos y ventas.
- `openspec validate 08-pedidos --strict` → válido. Durante la corrección advirtió textos de requisito mayores a 500 caracteres (R02, R03, R05, R11); se acortaron los enunciados y los detalles quedaron en escenarios existentes, conservando los 52 escenarios.
- `openspec validate --specs` → 3 especificaciones, 0 fallos.
- `openspec instructions apply --change 08-pedidos --json` → 22/54 tareas, estado `ready`.
- `openspec list` → 08-pedidos 22/54; P3–P7 siguen pendientes; 04 127/140, 05 48/49, 06 completo y 07 31/32.
- `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF de archivos preexistentes en Windows). `git status --short` → 37 archivos modificados y 116 sin seguimiento, sin staging ni operaciones destructivas.

### Límites de la corrección

- No se implementaron P3–P7, endpoints, recepciones reales, movimientos ni escrituras de stock; no se tocaron `InventoryService`, `withTransaction`, `StockMovement`, el enum de movimientos ni `hasPendingOrders`.
- No se calcula aún el fingerprint canónico ni se registra idempotencia: pertenece a P5.
- Las decisiones A, B, D y E permanecen pendientes; `pendingInOrder` sigue siendo informativo.
- Veredicto: P2 quedó corregido y validado por el usuario; P3 se ejecutó con autorización explícita.

## Verificación de P3 (2026-11-23)

### Alcance implementado

Cinco endpoints, exclusivamente `admin`: `GET /api/purchase-orders/suggestions`, `POST /api/purchase-orders`, `GET /api/purchase-orders`, `GET /api/purchase-orders/:id` y `PATCH /api/purchase-orders/:id`. No se crearon `/confirm`, `/receipts`, `/close` ni `/cancel`.

- `src/services/purchaseOrderSuggestionService.js`: lee catálogo activo, proveedores y pedidos `pending`; prepara datos para la función pura de P2; traduce datos internos inválidos a `500 INTERNAL_ERROR`. No escribe ni selecciona automáticamente.
- `src/services/purchaseOrderService.js`: creación transaccional de `draft` con revalidación de catálogo en sesión, `ensurePurchaseOrderNumberCounter` fuera de transacción, `$inc` sin `upsert`, rollback y DTO público; listado/detalle con filtros; edición optimista de `draft`.
- `src/controllers/purchaseOrder.controller.js` y `src/routes/purchaseOrder.routes.js`: validación delgada, `authenticate` + `authorize('admin')` en las cinco rutas, CSRF solo en `POST`/`PATCH`.
- `tests/helpers/purchaseOrderTestDb.js` y `tests/integration/purchaseOrderRoutes.test.js`: base aislada `minimarket_test_08_purchase_orders`, HTTP real y concurrencia transaccional.

### Reglas comprobadas

- Sugerencias: `stock = -3`, `minStock = 10` → `faltante = 13`; `pendingInOrder` informativo y separado; proveedor principal ausente/inactivo produce advertencia sin sustitución automática; la consulta solo ejecuta lecturas.
- Creación: proveedor y productos activos y asociación válida; enteros positivos; duplicados y campos técnicos rechazados; alternativo solo manual; número `purchaseOrderNumber` separado de `saleNumber`; rollback sin pedido persistido ni stock/movimientos alterados.
- Edición: `version` como expected version; `409` si es obsoleta; no-op sin incremento; terminales rechazadas. Al cierre de P3, `PATCH` sobre `pending` respondía `409 CONFLICT` con `La edición de pedidos pending no está habilitada hasta P4 (ADR-033)`; P4 habilitó R06-S02 y ese mensaje ya no se usa.
- Seguridad: anónimo `401`, `seller` `403` también en GET, sesión revocada `401`, GET sin CSRF, mutaciones con CSRF; sobre ADR-008 sin `422` ni campos técnicos.

### Comandos y resultados

- Focales: `node --test --test-concurrency=1 tests/unit/purchaseOrderModel.test.js tests/unit/purchaseOrderNumber.test.js tests/unit/purchaseOrderSuggestions.test.js tests/unit/purchaseOrderValidator.test.js tests/unit/purchaseOrderService.test.js tests/unit/purchaseOrderRoutes.test.js tests/integration/purchaseOrderRoutes.test.js` → **71/71 aprobadas, 0 fallidas, 0 omitidas** (~24,18 s).
- Concurrencia real: cinco `POST` simultáneos sobre MongoDB aislado → cinco números únicos, `Counter.sequence = 5`, cinco borradores; sin mocks para esta afirmación.
- Regresión completa (una sola ejecución): `npm test` → **678 pruebas, 675 aprobadas, 0 fallidas, 3 omitidas**, 331,82 s. El incremento respecto de la regresión previa (633/630/0/3) son las 45 pruebas nuevas de P3. Las tres omisiones son las mismas de partida: integración Atlas de inventario y carreras Atlas de productos y ventas; requieren variables de entorno no habilitadas.
- `openspec validate 08-pedidos --strict` → válido.
- `openspec validate --specs` → 3 especificaciones, 0 fallos.
- `openspec instructions apply --change 08-pedidos --json` → 27/54 tareas completas, 27 restantes, estado `ready`; P4–P7 siguen sin marcar.
- `openspec list` → 08-pedidos 27/54; 09-reportes 0/14 y 10-entrega 0/15.
- `git diff --check` → corregida la única observación de esta ronda (línea en blanco al final de esta ficha); quedan solo avisos LF→CRLF de archivos preexistentes en Windows. `git status --short` y `git diff --stat` → sin staging, commit, push, stash, reset, clean ni restore.

### Límites

- No se habilitó edición de `pending`; no se escribió `pendingOrderGuardRevision`, no se implementó `hasPendingOrders` y no se archivó módulo alguno.
- No se modificaron `InventoryService`, `withTransaction`, `StockMovement`, servicios de 04/05/06/07, OpenAPI, README ni `.env.example`.
- Al cierre de P3 las decisiones A, B, D y E seguían pendientes; C permanece respaldada por `04:22`. E, C y la confirmación se implementaron después en P4 (sección «Verificación de P4»).
- P3 concluye sin habilitar endpoints de confirmación, recepción, cierre ni cancelación. El informe final se entrega sin continuar automáticamente a P4. Estas limitaciones describen P3; P4 se registra abajo.

## Verificación de P4 (2026-11-23)

### Alcance implementado

Séptimo endpoint habilitado: `PATCH /api/purchase-orders/:id/confirm`, exclusivo de `admin`, con JWT vigente, sesión no revocada y CSRF. Junto con P3 quedan seis rutas montadas; `/receipts`, `/close` y `/cancel` siguen sin implementarse.

- `src/services/pendingOrderAdapter.js`: `createPendingOrderQuery(PurchaseOrderModel)` consulta `{ status: 'pending', 'items.productId': productId }` con `limit(1)` y la `session` recibida; devuelve `true`, `false` o `'unavailable'`, nunca `false` por fallo.
- `src/services/index.js`: `resolvePendingOrderQuery(hasPendingOrders ?? realPendingOrderQuery)` conserva la prioridad explícito > real > `unavailable`. `productService` no importa servicios de 08 y `pendingOrderPort.js` no se modificó.
- `src/services/purchaseOrderService.js`: `confirm` relee pedido, proveedor y productos en sesión, valida `version`, escribe las guardas ordenadas y actualiza el pedido con filtro condicional `{ _id, status: 'draft', version }`, `version + 1` y relectura final. No toca `Counter`, `orderNumber`, stock, precios ni cantidades recibidas.
- `update` habilita `pending` solo con cero `recepciones`: valida catálogo en sesión, escribe guardas sobre la unión original ∪ nueva y actualiza condicionalmente `{ _id, status: 'pending', version }`. Con recepción previa o estado terminal → `409`.
- `src/controllers/purchaseOrder.controller.js` y `src/routes/purchaseOrder.routes.js`: handler `confirm`, ruta con `csrf` y validación de `ObjectId`; mismo sobre de ADR-008 sin `422`, trazas ni errores MongoDB.

### Reglas comprobadas

- Confirmación: solo desde `draft`; repetida o terminal `409`; catálogo cambiado `409`/`404`; proveedor/productos inactivos o no asociados rechazados; stock, `version` de Product, precios y movimientos intactos.
- Guarda ADR-033: productos únicos ordenados por ID, `$inc` condicional sobre `isActive: true`, verificación de efectividad y rollback completo si falla una escritura. Ningún pedido `pending` sin todas sus guardas.
- Adaptador: `pending` bloquea; `draft`, `received` y `cancelled` permiten la baja lógica (decisión E); `unavailable`, excepción, resultado inesperado u `ObjectId` inválido bloquean con `409`.
- Edición `pending`: sin recepciones, `version` vigente, guarda sobre unión, sin reasignación de número ni efectos de inventario; con recepción previa → `409`.
- Errores: `400/401/403/404/409/500` con sobre uniforme; sin `422`, `stack`, tokens ni detalles internos. WriteConflict identificado se traduce a `409`.

### Comandos y resultados

- Focales: `node --test --test-concurrency=1 tests/unit/pendingOrderModel.test.js tests/unit/purchaseOrderNumber.test.js tests/unit/purchaseOrderSuggestions.test.js tests/unit/purchaseOrderValidator.test.js tests/unit/purchaseOrderService.test.js tests/unit/purchaseOrderRoutes.test.js tests/unit/pendingOrderAdapter.test.js` → **72/72 aprobadas, 0 fallidas, 0 omitidas** (~2,04 s).
- HTTP real sobre base aislada `minimarket_test_08_po_confirm`: `node --test --test-concurrency=1 tests/integration/purchaseOrderConfirmation.test.js` → **5/5 aprobadas** (~25,85 s). `tests/integration/purchaseOrderRoutes.test.js` (P3, base `minimarket_test_08_purchase_orders`) → **8/8 aprobadas** (~22,92 s).
- Carreras reales sobre `minimarket_test_08_po_races` con `PURCHASE_ORDER_RACE_TESTS=1`: `node --test --test-concurrency=1 tests/integration/purchaseOrderRaces.test.js` → **6/6 aprobadas** (~14,92 s). A–E usan MongoDB Atlas con sesiones y reintentos reales; F inyecta `unavailable` y excepción, por lo que se reporta como simulación de fallo, no carrera natural.
- Regresión completa (una sola ejecución limpia): `npm test` → **698 pruebas, 694 aprobadas, 0 fallidas, 4 omitidas**, 377,24 s. Una ejecución intermedia detectó una expectativa obsoleta de fail-closed en `tests/integration/productRoutes.test.js`; se corrigió para inyectar `unavailable` explícitamente y la suite quedó 17/17 antes de la regresión final.
- Respaldo recuperable previo a los cambios: copia del árbol sin `.git`, `node_modules`, `coverage`, `dist` ni secretos en `C:/Users/MaxPower117/AppData/Local/Temp/opencode/tp-final-p4-backup-20261123` (295 archivos).

### Límites y hallazgos

- No se implementaron recepciones, cierre, cancelación, `InventoryService`, `withTransaction`, `StockMovement`, OpenAPI de P7 ni dependencias nuevas. P5–P7 siguen pendientes.
- No se ejecutó ningún commit, push, `git add`, `reset`, `clean`, `restore` ni `stash`; el estado inicial de 37 modificados y 124 sin seguimiento se preservó y luego creció solo con los archivos nuevos de P4.
- El nombre de base inicial `minimarket_test_08_purchase_orders_confirm` superaba el límite de 38 bytes de Atlas; se acortó a `minimarket_test_08_po_confirm` sin tocar credenciales ni `.env`.
- Las cuatro omisiones de la regresión corresponden a suites opt-in de infraestructura; no se cuentan como aprobadas.
- Condición para P5: decidir A y la operación participante de `InventoryService`. La auditoría debe revisar confirmación, carreras reales y adaptador antes de autorizar recepciones. El informe final se entrega sin continuar automáticamente a P5.

## Auditoría correctiva de P4 (2026-11-23)

### Hallazgo y contrato exacto del adaptador

- Antes: `null`/`undefined` se interpretaban como ausencia de pedidos; no se exigía un arreglo y la sesión se asociaba solo si el método existía.
- Después: `createPendingOrderQuery` valida `find`, `limit` y `lean`, asocia la misma `session` recibida antes de ejecutar y trata `lean()` como única ejecución; `find()` y `limit()` solo construyen el `Query` de Mongoose.
- Contrato: `[]` → `false`; arreglo no vacío → `true`; `null`, `undefined`, primitivos, objetos inesperados, errores de MongoDB, ID inválido, modelo o método ausente y sesión no garantizable → `unavailable`, sin `lean()` en este último caso. Filtro `{ status: 'pending', 'items.productId': productId }`, `limit(1)`, solo lectura, sin transacciones propias ni errores de infraestructura expuestos. El puerto y las importaciones no cambiaron; `productService` conserva el fail-closed.
- Verificación empírica con Mongoose 8.24.10: `Model.find()` devuelve `Query`; `limit(1)` y `session(s)` devuelven el mismo `Query` y fijan `options.session`; `lean()` es thenable y resuelve a arreglo de objetos planos o `[]`.

### Comandos y resultados

- Focales: `node --test --test-concurrency=1 tests/unit/pendingOrderAdapter.test.js` → **22/22** (5 originales + 18 casos AUD, 0 fallidas); `node --test --test-concurrency=1 tests/unit/productService.status.test.js tests/integration/productRoutes.test.js` → **27/27**, 0 fallidas.
- Regresión única: `npm test` → **715 pruebas, 711 aprobadas, 0 fallidas, 4 omitidas**, 381940,101 ms, concurrencia 1, sin `PURCHASE_ORDER_RACE_TESTS`. Carreras A–E no reejecutadas; F permanece como simulación de fallo inyectado.
- `openspec validate 08-pedidos --strict` → válido (R15 acortado a 427 caracteres, detalle en R15-S03; 17 requisitos y 53 escenarios intactos en esta auditoría); `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 33/54, `ready`; `openspec list` → 08-pedidos 33/54, 09 0/14, 10 0/15; `git diff --check` sin errores; `git status --short` → 165 entradas (37 modificados, 128 sin seguimiento), sin staging ni operaciones destructivas.
- Respaldo previo a P4 en `C:/Users/MaxPower117/AppData/Local/Temp/opencode/tp-final-p4-backup-20261123`: 295 archivos, 58 directorios, sin secretos ni directorios excluidos, sin manifiesto ni checksum. Faltan los cuatro archivos nuevos de P4: `src/services/pendingOrderAdapter.js`, `tests/integration/purchaseOrderConfirmation.test.js`, `tests/integration/purchaseOrderRaces.test.js` y `tests/unit/pendingOrderAdapter.test.js`.

## Preparación técnica de P5 (solo lectura, no autorizada)

No se escribió stock, no se crearon movimientos ni se habilitó `POST /api/purchase-orders/:id/receipts`. Punto de partida: 05-inventario 48/49 (falta 8.6, revisión formal antes de archivar).

| Decisión A | Archivos afectados (propuestos) | Beneficio | Riesgo |
|---|---|---|---|
| `purchaseOrderReceipt` en el enum | `src/models/stockMovement.model.js`, validadores/filtros de movimientos y OpenAPI de P7, `src/services/inventoryService.js`, `src/services/purchaseOrderService.js`, pruebas 05/08 | Trazabilidad explícita por tipo de movimiento | Requiere autorización contractual en 05 y ajustes en su delta y specs |
| `entry` + `originRef` | Sin cambio de enum; `inventoryService.js`, `purchaseOrderService.js`, validadores y pruebas | No amplía el enum; `originRef` ya existe en el esquema | Mezcla naturalezas: recepción contabilizada como ingreso genérico, distinguible solo por `originRef` |

Recomendación técnica: `purchaseOrderReceipt`, supeditada a aprobación expresa de la decisión A y de la extensión de 05. B y D siguen pendientes.

- Operación participante propuesta: ampliar `applyStockVariations({ variations, userId, originRef, movementType, session })` al tipo aprobado, conservando la sesión externa, el `$inc` atómico de `stock`/`stockRevision` con `timestamps: false`, los saldos exactos y la abstención de abrir/confirmar/abortar transacciones ni crear `IdempotencyRecord`. Hoy solo acepta `sale`/`saleCancellation`.
- Atomicidad y rollback: una sola `withTransaction` debe cubrir relectura en sesión, validación de estado/versión/catálogo, `IdempotencyRecord` con huella v1 y clave `{ scope, key }`, acumulados y `receipts[]`, variaciones y movimientos. WriteConflict identificado → `409`; infraestructura → `500`; cualquier fallo revierte el conjunto.
- Idempotencia (ADR-003): replay con misma clave y huella devuelve el resultado sin reejecutar; misma clave con otra carga → `409`; `E11000` → conflicto; commit ambiguo no se reintenta.
- Riesgo abierto: `receipts[]` sin tope; conviene definir política de tamaño antes de recepciones masivas.
- Respaldo recomendado antes de P5: copia persistente fuera de `AppData/Local/Temp`, sin `.git`, `node_modules`, `coverage`, `dist` ni secretos, con manifiesto/checksum que incluya los cuatro archivos nuevos de P4.

## Verificación de P5 (2026-11-23)

### Alcance implementado

Octavo endpoint habilitado: `POST /api/purchase-orders/:id/receipts`, exclusivo de `admin`, con JWT vigente, usuario activo, sesión no revocada, CSRF y `Idempotency-Key` obligatoria en cabecera. No se implementaron `/close` ni `/cancel`.

- `src/services/purchaseOrderService.js`: `receive` valida DTO/cabecera y huella antes de la transacción; dentro de una sola `withTransaction` relee pedido y catálogo, valida `pending`, versión y composición, reclama el registro de idempotencia, aplica variaciones, hace `$push` append-only en `receipts[]`, incrementa `received`/`version`, persiste el resultado y confirma todo junto.
- `src/services/inventoryService.js`: extensión participante con `purchaseOrderReceipt`, sesión externa obligatoria, `$inc` atómico de stock y `stockRevision` y un movimiento por producto; sin transacción, `endSession` ni `IdempotencyRecord` propios.
- `src/models/stockMovement.model.js`: enum ampliado al final, sin migrar ni reinterpretar movimientos históricos.
- `src/controllers/purchaseOrder.controller.js` y `src/routes/purchaseOrder.routes.js`: handler `receive` y séptima ruta con `csrf`; `src/services/index.js` inyecta `inventoryService` e `IdempotencyRecordModel`.
- `src/docs/openapi.js` y `tests/unit/openapiContracts.test.js`: única sincronización mínima, el enum de `StockMovement`; la ruta y los esquemas de recepciones permanecen en P7. `.env.example` no cambió.

### Reglas comprobadas

- DTO estricto: solo `items` y `note` opcional con trim; se rechazan `idempotencyKey`, `originRef`, campos técnicos en líneas, duplicados, cantidades no enteras positivas y productos ajenos al pedido. La cabecera se valida por separado con el contrato de 05: 1..255 caracteres `[A-Za-z0-9._:-]`, sin repetidos; errores `400` con detalle por campo, nunca `422`.
- Seguridad: `401` anónimo/sesión revocada, `403` de seller y de CSRF ausente/alterado antes de cualquier servicio o escritura.
- Parciales y excedentes: `received` acumulado, `pending` derivado y estado `pending`; 20/25 conserva 20 y 25, con stock +25 y movimiento de `+25`. Producto inactivo desde la confirmación → `409`.
- Idempotencia: scope `purchaseOrders.receipt:<userId>`, huella v1 con `orderId` e `items` ordenados por `productId`, `fingerprintVersion = '1'`; replay devuelve el DTO completo del pedido confirmado; carga distinta con la misma clave → `409`; `E11000` acotado y commit ambiguo con relectura sin reejecutar stock.
- Atomicidad: rollback inyectado en `StockMovementModel.create` revierte stock, acumulados, `receipts[]` y registro. WriteConflict identificado agotado → `409`. Bajo barreras reales, una solicitud puede terminar en `409` sin efectos parciales; no se fuerza que todas las concurrentes confirmen.

### Comandos y resultados

- Unitarias focales: `node --test --test-concurrency=1 tests/unit/purchaseOrderReceipt.test.js` → **12/12**. Focales ampliadas con rutas, OpenAPI, validador, servicio y `applyStockVariations` → **91/91 aprobadas, 0 fallidas** tras la corrección de la expectativa de `note` con trim.
- HTTP real sobre MongoDB aislado `minimarket_test_08_po_receipts`: `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js` → **11/11 aprobadas, 0 fallidas**, ~50,56 s; siete flujos HTTP y cuatro carreras reales con barreras de sincronización, sin reemplazar la base por dobles.
- Regresión completa final (una sola ejecución): `npm test` → **742 pruebas, 737 aprobadas, 0 fallidas, 5 omitidas**, 385331,6598 ms, concurrencia 1. Las omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin `PURCHASE_ORDER_RECEIPT_RACE_TESTS`; esta última se ejecutó por separado con 11/11.
- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P5-BACKUP-20261123`, 298 archivos, `MANIFEST.sha256`, `sha256sum -c` con estado 0, `EXCLUDED_DIRS=0`, `SECRET_NAMES=0`.
- No se ejecutaron `git add`, commit, push, `reset`, `clean`, `restore` ni `stash`.

### Límites y hallazgos

- El límite BSON preventivo es `12 * 1024 * 1024` con estimación previa; excederlo responde `409` antes de escribir stock. No se trunca ni borra `receipts[]`. No se determinó empíricamente el techo exacto de Atlas ni se probó un documento cercano a 16 MB.
- El commit ambiguo real del driver no se reprodujo; se cubre con inyección controlada y relectura sin reejecución.
- H07 es un fallo inyectado, no una carrera natural. R01 usa una barrera artificial que puede agotar reintentos; la aserción exige coherencia de efectos, no éxito garantizado de todas las solicitudes.
- Swagger queda incompleto hasta P7 por decisión explícita; solo se sincronizó el enum para evitar contradicción con el modelo.
- P6 y P7 siguen pendientes; no se archivó 08 ni se declaró cierre técnico local. El informe final se entrega sin continuar automáticamente a P6.

## Auditoría correctiva final de P5 (2026-11-23)

Auditoría técnica con correcciones focales exclusivamente dentro de P5. No se implementaron P6/P7, cierre ni cancelación; no se modificaron `withTransaction`, contratos de 06/07, OpenAPI, `.env.example` ni dependencias.

### Hallazgos y correcciones

| ID | Resultado |
|---|---|
| A-01 | Sin defecto: `replay` se resuelve en `readReceiptRecord` antes de la lectura del pedido, `assertActiveProducts` y cualquier `$inc`. |
| A-02/A-03/A-04 | Brechas de cobertura cerradas con ocho pruebas unitarias y cuatro HTTP reales nuevas. |
| A-05 | Hardening aplicado en P5 con respaldo UTF-8 de JSON; **corregido en P6** tras medir una divergencia de 17 B por el `_id` que Mongoose agrega: se eliminó ese respaldo y la medición ahora es fail-closed (`500 INTERNAL_ERROR`) con `mongoose.mongo.BSON.calculateObjectSize` sobre una proyección que incluye `_id`. El umbral sigue siendo 12 MiB y el rechazo ocurre antes de escribir stock. |
| A-06 | Sin ruta de doble incremento: `UnknownTransactionCommitResult` no se reintenta ciegamente y la recuperación por clave no reejecuta variaciones. |
| A-07 | Contratos, huella, `E11000`, CSRF y sobre ADR-008 consistentes. |

Medición local con `mongoose 8.24.10`: 1000 recepciones → JSON 288 274 B frente a BSON 239 101 B; 13 000 líneas de 1024 caracteres → JSON 13 482 287 B y BSON 13 614 210 B, ambos por encima de 12 MiB. No se crearon documentos cercanos a 16 MiB en bases compartidas ni se eliminó historial.

### Pruebas nuevas

- `tests/unit/purchaseOrderReceiptAudit.test.js`, AUD-01 a AUD-08: orden de propiedades/líneas, clave en otro pedido, replay posterior a otra recepción, replay con estado distinto, commit ambiguo inyectado, invariantes `ordered`/`received`/`pending`, presupuesto BSON y encadenamiento de `previousStock`/`newStock` con saldo inicial negativo.
- `tests/integration/purchaseOrderReceiptAudit.test.js`, AUD-HTTP-01 a AUD-HTTP-04: replay real con estado modificado y verificación de `stockRevision`/`version`/`priceRevision`/movimientos/clave persistida; clave reutilizada en otro pedido y con otra carga; stock negativo y recepciones sucesivas; seller, CSRF ausente, clave ausente y DTO estricto. Base aislada `minimarket_test_08_po_receipts_audit`.

### Comandos y resultados

- Focales: `node --test --test-concurrency=1 tests/unit/purchaseOrderReceiptAudit.test.js tests/unit/purchaseOrderReceipt.test.js tests/unit/applyStockVariations.test.js` → **27/27 aprobadas, 0 fallidas**.
- HTTP real: `node --test --test-concurrency=1 tests/integration/purchaseOrderReceiptAudit.test.js` → **4/4 aprobadas, 0 fallidas**.
- Regresión final (concurrencia 1): `npm test` → **754 pruebas, 749 aprobadas, 0 fallidas, 5 omitidas**, 415085,7467 ms. Las omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin su flag; esas carreras se ejecutaron por separado en la verificación original de P5 (11/11).
- OpenSpec: `openspec validate 08-pedidos --strict` y `openspec validate 05-inventario --strict` → válidos; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 42/54; `openspec list` → 08 42/54, 05 48/49, 07 31/32, 06 completo, 04 127/140, 09 0/14, 10 0/15.
- `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF del entorno Windows).
- Respaldo `TP-FINAL-P5-BACKUP-20261123` preservado: 299 archivos, `sha256sum -c MANIFEST.sha256` con estado 0. Archivos creados después: las dos suites P5 originales y las dos suites de auditoría. Se recomienda una copia recuperable posterior a P5 con `MANIFEST.sha256`, excluyendo `.git`, `node_modules`, `coverage`, `dist` y secretos; no se ejecutó ni se borró respaldo alguno.

### Decisión B (resuelta e implementada en P6)

`reference/01-requisitos.md:13` y `reference/04-datos-y-reglas.md:22` exigen «no cancelar con mercadería ya recibida» y «cancelación de pedido solo sin recepciones», pero no prohíben cancelar un `draft`. `03:39` solo condiciona la cancelación a «si sin recepción». `P08-B` fue **aprobada formalmente el 2026-11-23**: `draft → cancelled` y `pending → cancelled` con transición condicional por versión, sin stock, movimientos ni `closureOutcome`; `received`/`cancelled`, `receipts[]` o `received > 0` → `409`. El motivo es opcional porque `04:22` solo lo exige al cerrar; si se aporta se audita como `cancellationReason`. Para `closureOutcome`, la autoridad son las cantidades, no el estado `received`: `none` con cero unidades, `complete` sin faltantes y `short` con faltantes, calculado por producto sin compensaciones.

- P6 quedó completado; P7 continúa pendiente. No se archivó 08, no se declaró cierre técnico local y no se ejecutaron comandos Git de staging, commit, push ni destructivos. El informe final de P6 se entrega sin continuar automáticamente a P7.

## Verificación de P6 (2026-11-23)

### Corrección BSON fail-closed

- `estimateReceiptDocumentBytes(order, receipt, bson = BSON)` mide con `mongoose.mongo.BSON.calculateObjectSize` (API ya incluida en el driver, sin dependencias nuevas). La proyección agrega explícitamente un `_id` porque `receiptSchema` no declara `_id: false`; medir sin él subestimaba 17 B frente al documento persistido.
- Si la API falta, lanza o devuelve un valor que no es entero seguro, se lanza `500 INTERNAL_ERROR` sin detalles de serialización, antes de variaciones de stock, `$push` de recepciones o confirmación de idempotencia. Se eliminó el respaldo `JSON.stringify`, que podía subestimar BSON. El límite de 12 MiB y la negativa a truncar `receipts[]` quedan intactos.
- El parámetro `bson` es una inyección interna para pruebas; no cambia contratos HTTP. `withTransaction`, `InventoryService`, `StockMovement` y los servicios de ventas no se modificaron.

### Alcance implementado

- Noveno par de endpoints habilitado: `PATCH /api/purchase-orders/:id/close` y `PATCH /api/purchase-orders/:id/cancel`, exclusivos de `admin`, con JWT/cookie vigente, sesión no revocada, usuario activo y CSRF.
- `src/validators/purchaseOrder.validator.js`: `validatePurchaseOrderClose` exige `reason` no vacío; `validatePurchaseOrderCancel` lo acepta opcional; ambos rechazan campos desconocidos y derivados. ADR-008: `400/401/403/404/409/500`, sin `422`.
- `src/services/purchaseOrderService.js`: `computeClosureOutcome`, `assertCleanForCancellation`, `close` y `cancel` con relectura en sesión, filtro condicional por `{ _id, status, version }`, `$inc` de versión, auditoría y relectura final. Cierre y cancelación no escriben stock, movimientos, contador ni la guarda técnica de ADR-033.
- `src/models/purchaseOrder.model.js`: `closureReason`/`closureOutcome` ya existentes; nuevo `cancellationReason` opcional, solo válido en `cancelled`, con límite de 500 puntos de código. `src/controllers/purchaseOrder.controller.js` y `src/routes/purchaseOrder.routes.js`: handlers y rutas con `csrf`.

### Reglas comprobadas

- Cierre: `none` sin recepciones; `short` con faltante parcial; `complete` solo si todos los productos están completos; A 10/15 con B 10/5 da `short`; recepción posterior → `409`. `draft`, `received` y `cancelled` no se pueden cerrar.
- Cancelación: `draft` y `pending` sin recepciones → `cancelled`; historial, acumulados, anomalías internas y estados terminales → `409`/`500` según corresponda; repetida → `409`; sin stock, movimientos ni compensaciones; `cancelledBy`/`At`, motivo opcional y número conservados.
- Seguridad: seller, anónimo, sesión revocada e inactivo → `401`/`403`; CSRF ausente o inválido → `403`; ID malformado → `400`; inexistente → `404`; DTO estricto → `400`.
- ADR-033: solo `pending` bloquea la desactivación de productos; cierre y cancelación no decrementan `pendingOrderGuardRevision` (`finalGuard = beforeGuard + 2` por dos confirmaciones).
- Concurrencia: escrituras condicionales por versión; con barreras artificiales hay un solo ganador y el perdedor responde `409` sin sobrescribir auditoría. No se afirma haber reproducido todas las carreras naturales.

### Comandos y resultados

- Corrección BSON: `node --test --test-concurrency=1 tests/unit/purchaseOrderBsonBudget.test.js` → **7/7 aprobadas** (BSON-01..07). Incluye medición con `_id`, límite, 500 fail-closed, ausencia de variaciones, recepciones y confirmación de idempotencia.
- Dos pruebas HTTP de estados terminales P5: `node --test --test-concurrency=1 tests/integration/purchaseOrderReceiptAudit.test.js` → **6/6 aprobadas** (AUD-HTTP-05/06 sobre `received` y `cancelled`: `409` sin stock, movimientos, receipts, versión ni IdempotencyRecord).
- Unitarias P6: `node --test --test-concurrency=1 tests/unit/purchaseOrderClosure.test.js tests/unit/purchaseOrderCancellation.test.js` → **21/21**; `tests/unit/purchaseOrderTransitionRaces.test.js` → **8/8**.
- HTTP real: `node --test --test-concurrency=1 tests/integration/purchaseOrderLifecycle.test.js` → **12/12** sobre `minimarket_test_08_po_lifecycle` (~47,6 s).
- Carreras reales: `timeout --signal=TERM 120s node --test --test-concurrency=1 tests/integration/purchaseOrderTransitionRaces.test.js` → **8/8**, `EXIT 0`, ~19,8 s, sobre `minimarket_test_08_po_transition_races`.
- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P6-BACKUP-20261123`, 303 archivos, `sha256sum -c MANIFEST.sha256` con estado 0, sin secretos ni carpetas prohibidas. No se borró ningún respaldo.
- No se ejecutaron `git add`, commit, push, stash, reset, clean ni restore.

### Límites y hallazgos

- El commit ambiguo real del driver no se reprodujo; la corrección BSON se prueba con un medidor inyectado porque el objeto BSON del driver está congelado.
- Las carreras unitarias usan dobles y las reales usan barreras artificiales; no sustituyen una verificación exhaustiva de interleavings naturales.
- Swagger/OpenAPI, README y `.env.example` no se ampliaron con las dos rutas nuevas: corresponde a P7. No se marcaron tareas de P7 ni se archivó el cambio.
- Regresión completa única: `npm test` → **812 pruebas, 807 aprobadas, 0 fallidas, 5 omitidas**, 490221,5563 ms, `EXIT 0`, concurrencia 1. Focales conjuntas **62/62**. Validaciones: `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 48/54, `ready`; `openspec list` → 08-pedidos 48/54; `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF preexistentes); `git status --porcelain=v1` → 176 entradas (37 modificados, 139 sin seguimiento). El detalle está en `openspec/changes/08-pedidos/tasks.md`, sección «Evidencia de P6».
- P7 y la decisión D permanecen sin marcar; no se archivó 08 ni se declaró cierre técnico local. El informe final se entrega sin continuar automáticamente a P7.

## Formalización de P08-D (2026-11-23)

- Aprobación formal del usuario el 2026-11-23: **no descontar** `pendingInOrder` de la sugerencia; solo mostrarlo. Fundamento en fuentes aprobadas: `04:21` exige mostrar lo pendiente aparte y no usarlo como stock disponible; la fórmula autorizada es `faltante = max(0, minStock - stock)` (`01:11`, `05:16`). Descontar el pendiente habría alterado esa semántica.
- Sin cambios de algoritmo: `src/utils/purchaseOrderSuggestions.js` ya cumplía la decisión desde P2/P3 y se preservó tal cual. La formalización es documental: `design.md` (§6, §11, §14), `tasks.md` (casilla D), `proposal.md`, esta ficha y `reference/07-registro-de-decisiones.md`. La delta spec no cambió: R02-S02 ya fija `faltante = 8` con pendiente 5 mostrado aparte.
- Evidencia previa a la formalización: `node --test --test-concurrency=1 tests/unit/purchaseOrderSuggestions.test.js` → **9/9 aprobadas, 0 fallidas**. Comprobación explícita: `calculateShortage(-3, 10) = 13`; `calculateShortage(2, 10) = 8`; `calculateShortage(10, 10) = 0`; producto con stock 10, minStock 10 y pending 99 no genera sugerencia ni deducción.
- Respaldo post-P6 creado y verificado antes de editar: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P7-BACKUP-20261123`, 311 archivos + `MANIFEST.sha256`, `sha256sum -c` estado 0, 0 carpetas excluidas, 0 nombres secretos, seis suites nuevas de P6 presentes. Respaldos P5/P6 preservados; P6 reverificado con estado 0.
- La casilla D de `tasks.md` se marcó con esta evidencia; las cinco tareas de P7 permanecen sin marcar hasta su verificación individual. No se archivó 08 ni se declaró cierre técnico local.

## Cierre técnico local de P7 (2026-11-23)

Sección acumulativa de la ronda P7; no reescribe los registros de P2/P3/P4/P5/P6 ni la formalización de P08-D (el párrafo anterior describe el estado al formalizar D).

- **OpenAPI/Swagger:** `src/docs/openapi.js` publica las siete rutas canónicas de `03:33-39` (nueve operaciones HTTP) bajo el tag `Pedidos`, con 11 esquemas nuevos, cabecera `Idempotency-Key` solo en recepciones, CSRF en mutaciones, `429` en las nueve operaciones y sobre ADR-008 sin `422`. Verificado por import: 9 operaciones de pedidos, 407 `$ref` resueltos, 0 faltantes. La única ocurrencia literal de `422` era la descripción del tag («sin 422»), refraseada; las citas de fuente `04:22` no contienen el substring.
- **Suite OpenAPI:** `node --test --test-concurrency=1 tests/unit/openapiContracts.test.js` → **31/31 aprobadas, 0 fallidas**. Son los 11 contratos congelados de 01–07 (contadores globales ampliados legítimamente: 40→49 operaciones, 30→37 rutas; contratos por operación intactos) más 20 verificaciones P7 nuevas (P7-01..P7-20).
- **Contratos públicos y seguridad:** esquemas coherentes con `toPurchaseOrderDto` y la salida de sugerencias; `sessionCookie`/`csrfToken` conforme a ADR-001/ADR-016; sin `idempotencyKey`, `_id`, `__v`, `pendingOrderGuardRevision` ni `stockRevision` en los DTO públicos. P08-D documentada en el esquema de sugerencias. Sin cambios de código de servicios/modelos en P7.
- **README/.env.example:** README actualizado (P6 cierre/cancelación, OpenAPI de 08 publicado, tabla y tag `Pedidos`, regresión P7). `.env.example` sin cambios: P7 no introdujo variables nuevas ni dependencias; no se expusieron secretos.
- **Regresión completa única:** `npm test` (concurrencia 1) → **832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas**, 25 suites, `duration_ms 501286.0848`, `EXIT 0`. El incremento respecto de P6 (812/807/0/5) son exactamente las 20 verificaciones OpenAPI P7. Las cinco omisiones son las suites opt-in conocidas (`INVENTORY_ATLAS_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `SALES_ATLAS_TESTS`), ejecutadas en sus rondas originales; no se cuentan como aprobadas.
- **Validaciones:** `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → **54/54**, 0 restantes; `openspec list` → 08-pedidos completo, 05-inventario 48/49, 07-tickets 31/32, 06-ventas completo, 04-productos 127/140, 09-reportes 0/14, 10-entrega 0/15.
- **Git:** `git diff --check` sin errores de whitespace (solo avisos LF→CRLF preexistentes); `git status --porcelain=v1` → 176 entradas (37 modificados, 139 sin seguimiento), sin staging ni operaciones destructivas. No se ejecutaron `git add`, commit, push, stash, reset, clean ni restore.
- **Cierre técnico local:** todas las pruebas disponibles pasan (827/827, 0 fallidas); se declara cierre técnico local de 08 **sin archivar** el cambio. No se iniciaron 09 ni 10. Limitaciones reales heredadas: commit ambiguo real solo inyectado; carreras con barreras artificiales; impresión física de 07 no verificada; el texto literal de las 35 condiciones HTTP originales no consta en el repo; la validación OpenSpec es estructural, no aprobación funcional.

## Auditoría extraordinaria de concurrencia — RACE-DB-01 y RACE-DB-05 (2026-11-23)

Motivo: la regresión de I1 de 09-reportes terminó 878/872/1/5 con único fallo en RACE-DB-05; las ejecuciones aisladas anteriores de esta suite habían sido 8/8, 7/8 (RACE-DB-01) y 6/8 (RACE-DB-01 y RACE-DB-05). I1 de 09 quedó aprobado funcionalmente (integración real 8/8, focales 77/77) y **no se modificó**. Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P08-RACE-AUDIT-BACKUP-20261123`, 320 archivos + `MANIFEST.sha256`, `sha256sum -c` con estado 0, sin `.env`, `.git`, `node_modules`, `coverage` ni `dist`; respaldos anteriores preservados.

- **Clasificación:** A (falso positivo de la prueba) en RACE-DB-01 y RACE-DB-05, con conducta subyacente B (carrera permitida por contrato). No hubo C (doble confirmación incompatible ni actualización perdida) ni D (fallo de aislamiento, preparación o limpieza). Los estados persistidos siempre fueron coherentes: versiones 3 y 4 para DTO distintos, actualizaciones condicionales sobre `{ status: 'pending', version }`, sin escrituras parciales.
- **Causa del fallo de prueba:** `assertSingleWinner` exigía exactamente 1 éxito y 1 rechazo `409`. Ese criterio contradice el contrato: `withTransaction` reintenta ante WriteConflict/errores transitorios, vuelve a leer el documento y puede confirmar la segunda operación sobre la versión ya incrementada. Cerrar con recepciones y editar `pending` antes de recepciones están permitidos por `01:13`, `04:22`, R06-S02, R12-S03 y R13-S02/S04.
- **Evidencia de MongoDB real (base aislada `minimarket_test_08_po_transition_races`):** RACE-DB-01 reproducido en la iteración 19/20 → recepción v3 (`received 2`, `receipts 1`) y cierre v4 con `closureOutcome short`; persistido `stock 7`, 1 `StockMovement` (`+2`, 5→7, `originRef purchaseOrders.receipt:…`), 1 `IdempotencyRecord`. RACE-DB-05 → `close` abortó por WriteConflict, `edit` confirmó v3 con `ordered 12`, el reintento de `close` releyó v3 y confirmó v4; persistido `received`, v4, `ordered 12`, `closureOutcome none`, guarda 2 (confirmación + edición), `stock 5`, 0 movimientos y 0 registros de idempotencia.
- **Corrección aplicada (solo pruebas):** en `tests/integration/purchaseOrderTransitionRaces.test.js`, `persisted()` ahora incluye `closureOutcome`; RACE-DB-01 y RACE-DB-05 sustituyen `assertSingleWinner` por aserciones de los estados finales permitidos (incluidas versiones distintas, guarda ADR-033, stock, movimientos e idempotencia); se agregaron RACE-DB-08 (recibir antes de cerrar → `short`, stock 7, 1 movimiento, 1 idempotencia) y RACE-DB-09 (editar antes de cerrar → `ordered 12`, `closureOutcome none`, guarda +1, inventario intacto). La suite pasó de 8 a 10 pruebas. **No se modificó código de producción**, `withTransaction`, `purchaseOrderService.js`, `InventoryService`, `SaleModel`, `StockMovement`, reglas comerciales, contratos 01–08, 09-reportes, Swagger ni `.env.example`.
- **Verificación focalizada:** 5 ejecuciones secuenciales de `node --test --test-concurrency=1 tests/integration/purchaseOrderTransitionRaces.test.js` → **10/10, 10/10, 10/10, 10/10 y 9/10**. El quinto fallo fue **RACE-DB-06** (`2 !== 1` en `assertSingleWinner`), mismo patrón A/B pero **fuera del alcance autorizado**, por lo que no se corrigió. Se reprodujo con instrumentación: `pending v3 ordered 12` + `cancelled v4 ordered 12`, persistido `cancelled v4 ordered 12`, guarda 1→2, stock 5, 0 movimientos y 0 idempotencia; no hay corrupción ni actualización perdida, pero la expectativa sigue siendo inválida.
- **Regresión única:** `npm test` (concurrencia 1) → **872 pruebas, 867 aprobadas, 0 fallidas, 5 omitidas**, 26 suites, `duration_ms 525964.7743`, `EXIT 0`. Incluyó las 10 pruebas de carreras y las suites de 06-ventas I2/I3/I4/I5, 07-tickets I4/I5 y 08 P3/P4/P5/P6, todas aprobadas. El total bajó de 878 a 872 porque la suite I1 Atlas de 09 quedó omitida por ausencia de `REPORTS_SALES_ATLAS_TESTS=1`/`MONGODB_URI` en ese entorno (8 pruebas menos, compensadas por las 2 nuevas: 878 + 2 − 8 = 872). Se verificó por separado con `REPORTS_SALES_ATLAS_TESTS=1 node --env-file=.env --test --test-concurrency=1 tests/integration/reportSalesAtlas.test.js` → **8/8 aprobadas, 0 fallidas**, sin secretos en el log. No se repitió la regresión para forzar verde.
- **Estado SDD:** las 54 tareas canónicas y las decisiones A–E permanecen intactas; no se archivó el cambio. `openspec validate 08-pedidos --strict`, `openspec validate 09-reportes --strict`, `openspec validate --specs`, `openspec list`, `git diff --check`, `git status` y `git diff --stat` se ejecutaron en FASE 10. Sin operaciones Git de escritura.
- **Estado tras la auditoría anterior:** RACE-DB-01 y RACE-DB-05 quedaron como «carrera segura, expectativa corregida»; RACE-DB-06 se documentó como riesgo pendiente y condición para I2. Su cierre autorizado se registra en la sección siguiente.

## Cierre de RACE-DB-06 (2026-11-23)

Corrección autorizada exclusivamente para RACE-DB-06; I2, I3, I4 y 10-entrega siguen sin iniciarse. Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P08-RACE-DB06-BACKUP-20261123`, 320 archivos + `MANIFEST.sha256`, verificado desde el directorio del respaldo con estado 0; respaldos anteriores preservados.

- **Causa:** el mismo `assertSingleWinner` de RACE-DB-01/05. Exigía un único ganador, pero `update` y `cancel` son válidos sobre `pending` sin recepciones (R06-S02, R14-S01) y `withTransaction` puede reintentar la cancelación tras WriteConflict, releer v3 y confirmar v4 (R12-S03). R06-S03 exige `409 CONFLICT` para cualquier edición posterior a la cancelación.
- **Evidencia del doble éxito secuencial:** sobre la base aislada se observó `pending v3 ordered 12` (edición) y `cancelled v4 ordered 12` (cancelación reintentada), con persistido `cancelled v4 ordered 12`, `cancelledBy` y `cancelledAt` auditados, guarda 1→2, stock 5, 0 movimientos y 0 idempotencia. También se observó el caso de un solo ganador: cancelación v3 y edición rechazada con `409 CONFLICT`, guarda sin incrementos.
- **Estados finales legales:** A) `cancelled v3`, `ordered 10`, cancelación desde v2 con edición rechazada y guarda sin incremento atribuible; B) `cancelled v4`, `ordered 12`, edición v3 + cancelación v4 reintentada, guarda +1; C) `pending v3`, `ordered 12`, edición confirmada y cancelación en `409`, guarda +1. Los tres conservan `received 0`, `receipts 0`, stock 5, 0 `StockMovement` y 0 `IdempotencyRecord`.
- **Corrección de prueba:** en `tests/integration/purchaseOrderTransitionRaces.test.js`, RACE-DB-06 sustituye `assertSingleWinner` por las tres ramas anteriores; exige versiones 3/4 cuando hay dos éxitos, `409 CONFLICT` controlado en los rechazos, `cancelledBy`/`cancelledAt` en los estados cancelados y ausencia de efectos de inventario. `persisted()` incorporó `cancelledAt` para auditar la cancelación. No se tocaron RACE-DB-01 ni RACE-DB-05, ni las barreras artificiales.
- **Resultados repetidos:** RACE-DB-06 aislado **6/6**; escenarios relacionados (RACE-DB-01/02/04/05 y ADR-033) **5/5**; suite completa de carreras **10/10 en las cinco repeticiones secuenciales**, `EXIT 0` en todas. Registro de estados por repetición: 40 iteraciones instrumentadas, casos A y B presentes en todas salvo la repetición 4 (solo A); sin stock, movimientos ni idempotencia en ninguna.
- **Regresión final única:** con `REPORTS_SALES_ATLAS_TESTS=1` y `.env` cargado, `npm test` (concurrencia 1) → **880 pruebas, 875 aprobadas, 0 fallidas, 5 omitidas**, 26 suites, `duration_ms 552405.9442`, `EXIT 0`. I1 Atlas de 09 se ejecutó dentro de la regresión con **8/8** sobre la base derivada y aislada `minimarket_test_09_reports_sales_atlas`. Las cinco omisiones son las suites opt-in conocidas (`INVENTORY_ATLAS_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `SALES_ATLAS_TESTS`), no activadas. Sin secretos en el log.
- **Limitaciones restantes:** la rama C no se reprodujo naturalmente en las 40 iteraciones instrumentadas, pero es válida según R12-S02/R14-S01 y queda cubierta por la misma aserción; las barreras siguen siendo artificiales y no cubren todos los interleavings naturales; el commit ambiguo real continúa solo inyectado. 08 permanece en 54/54 con decisiones A–E intactas y sin archivar; 09-reportes conserva I1 aprobado funcionalmente y 0/14 tareas.
## Reconciliación documental D24 — matriz individual de 56 escenarios (2026-11-27)

Sección acumulativa: reconcilia los 56 escenarios contractuales del delta con su implementación, prueba, estado y reserva. No reescribe los registros fechados de P2–P7 ni el cierre de RACE-DB-06; el delta normativo, `tasks.md` y las decisiones A–E permanecen intactos.

Leyenda: **V** verificado con ejecución directa; **S** verificado con salvedad declarada (simulación o inyección controlada, o brecha puntual de cobertura); **P** pendiente por dependencia futura; **Diferido** fuera de alcance. No se asigna V por existir 54/54 tareas.

**Recuento final real: 56/56 identificadores, 42 V / 14 S / 0 P / 0 diferidos**, sin duplicados ni omisiones. Los catorce estados S son `R04-S03`, `R10-S03`, `R11-S03`, `R11-S04`, `R12-S01`, `R12-S02`, `R12-S03`, `R12-S04`, `R12-S05`, `R14-S01`, `R14-S04`, `R15-S03`, `R17-S01` y `R17-S02`; cada uno conserva su reserva en la última columna.

Los nueve identificadores que la matriz anterior de `design.md` §14 no citaba quedan incorporados: `R03-S03`, `R05-S03`, `R07-S03`, `R07-S04`, `R08-S03`, `R10-S03`, `R15-S04`, `R16-S03` y `R17-S03`. Ocho tienen evidencia directa; `R10-S03` queda como S por la brecha puntual de cobertura descrita en su fila.

Reservas preservadas: commit ambiguo real solo inyectado; carreras unitarias con dobles y reales con barreras artificiales; rama legal C de RACE-DB-06 no capturada en 40 iteraciones; salvedades de `R11-S04` y `R12-S02`; límite BSON conservador de 12 MiB sin techo empírico; texto literal original de 35 condiciones HTTP ausente en el repositorio; `R10.3` de 05 continúa parcial y es ajena a 08; el checklist físico de Tickets sigue pendiente y no se traslada a Pedidos.

| ID | Requisito | Título literal | GIVEN / WHEN / THEN literal | Implementación | Prueba / evidencia | Estado | Reserva / dependencia |
|---|---|---|---|---|---|---|---|
| R01-S01 | R01 — Reposición a proveedores y propiedad del inventario | alcance de reposición | - **GIVEN** un administrador autenticado<br>- **WHEN** se consulta o se crea un pedido<br>- **THEN** la operación se refiere siempre a un `supplierId` y a productos de reposición, sin pedidos de clientes ni pagos a proveedores | purchaseOrderService.create/suggestions sin escrituras de stock ni pedidos de cliente | Focales P3-01/31-36; HTTP P3-08/11/18 y P5-H01 sin resultados de cliente ni pago | V | Dependencia 05; sin reserva propia |
| R01-S02 | R01 — Reposición a proveedores y propiedad del inventario | propiedad de las escrituras de inventario | - **GIVEN** una recepción de pedido<br>- **WHEN** se incrementa el stock<br>- **THEN** el incremento y el movimiento se producen mediante la operación autorizada de `InventoryService` con la sesión compartida, no desde el servicio de pedidos | InventoryService.applyStockVariations con sesión externa; purchaseOrderService no toca stock ni movimientos | tests/unit/applyStockVariations.test.js (sesión externa y $inc); P5-H01/H02 sobre Atlas aislado | V | 05 y Decisión A; sin reserva propia |
| R02-S01 | R02 — Sugerencias de reposición con stock negativo | stock negativo | - **GIVEN** un producto con `stock = -3` y `minStock = 10`<br>- **WHEN** se consultan sugerencias<br>- **THEN** el `faltante` es `13`, sin acotar el stock a cero | calculateShortage en src/utils/purchaseOrderSuggestions.js sin clamp | tests/unit/purchaseOrderSuggestions.test.js 9/9 (-3/10=13); HTTP P3-31/32 | V | 04; sin reserva propia |
| R02-S02 | R02 — Sugerencias de reposición con stock negativo | pendiente informativo, no disponible | - **GIVEN** un producto con `stock = 2`, `minStock = 10` y `pendingInOrder = 5`<br>- **WHEN** se consultan sugerencias<br>- **THEN** el `faltante` es `8`, `pendingInOrder` se muestra aparte y el stock disponible sigue siendo `2` | pendingInOrder informativo separado del faltante | 9/9 sugerencias; formalización P08-D; verificación P7-15 | V | Decisión D aprobada el 2026-11-23; algoritmo preservado |
| R02-S03 | R02 — Sugerencias de reposición con stock negativo | consulta pura y agrupada | - **GIVEN** varios productos con faltante, con cantidades fraccionarias, no seguras, pendiente negativo o totales desbordados entre los datos internos<br>- **WHEN** se ejecuta `GET /api/purchase-orders/suggestions`<br>- **THEN** se agrupan por proveedor principal, no se crea ningún pedido, no se escribe producto, stock ni movimiento, no se muta la entrada, el resultado es determinista y unos datos internos inválidos producen un error controlado clasificable como `500 INTERNAL_ERROR`, nunca como `400 VALIDATION_ERROR` imputable al cliente | calculateSuggestions pura; PurchaseOrderSuggestionDataError ante datos internos inválidos | 9/9 (fraccionarios, no seguros, pendiente negativo, overflow); HTTP P3-35/36 → 500 sin details | V | Sin escrituras ni mutación de entrada; 04 |
| R03-S01 | R03 — Proveedor principal inactivo y selección manual | advertencia y ausencia de principal | - **GIVEN** un producto cuyo proveedor principal está inactivo, o un producto sin asignación principal identificable<br>- **WHEN** se prepara una sugerencia o un pedido<br>- **THEN** si el principal está inactivo la respuesta incluye `primarySupplierInactive: true` y una advertencia visible; si falta la asignación, `primarySupplierId` es `null`, la advertencia indica claramente la ausencia, se listan las alternativas activas asociadas y no se selecciona ningún proveedor ni se crea pedido automáticamente | buildSuggestions con primarySupplierInactive, warning y alternativos activos | Unitarias de sugerencias; HTTP P3-33/34 y P3-01 | V | 04 y ADR-031; sin reserva propia |
| R03-S02 | R03 — Proveedor principal inactivo y selección manual | alternativa activa elegida por el administrador | - **GIVEN** un proveedor alternativo activo asociado al producto<br>- **WHEN** el administrador crea el pedido con ese `supplierId`<br>- **THEN** se acepta el pedido y se conserva la advertencia de cambio de proveedor | create con supplierId alternativo activo elegido por el administrador | P3-11 HTTP; P3-10/12 unitarias; P3-08 creación válida | V | 04 y ADR-031; sin reemplazo automático |
| R03-S03 | R03 — Proveedor principal inactivo y selección manual | proveedor inactivo rechazado | - **GIVEN** un proveedor inactivo<br>- **WHEN** se intenta crear o confirmar un pedido con él<br>- **THEN** se responde `400 VALIDATION_ERROR` o `409 CONFLICT` según la operación, sin escribir el pedido | assertCatalog relee proveedor en sesión; create 400 y confirm 409 sin escritura | P3-10 unitario; P4-12/13/15; HTTP purchaseOrderRoutes.test.js y purchaseOrderConfirmation.test.js; focales 71/71 y 72/72 | V | Texto literal de las 35 condiciones HTTP originales ausente en el repo (heredado, no imputable) |
| R04-S01 | R04 — Acceso exclusivo de administrador y CSRF | administrador consulta | - **GIVEN** una sesión válida de admin<br>- **WHEN** consulta sugerencias, listado y detalle<br>- **THEN** obtiene `200` con el DTO autorizado | auth/authorize('admin') en GET /suggestions, listado y detalle | P3-01/31/32/33/34/36; HTTP aislado 8/8 | V | 02 y ADR-001 |
| R04-S02 | R04 — Acceso exclusivo de administrador y CSRF | seller sin lectura | - **GIVEN** una sesión válida de seller<br>- **WHEN** intenta cualquier una de las siete rutas de pedidos<br>- **THEN** obtiene `403 FORBIDDEN` sin sugerencias, listados ni detalle | authorize('admin') en las nueve operaciones de siete rutas canónicas | P3-02/05; P4-03; P5-02; LIFE-HTTP-10 | V | 02; sin lectura de seller |
| R04-S03 | R04 — Acceso exclusivo de administrador y CSRF | autenticación y CSRF | - **GIVEN** una petición sin sesión válida o con token CSRF ausente, alterado, expirado o de otra sesión<br>- **WHEN** se envía a una ruta de pedidos<br>- **THEN** responde `401 UNAUTHORIZED` o `403 FORBIDDEN` respectivamente; los `GET` no exigen CSRF | authenticate y middleware CSRF de doble envío; GET exento | P3-03/04/05/06/07; P4-03..08; P5-02..06; LIFE-HTTP-10/11; CSRF expirado en tests/integration/authFlows.test.js y catalogSuppliers.test.js de 02 | S | Salvedad de cobertura: el token expirado se demuestra en el middleware global de 02, no en un caso HTTP propio de 08 |
| R05-S01 | R05 — Modelo `PurchaseOrder`, numeración y representación | número asignado solo al crear el borrador | - **GIVEN** el contador `purchaseOrderNumber` inicializado antes de la transacción de creación<br>- **WHEN** se crean pedidos concurrentemente en `draft`<br>- **THEN** cada pedido recibe un `orderNumber` distinto derivado de un `$inc` confirmado, sin `upsert` interno ni reasignación ante `E11000`, y la confirmación posterior a `pending` conserva el mismo número sin incrementar nuevamente el contador | ensureCounter fuera de transacción y $inc atómico sin upsert; número conservado en confirm | tests/unit/purchaseOrderNumber.test.js; P3-18 doble HTTP; P4-01/06/16/20/21/22 | V | 05; concurrencia simulada con dobles y barreras, sin E11000 natural |
| R05-S02 | R05 — Modelo `PurchaseOrder`, numeración y representación | derivación de pendiente | - **GIVEN** un ítem con `ordered = 20` y `received = 25`, con una nota de recepción con espacios extremos<br>- **WHEN** se serializa el pedido<br>- **THEN** `pending` es `0`, se conservan ambos acumulados, no se expone campo técnico de inventario ni de guarda, la recepción muestra su `note` normalizada con `trim` y el pedido no expone `note` | toPurchaseOrderDto deriva pending y sanea receipts y campos técnicos | tests/unit/purchaseOrderModel.test.js; P3-22/23/24/25; P7-12/13/14 | V | Sin campo técnico expuesto |
| R05-S03 | R05 — Modelo `PurchaseOrder`, numeración y representación | versión propia | - **GIVEN** un pedido con `version` vigente<br>- **WHEN** se edita con una versión obsoleta<br>- **THEN** se responde `409 CONFLICT` sin escritura parcial; un no-op no incrementa `version` | validator exige version >= 1; writing condicional por versión y no-op sin save | P3-27/28 unitarias; HTTP P3-22..30 (409 y no-op v2) | V | Patrón de versión heredado de 06 |
| R06-S01 | R06 — Estados y transiciones | borrador y confirmación | - **GIVEN** un pedido en `draft`<br>- **WHEN** se edita proveedor y productos respetando proveedores activos y después se confirma<br>- **THEN** la edición es válida, la confirmación lo lleva a `pending` solo desde `draft` y el `orderNumber` no se reasigna | create en draft, PATCH y confirm desde draft con número estable | P3-08/26; P4-01/02/16/20/21/22 | V | Sin dependencia adicional |
| R06-S02 | R06 — Estados y transiciones | edición de pending antes de recepciones | - **GIVEN** un pedido `pending` sin recepciones<br>- **WHEN** el admin lo edita con su versión vigente<br>- **THEN** se acepta el cambio de proveedor o de composición si el proveedor está activo (`01:9`, ADR-031); si el principal está inactivo se elige manualmente un alternativo activo asociado, sin reemplazo automático; si ya existe una recepción, se responde `409 CONFLICT` sin cambios en cantidades ni productos | PATCH de pending solo con receipts vacías, versión vigente y proveedor activo | P4-29/30/31/35; P3-30; AUD-HTTP-05/06 | V | Decisión C respaldada por 04:22; Decisión E para bloqueo |
| R06-S03 | R06 — Estados y transiciones | terminales | - **GIVEN** un pedido `received` o `cancelled`<br>- **WHEN** se intenta editar, confirmar, recibir, cerrar o cancelar nuevamente<br>- **THEN** se responde `409 CONFLICT` y no se modifica el pedido | guardas de estado terminal en editar, confirmar, recibir, cerrar y cancelar | P4-10/11; P5-F11; LIFE-HTTP-06/09; CLOSE-U07; CANCEL-U06 | V | Sin dependencia adicional |
| R07-S01 | R07 — Confirmación sin stock y guarda ADR-033 | stock intacto | - **GIVEN** un pedido `draft` con cantidades definidas<br>- **WHEN** se confirma<br>- **THEN** el estado pasa a `pending`, pero `Product.stock` y `StockMovement` permanecen sin cambios | confirm solo escribe guardas y estado, sin InventoryService | P4-01..22; P5-H01 antes de recepción; tests/integration/purchaseOrderConfirmation.test.js | V | ADR-033 y 04 |
| R07-S02 | R07 — Confirmación sin stock y guarda ADR-033 | escritura de control | - **GIVEN** un pedido multiproducto activo<br>- **WHEN** se confirma en una transacción<br>- **THEN** se incrementa `pendingOrderGuardRevision` de cada producto en orden determinista, con la misma sesión, sin alterar `version`, `updatedAt`, stock ni precio | writePendingGuards con orden determinista, misma sesión y sin tocar stock/version/updatedAt | S-01/S-02/S-04 unitarias; HTTP P4-23..28; ADR-033 en base real con finalGuard=beforeGuard+2 | V | ADR-033 |
| R07-S03 | R07 — Confirmación sin stock y guarda ADR-033 | producto inactivo | - **GIVEN** un producto del borrador que fue desactivado<br>- **WHEN** se confirma el pedido<br>- **THEN** se responde `409 CONFLICT`, no se escribe el guarda ni el pedido y no se crea movimiento | assertCatalog con conflictOnInactive dentro de la transacción de confirmación | P4-12/13/15; HTTP confirm 409 con cero movimientos; carrera desactivación frente a confirmación | V | Carreras con barreras artificiales (limitación heredada) |
| R07-S04 | R07 — Confirmación sin stock y guarda ADR-033 | confirmación repetida o terminal | - **GIVEN** un pedido ya `pending`, `received` o `cancelled`<br>- **WHEN** se intenta confirmar nuevamente<br>- **THEN** se responde `409 CONFLICT` sin escribir guardas, sin incrementar `version` ni modificar el contador de pedidos | confirm rechaza pending, received y cancelled antes de catálogo, guardas y contador | P4-10/11 iteran los tres estados; HTTP purchaseOrderConfirmation.test.js:178-190 y 199-202; terminales 6/6 | V | Preparación HTTP del caso cancelled por updateOne directo; comportamiento cubierto además en unitario |
| R08-S01 | R08 — Recepciones parciales y sucesivas | dos recepciones parciales | - **GIVEN** un pedido de 10 unidades<br>- **WHEN** se reciben 4 y después 3<br>- **THEN** `received = 7`, `pending = 3`, existen dos entradas en `receipts[]` con `originRef` generado por el servidor y `note` solo a nivel recepción, y el estado sigue `pending` | receive acumula received por producto y agrega receipts[] append-only | P5-F02/F03; P5-H02 (4+3=7, dos receipts, originRef) | V | 05 |
| R08-S02 | R08 — Recepciones parciales y sucesivas | estado inválido | - **GIVEN** un pedido en `draft`, `received` o `cancelled`<br>- **WHEN** se intenta registrar una recepción<br>- **THEN** se responde `409 CONFLICT` sin escribir stock ni movimiento | receive exige estado pending sin escribir stock ni movimientos | P5-F11; P5-H06; P6 AUD-HTTP-05/06 | V | Sin dependencia adicional |
| R08-S03 | R08 — Recepciones parciales y sucesivas | DTO inválido | - **GIVEN** cantidades decimales, cero, negativas, producto ajeno al pedido o producto duplicado en la misma recepción, o un intento de enviar `idempotencyKey`, `originRef` o nota de pedido en el cuerpo<br>- **WHEN** se envía la recepción<br>- **THEN** se responde `400 VALIDATION_ERROR` con detalle por campo y sin escrituras; la clave de idempotencia solo se acepta en la cabecera `Idempotency-Key` | validatePurchaseOrder DTO estricto y validación separada de la cabecera | purchaseOrderValidator.test.js; P5-07/08/09/10/11; P5-H05; purchaseOrderReceiptAudit.test.js; 91/91 y 11/11 | V | ADR-003 y 06 heredados |
| R09-S01 | R09 — Excedentes y conservación de solicitado/recibido | pedido 20, recibido 25 | - **GIVEN** un pedido con 20 unidades solicitadas<br>- **WHEN** se reciben 25<br>- **THEN** se registran `ordered = 20` y `received = 25`, `pending = 0` y el stock aumenta 25 | ordered y received conservados; stock incrementado solo por lo recibido | P5-H01 (20/25 → +25); AUD-06 | V | Sin dependencia adicional |
| R09-S02 | R09 — Excedentes y conservación de solicitado/recibido | excedente parcial | - **GIVEN** un pedido de 20 con recepción previa de 5<br>- **WHEN** se reciben 18 adicionales<br>- **THEN** `received = 23`, `pending = 0` y el stock aumenta solo 18 en esa operación | acumulado incremental por operación; pending derivado sin compensaciones | P5-H02 y P5-F03 (5+18=23, stock +18) | V | Sin dependencia adicional |
| R10-S01 | R10 — Movimientos auditables de recepción | trazabilidad por producto | - **GIVEN** una recepción con dos productos<br>- **WHEN** se confirma transaccionalmente<br>- **THEN** existen dos movimientos con `originRef` que identifica pedido y recepción, y sus deltas coinciden con las cantidades recibidas | applyStockVariations con movementType purchaseOrderReceipt y originRef canónico | P5-H01/H02; tests/unit/applyStockVariations.test.js y stockMovementModel.test.js | V | 05 y Decisión A; sin migración de historial |
| R10-S02 | R10 — Movimientos auditables de recepción | producto cambiado desde la confirmación | - **GIVEN** un producto del pedido inactivo o inexistente al recibir<br>- **WHEN** se intenta la recepción<br>- **THEN** se responde `409 CONFLICT` o `404 NOT_FOUND`, no se crea movimiento y no se modifica stock | revalidación de isActive y existencia dentro de la recepción | P5-F11/H06; P3-13/14; P4-12/13/15 | V | 409 o 404 según disponibilidad; sin movimientos ni stock |
| R10-S03 | R10 — Movimientos auditables de recepción | sin movimiento al confirmar | - **GIVEN** una confirmación de pedido<br>- **WHEN** se consulta el historial de inventario de sus productos<br>- **THEN** no existe movimiento generado por esa confirmación | confirm no invoca applyStockVariations; las guardas usan timestamps false | tests/integration/purchaseOrderConfirmation.test.js:225-248 y 287-288 con StockMovementModel.countDocuments({}) === 0; P5-F02; sin GET de historial posterior | S | Falta la consulta literal del WHEN: GET /api/inventory/movements?productId=... o InventoryService.listMovements tras confirmar; evidencia indirecta fuerte |
| R11-S01 | R11 — Idempotencia de recepciones | replay idéntico | - **GIVEN** una recepción confirmada con una clave enviada en la cabecera `Idempotency-Key`<br>- **WHEN** se repite la misma cabecera y carga<br>- **THEN** se devuelven el mismo `status` y el mismo cuerpo, sin nueva recepción, movimiento ni incremento de stock, y la clave no aparece en logs ni en el DTO público; el resultado persistido incluye el DTO completo del pedido actualizado devuelto por la operación original<br>- **AND** la huella se construye con `buildInventoryFingerprint({ operation: 'purchaseOrders.receipt', body: { orderId, items, note? } })`, con líneas ordenadas por `productId` y `fingerprintVersion = '1'` | buildInventoryFingerprint v1 y replay del resultado persistido | P5-F01/F04; P5-H03; AUD-01/03/04 | V | ADR-003 y 06 |
| R11-S02 | R11 — Idempotencia de recepciones | carga distinta y cabecera inválida | - **GIVEN** una clave ya usada, o una cabecera `Idempotency-Key` ausente, repetida, vacía, con más de 255 caracteres, con caracteres no admitidos o enviada como campo del cuerpo, sin aceptar `idempotencyKey` ni `originRef` en el JSON<br>- **WHEN** se envía otra carga, el mismo pedido con cantidades distintas o esa cabecera inválida<br>- **THEN** en el primer caso se responde `409 CONFLICT` sin escrituras; en el segundo se responde `400 VALIDATION_ERROR` con detalle en `Idempotency-Key` o en el campo técnico rechazado, sin escrituras | validatePurchaseOrderIdempotencyHeader y rechazo de campos técnicos en el cuerpo | P5-F05; P5-H04/H05; AUD-02; validator tests | V | ADR-003 y 06 |
| R11-S03 | R11 — Idempotencia de recepciones | reclamo concurrente | - **GIVEN** dos recepciones simultáneas con la misma clave y carga<br>- **WHEN** ambas intentan reclamar el registro único<br>- **THEN** solo una confirma la operación y la otra replaya el resultado tras relectura acotada; agotada sin resultado, responde `500 INTERNAL_ERROR` pidiendo reintentar con la misma clave. Con distinta carga, una confirma y la otra responde `409 CONFLICT` sin efectos parciales. | reclamo del registro único dentro de la transacción con relectura acotada | P5-F06 (E11000 inyectado); carreras R02/R03 con barreras; AUD-05 | S | Barreras artificiales y errores inyectados; no se reprodujo contención natural con reintentos agotados |
| R11-S04 | R11 — Idempotencia de recepciones | commit ambiguo | - **GIVEN** un commit con `UnknownTransactionCommitResult`<br>- **WHEN** se resuelve el estado de la clave<br>- **THEN** se relee el registro confirmado y se devuelve su resultado; si no hay confirmación, se responde `500 INTERNAL_ERROR` sin reejecutar la escritura de stock (cubierto con inyección controlada; el commit ambiguo real del driver no se reprodujo) | UnknownTransactionCommitResult → relectura de la clave sin reejecutar stock | P5-F07 y AUD-05 con inyección controlada | S | Commit ambiguo real del driver no reproducido; inyección controlada declarada |
| R12-S01 | R12 — Atomicidad, concurrencia y recuperación | todo o nada | - **GIVEN** una recepción multiproducto<br>- **WHEN** falla una escritura intermedia<br>- **THEN** se aborta la transacción sin acumulados, stock, movimientos ni registro idempotente confirmados | transacción única con sesión compartida y abort sin efectos parciales | P5-F09/F10; P5-H07 con fallo inyectado en StockMovementModel.create | S | Errores inyectados, no fallo natural de escritura |
| R12-S02 | R12 — Atomicidad, concurrencia y recuperación | WriteConflict y errores transitorios | - **GIVEN** reintentos agotados<br>- **WHEN** el error es un WriteConflict identificado con certeza<br>- **THEN** se responde `409 CONFLICT`; los errores transitorios o de infraestructura conservan `500 INTERNAL_ERROR`. Bajo contención artificial se verificó que un `409` no deja acumulados, stock, movimientos ni registros huérfanos; no se afirma que todas las solicitudes en carrera deban confirmarse. | withTransaction con translateWriteConflict; 409 identificado y 500 para errores transitorios | P5-F08; R01 con barrera → 409 sin acumulados ni registros; RACE-DB-06 | S | WriteConflict inyectado y barreras artificiales; rama legal C no capturada en 40 iteraciones |
| R12-S03 | R12 — Atomicidad, concurrencia y recuperación | relectura en cada reintento | - **GIVEN** una transacción que se reintenta<br>- **WHEN** otra operación modificó stock, versión o estado<br>- **THEN** se releen y revalidan todos los datos antes de reintentar, sin duplicar número de pedido, guarda de ADR-033 ni recepción | relectura y revalidación de producto, proveedor, versión y estado en cada reintento | RACE-DB-01/05/06 con expectativas corregidas; S-08/S-09; P4-34 | S | Barreras artificiales; no se afirma cobertura exhaustiva de interleavings naturales |
| R12-S04 | R12 — Atomicidad, concurrencia y recuperación | presupuesto BSON preventivo | - **GIVEN** una recepción cuya estimación de tamaño supera el límite preventivo de 12 MiB<br>- **WHEN** se envía con una clave válida<br>- **THEN** se responde `409 CONFLICT` antes de escribir stock, sin truncar ni borrar `receipts[]`; la medición incluye el `_id` que Mongoose agrega a cada recepción | estimateReceiptDocumentBytes con BSON.calculateObjectSize y techo preventivo de 12 MiB | BSON-01/02/03; P5-F12; AUD-07 | S | Límite conservador sin determinación empírica del techo real de Atlas; no se probó un documento cercano a 16 MiB |
| R12-S05 | R12 — Atomicidad, concurrencia y recuperación | medición BSON no disponible o inválida | - **GIVEN** una medición que falta, lanza o devuelve un valor que no es entero seguro<br>- **WHEN** se intenta registrar una recepción<br>- **THEN** se responde `500 INTERNAL_ERROR` sin detalles de serialización, antes de variaciones de stock, recepciones o confirmación de idempotencia; no se usa `JSON.stringify` como respaldo | fail-closed si la medición falta, lanza o devuelve valor no entero; sin JSON.stringify | BSON-04/05/06/07 con medidor inyectado | S | Objeto BSON del driver congelado: fallo de medición inyectado |
| R13-S01 | R13 — Cierre administrativo y `closureOutcome` | cierre sin recepciones | - **GIVEN** un pedido `pending` sin recepciones<br>- **WHEN** admin lo cierra con motivo<br>- **THEN** ningún producto tiene cantidades recibidas, `closureOutcome = none`, sin fingir recepción física ni crear movimiento | computeClosureOutcome y PATCH /:id/close con motivo | CLOSE-U01; LIFE-HTTP-01 | V | P5; sin movimientos |
| R13-S02 | R13 — Cierre administrativo y `closureOutcome` | cierre parcial y completo por producto | - **GIVEN** un pedido con recepciones<br>- **WHEN** se cierra<br>- **THEN** `closureOutcome = short` si al menos un producto conserva `pending > 0`, y `closureOutcome = complete` solo si todos los productos tienen `received >= ordered` | closureOutcome calculado por producto, no por sumas globales | CLOSE-U02/03/05; LIFE-HTTP-02/03/05 | V | P5 |
| R13-S03 | R13 — Cierre administrativo y `closureOutcome` | motivo y terminalidad | - **GIVEN** un cierre sin motivo o un pedido ya cerrado<br>- **WHEN** se envía `close` o una recepción posterior<br>- **THEN** se responde `400 VALIDATION_ERROR` o `409 CONFLICT` respectivamente; el estado `received` no se interpreta por sí solo como recepción física completa | close exige motivo no vacío; pedido cerrado o recepción posterior dan 409 | CLOSE-U06/07/09; LIFE-HTTP-06; HTTP 12 | V | Sin dependencia adicional |
| R13-S04 | R13 — Cierre administrativo y `closureOutcome` | excedente parcial no compensa faltante | - **GIVEN** dos productos en el pedido: A con `ordered = 10`, `received = 15` y B con `ordered = 10`, `received = 5`<br>- **WHEN** admin cierra el pedido con motivo<br>- **THEN** `closureOutcome = short` porque B conserva `pending = 5`, aunque las sumas globales sean `ordered = 20` y `received = 20` | excedente en un producto no compensa faltante en otro | CLOSE-U04; LIFE-HTTP-04; A 15-10 y B 5-10 → short | V | Sin dependencia adicional |
| R14-S01 | R14 — Cancelación sin recepciones | cancelación limpia | - **GIVEN** un pedido `pending` sin recepciones<br>- **WHEN** admin lo cancela<br>- **THEN** el estado pasa a `cancelled` y no se modifica ningún producto ni se crea movimiento; el número de pedido, las cantidades solicitadas y el historial se conservan | cancel condicional sin recepciones; sin stock, movimientos ni compensación | CANCEL-U01/02/09/10; LIFE-HTTP-08; RACE-DB-02/04/06/07 | S | Salvedad de carrera: rama legal C de RACE-DB-06 no reproducida naturalmente en 40 iteraciones; barreras artificiales |
| R14-S02 | R14 — Cancelación sin recepciones | recepción previa | - **GIVEN** un pedido con al menos una recepción<br>- **WHEN** se intenta cancelar<br>- **THEN** se responde `409 CONFLICT` y se conservan acumulados y movimientos | cancel rechaza receipts o received acumulado con 409 | CANCEL-U03/04/05; LIFE-HTTP-09 | V | Sin dependencia adicional |
| R14-S03 | R14 — Cancelación sin recepciones | cancelación repetida o terminal | - **GIVEN** un pedido `cancelled` o `received`<br>- **WHEN** se intenta cancelar nuevamente<br>- **THEN** se responde `409 CONFLICT` sin cambios | cancel repetido o sobre received/cancelled da 409 sin cambios | CANCEL-U06/07; LIFE-HTTP-09; AUD-HTTP-05/06 | V | Sin dependencia adicional |
| R14-S04 | R14 — Cancelación sin recepciones | cancelación de borrador | - **GIVEN** un pedido `draft` sin recepciones y con motivo opcional<br>- **WHEN** admin lo cancela<br>- **THEN** el estado pasa a `cancelled`, se audita el motivo si se aportó y no se incrementa stock ni se crea movimiento (Decisión B) | cancel desde draft con motivo opcional auditado | CANCEL-U01/U08; LIFE-HTTP-07; carreras de transición | S | Decisión B aprobada el 2026-11-23; comparte la salvedad de cobertura natural de RACE-DB-06 |
| R15-S01 | R15 — Adaptador real de pedidos pendientes | producto con pedido pending | - **GIVEN** un pedido `pending` que contiene el producto<br>- **WHEN** se intenta desactivar el producto<br>- **THEN** el adaptador devuelve `true` y `productService` responde `409 CONFLICT` sin escribir | pendingOrderAdapter devuelve true para pending y productService bloquea con 409 | P4-23..28 HTTP; pendingOrderAdapter.test.js; ADR-033 en base real | V | 04 y ADR-033 |
| R15-S02 | R15 — Adaptador real de pedidos pendientes | estados no bloqueantes (decisión E) | - **GIVEN** productos vinculados solo a pedidos `draft`, `received` o `cancelled`<br>- **WHEN** se consulta el puerto<br>- **THEN** devuelve `false` y la desactivación no es bloqueada por pedidos; decisión E formalizada y verificada en P4 | solo status pending bloquea; draft, received y cancelled no bloquean | P4-24/25/26/27/28; ADR-033 HTTP y base real | V | Decisión E aprobada el 2026-11-23 |
| R15-S03 | R15 — Adaptador real de pedidos pendientes | fallo del adaptador | - **GIVEN** un error de consulta, un resultado `null`, `undefined`, primitivo u objeto inesperado, un identificador inválido, un modelo o método ausente, la ausencia del adaptador o una sesión exigida que no puede asociarse<br>- **WHEN** se intenta desactivar un producto<br>- **THEN** el resultado es `unavailable` o una excepción y la operación se bloquea con `409 CONFLICT`; si la sesión no puede asociarse, no se ejecuta `lean()`; nunca se interpreta como `false` | tri-estado fail-closed; unavailable o excepción sin inferir false; sin lean() si falla la sesión | pendingOrderAdapter.test.js 22/22; carrera F inyectada; HTTP 23-28 | S | Errores de consulta y sesión no asociable inyectados: simulación controlada |
| R15-S04 | R15 — Adaptador real de pedidos pendientes | independencia de módulos | - **GIVEN** el wiring de servicios<br>- **WHEN** se construyen los servicios<br>- **THEN** `productService` no importa servicios de 08, la prioridad es explícito > adaptador real de 08 > `unavailable`, y no se modifica `Product` | servicesContainer inyecta el adaptador real sin importaciones cruzadas; prioridad explícito > real > unavailable | tests/unit/servicesContainer.test.js:101-151 (inspección del grafo); P4-AUD-16/18 | V | Comentario obsoleto en src/services/pendingOrderPort.js:4-6,19 (texto, no conducta) |
| R16-S01 | R16 — Contrato HTTP, errores y documentación | inventario de rutas | - **GIVEN** la aplicación con el módulo implementado<br>- **WHEN** se revisan las rutas registradas<br>- **THEN** aparecen exactamente las siete rutas canónicas y ninguna alternativa propia | router con siete rutas canónicas y nueve operaciones; sin rutas propias alternativas | P7-01/02; inspección de rutas; HTTP P3/P4/P5/P6 | V | Sin dependencia adicional |
| R16-S02 | R16 — Contrato HTTP, errores y documentación | sobre de errores | - **GIVEN** validaciones, conflictos o errores internos<br>- **WHEN** se responde una petición<br>- **THEN** el cuerpo es `{ error: { code, message, details: [] } }` con códigos `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT` o `INTERNAL_ERROR`, sin `422`, `stack`, tokens ni datos internos | sobre ADR-008 con seis códigos, details arreglo, sin 422 ni datos internos | P3-09/15; P4-09; P5-13/14; P7-18 | V | Texto literal de las 35 condiciones HTTP originales ausente (heredado) |
| R16-S03 | R16 — Contrato HTTP, errores y documentación | documentación | - **GIVEN** la implementación completada<br>- **WHEN** se publica Swagger<br>- **THEN** las siete rutas, los roles, la cabecera de idempotencia y las respuestas de error están documentadas; `.env.example` y README se actualizan solo si corresponde | src/docs/openapi.js publica pedidos; README actualizado | P7-01..P7-20; suite 31/31; 407 $ref resueltos y 0 faltantes; tasks.md:210-213 | V | .env.example sin cambios por no introducir variables ni dependencias |
| R17-S01 | R17 — No regresión y límites del cambio | regresión | - **GIVEN** las suites vigentes de 04/05/06/07<br>- **WHEN** se ejecuta la regresión tras implementar 08<br>- **THEN** no aparecen fallas nuevas atribuibles a pedidos y se registran comandos, resultados y limitaciones reales | regresión de 04/05/06/07 sin fallas nuevas atribuibles a pedidos | npm test 880/875/0/5 EXIT 0; I1 Atlas de 09 8/8; regresión D9 1066/1066 EXIT 0 | S | Salvedad documental: cinco suites opt-in se ejecutaron por separado en sus rondas; D24 no repite la regresión |
| R17-S02 | R17 — No regresión y límites del cambio | límites de alcance | - **GIVEN** el contrato de este cambio<br>- **WHEN** se revisan modelo, rutas y documentación<br>- **THEN** no existen cliente, checkout, pago, factura, ARCA ni compra automática, y no se modificaron 04, 05, 06, 07, `withTransaction` ni OpenAPI en esta ronda documental | alcance limitado a reposición; sin cliente, pago, factura, ARCA ni compra automática | Revisión de modelo, rutas y OpenAPI; P7-01/02; 54/54 tareas y decisiones A–E intactas | S | Salvedad de redacción: «no modificar OpenAPI en esta ronda documental» debe leerse con las extensiones autorizadas de P5 (enum) y P7 (publicación) |
| R17-S03 | R17 — No regresión y límites del cambio | valor de la validación | - **GIVEN** `openspec validate 08-pedidos --strict`<br>- **WHEN** la validación es exitosa<br>- **THEN** se interpreta como consistencia estructural de la especificación, no como aprobación funcional de las decisiones pendientes A, B, D o E | validación OpenSpec interpretada como consistencia estructural, no aprobación funcional | design.md:167 y 217; tasks.md:100/215/218; openspec validate 08-pedidos --strict ejecutado con éxito | V | A, B, D y E ya aprobadas; el adjetivo «pendientes» se conserva como texto histórico |
