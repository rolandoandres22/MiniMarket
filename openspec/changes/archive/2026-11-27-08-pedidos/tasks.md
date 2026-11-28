# Tareas: Sugerencias, pedidos y recepciones

Convención: `[x]` para tareas de P1–P7 efectivamente ejecutadas y verificadas. P2 se ejecutó con autorización explícita; no habilita endpoints HTTP. P4 se ejecutó con la decisión E formalizada en `design.md` y `reference/07-registro-de-decisiones.md`; P6 con la decisión B formalizada en `design.md`. La decisión D se aprobó formalmente el 2026-11-23 (no descontar `pendingInOrder`) y se formalizó en P7 sin modificar el algoritmo existente. P7 se completó y verificó el 2026-11-23 (54/54); no se archivó el cambio.

## P1 — Formalización documental (completada)

- [x] Verificar fuentes originales, ADR y fichas 04–07; confirmar que `reference/specs/` no existe.
- [x] Verificar permisos: los siete endpoints de `03:33-39` son `admin`-only, incluidas las consultas; `seller` no tiene lectura de pedidos.
- [x] Corregir `proposal.md`: dependencias reales 04/05/utilidades/06 con cierre técnico local; 07 no bloquea y no está archivado.
- [x] Redactar `design.md`: modelo, invariantes, índices, estados, sugerencias, recepciones, idempotencia, ADR-033 y contrato HTTP.
- [x] Redactar los 17 requisitos SHALL y sus escenarios verificables en `specs/pedidos-reposicion/spec.md`.
- [x] Construir la matriz requisito → escenario → implementación prevista → prueba → dependencia (`design.md` §14).
- [x] Organizar los incrementos P2–P7 y registrar las decisiones pendientes A–E.
- [x] Actualizar `modules/08-pedidos.md` con estado, trazabilidad, decisiones y evidencia documental.
- [x] Registrar en `reference/07-registro-de-decisiones.md` solo propuestas/decisiones identificadas como de 08.
- [x] Ejecutar las siete validaciones documentales autorizadas y revisar el diff sin `git add`.

## P2 — Modelo, numeración, validadores y sugerencias puras (completado)

Dependencia: P1 documental; 04 y 05 funcionales. No modifica 04 ni 05.

- [x] Crear `PurchaseOrderModel` con estados, ítems con `ordered`/`received`, `receipts[]`, cierre, auditoría, `version` e índices del diseño §5.
- [x] Preparar la clave `purchaseOrderNumber` reutilizando `ensureCounter` con `{ key }`, sin modificar contadores de ventas ni `withTransaction`. El número se asigna solo al crear el pedido en `draft`; la futura transacción de creación de P3 aplicará `$inc` sin `upsert`, y la confirmación de P4 no reasigna ni incrementa el contador. En P2 se prueba la clave y la asignación con dobles, sin persistencia real.
- [x] Implementar validadores estrictos de DTO: proveedor, ítems, enteros seguros, campos desconocidos, `note` solo de recepción, cabecera `Idempotency-Key` separada y rechazo de campos técnicos (`idempotencyKey`, `originRef`).
- [x] Implementar la función pura de sugerencias: `faltante = max(0, minStock - stock)`, sin clamp, con `pendingInOrder` informativo, validación entera estricta, error interno controlado, sin fallback de proveedor principal y detección de principal inactivo o ausente.
- [x] Pruebas unitarias: `-3`/`10` → `13`; `-5`/`10` → `15`; pendiente no sumado al stock; agrupación por proveedor; sin escrituras.
- [x] Comprobar que no se generan pedidos automáticos ni se deducen cantidades en camino del faltante.

## P3 — Consultas y borradores HTTP (completado)

Dependencia: P2. Las cinco tareas canónicas están ejecutadas y verificadas. Al cierre de P3 la edición de `pending` **no** estaba habilitada: respondía `409 CONFLICT` controlado hasta el adaptador ADR-033 de P4, por lo que R06-S02 permanecía pendiente sin marcar artificialmente. P4 habilitó R06-S02 con la decisión E formalizada.

- [x] Implementar `GET /suggestions`, `POST /`, `GET /`, `GET /:id` y `PATCH /:id` para admin.
- [x] Aplicar CSRF de ADR-001 en mutaciones; `GET` exento; JWT y sesión revocable.
- [x] Responder `400/401/403/404/409/500` con sobre ADR-008, sin `422` ni campos técnicos.
- [x] Pruebas HTTP de los cinco endpoints, roles, versión obsoleta y proveedor alternativo manual.
- [x] Verificar que `seller` recibe `403` también en las tres consultas.

## P4 — Confirmación y guarda ADR-033 (completado y verificado el 2026-11-23)

Dependencia: P3. Decisión E formalizada: solo `pending` bloquea la desactivación; `draft`, `received` y `cancelled` no. No se reescribió ADR-033.

- [x] Implementar `PATCH /:id/confirm` con validación transaccional de productos y proveedor activos. Relectura en sesión, `version + 1`, `409` en repetidas/terminales y catálogo cambiado; admin, JWT vigente y CSRF (`tests/unit/purchaseOrderRoutes.test.js`, `tests/integration/purchaseOrderConfirmation.test.js`).
- [x] Escribir `Product.pendingOrderGuardRevision` por producto, en orden determinista (IDs ordenados y únicos), con `$inc` condicional `isActive: true` y comprobación de efectividad, antes de persistir el pedido `pending` en la misma transacción. Sin stock, movimientos ni datos comerciales (`tests/unit/purchaseOrderService.test.js`, HTTP 12–22, carrera C).
- [x] Verificar que la confirmación conserva el `orderNumber` asignado al crear el `draft` y no incrementa nuevamente el contador. Sin `Counter`, `orderNumber`, precios ni cantidades recibidas en la escritura (HTTP 19–20, carrera D).
- [x] Crear y registrar el adaptador real `hasPendingOrders` en `createServices`, consultando `{ status: 'pending', 'items.productId': productId }` con `limit(1)` y `session`, tri-estado fail-closed; prioridad explícito > real > `unavailable` sin importar servicios de 08 desde `productService` (`src/services/pendingOrderAdapter.js`, `tests/unit/pendingOrderAdapter.test.js`, HTTP 23–28, carrera F).
- [x] Habilitar edición de `pending` sin recepciones: admin, `version` vigente, validación transaccional y guarda sobre la unión original ∪ nueva, sin stock ni movimientos. Con recepción previa → `409` (`04:22`, HTTP 29–32, carreras B y E).
- [x] Pruebas reales y declaración condicionada: focales 72/72; HTTP aislado 5/5 más P3 8/8; carreras A–F 6/6 sobre base Atlas aislada con `PURCHASE_ORDER_RACE_TESTS=1`; regresión completa 698 pruebas, 694 aprobadas, 0 fallidas, 4 omitidas. No se declara la garantía extremo a extremo sin base transaccional real: A–E usan sesiones y reintentos reales de Atlas; F queda marcada como simulación de fallo inyectado, no carrera natural.

## P5 — Recepciones idempotentes y transaccionales (implementado y verificado el 2026-11-23)

Dependencia: P4. Decisión A aprobada: `purchaseOrderReceipt`, sin migrar ni reinterpretar movimientos históricos. Extensión mínima autorizada en 05: la operación participante `applyStockVariations` acepta ese tipo con sesión externa obligatoria, sin transacción propia, `endSession` ni `IdempotencyRecord`.

- [x] Definir el tipo de movimiento autorizado (`entry` con `originRef` o `purchaseOrderReceipt`) y la operación participante de 05; no modificar 05 sin autorización.
- [x] Implementar `POST /:id/receipts` con validación estricta, parciales, sucesivas y excedentes.
- [x] Calcular huella canónica con `orderId`, scope `purchaseOrders.receipt:<userId>` y `fingerprintVersion = '1'`.
- [x] Confirmar en una sola transacción: acumulados, `receipts[]`, stock, movimientos y resultado de idempotencia.
- [x] Implementar replay, `409` por carga distinta, `E11000` acotado, commit ambiguo sin reejecución y WriteConflict identificado.
- [x] Pruebas: 20/25 → `received = 25`, `pending = 0`, stock +25; reintentos sin doble incremento; rollback; producto inactivo rechazado.

### Evidencia de P5 (2026-11-23)

- Pruebas unitarias focales P5: 12/12 en `tests/unit/purchaseOrderReceipt.test.js`. Focales ampliadas: `node --test --test-concurrency=1 tests/unit/purchaseOrderReceipt.test.js tests/unit/purchaseOrderRoutes.test.js tests/unit/openapiContracts.test.js tests/unit/applyStockVariations.test.js tests/unit/purchaseOrderValidator.test.js tests/unit/purchaseOrderService.test.js` → 91/91, 0 fallidas.
- HTTP real sobre MongoDB Atlas aislado: `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js` → 11/11, 0 fallidas, ~50,56 s; 7 flujos HTTP y 4 carreras reales.
- Regresión completa única: `npm test` (concurrencia 1) → 742 pruebas, 737 aprobadas, 0 fallidas, 5 omitidas, 385331,6598 ms. Las omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin su flag. No se cuentan como aprobadas.
- Bajo barrera artificial en la escritura del pedido, un `WriteConflict` agotado produjo un `409 CONFLICT` sin efectos parciales; la suite verifica que los acumulados, stock, movimientos y registros de idempotencia corresponden solo a las operaciones confirmadas. No se afirma que todas las solicitudes concurrentes deban tener éxito.
- Swagger: única sincronización mínima autorizada, el enum de `StockMovement`; la ruta y los esquemas de recepciones permanecen en P7. `.env.example` no cambia: no hay variables nuevas.
- No se archivó 08 ni se declaró cierre técnico local; P6 y P7 siguen pendientes.

## P6 — Cierre, cancelación y `closureOutcome` (completado y verificado el 2026-11-23)

Dependencia: P5. Decisión B formalizada: `draft → cancelled` y `pending → cancelled` sin recepciones; sin stock, movimientos ni compensaciones. Decisión D sigue pendiente e independiente.

- [x] Implementar `PATCH /:id/close` con motivo obligatorio y `closureOutcome` `none`/`short`/`complete`; estado terminal `received`.
- [x] Implementar `PATCH /:id/cancel` solo sin recepciones; sin movimientos compensatorios.
- [x] Rechazar con `409` recepciones, cierres o cancelaciones repetidas sobre estados terminales.
- [x] Resolver la decisión B antes de permitir cancelación desde `draft`.
- [x] Pruebas: cierre sin recepciones → `none`; parcial → `short`; excedente → `complete` solo si todos los productos están completos; caso A 10/15 y B 10/5 → `short`; recepción posterior → `409`.

## P7 — OpenAPI, integración, regresión y cierre técnico local (completada y verificada)

Dependencia: P6.

- [x] Documentar las nueve rutas (incluidas `/close` y `/cancel`), esquemas, cabecera `Idempotency-Key`, CSRF y respuestas ADR-008 en Swagger. Verificado: 9 operaciones bajo el tag `Pedidos`, 11 esquemas, suite OpenAPI 31/31.
- [x] Actualizar README y `.env.example` solo si hay variables nuevas; sin secretos. Verificado: README al día con P6/P7; `.env.example` sin cambios (P7 no introdujo variables ni dependencias).
- [x] Ejecutar regresión de 04/05/06/07 y registrar comandos, aprobadas, fallidas y omitidas. Verificado: `npm test` (concurrencia 1) → 832/827/0/5, 25 suites, `duration_ms 501286.0848`.
- [x] Completar matriz de evidencia del módulo, fecha y limitaciones reales. Verificado: `design.md` §14/§15, esta sección, `modules/08-pedidos.md` y `reference/07-registro-de-decisiones.md` actualizados el 2026-11-23.
- [x] Declarar cierre técnico local solo si todas las pruebas disponibles pasan; **no archivar** el cambio sin autorización. Verificado: 827/827 disponibles aprobadas, 0 fallidas; cierre técnico local declarado sin archivar.

## Decisiones: estado de aprobación e implementación

- [x] **A** — Tipo de movimiento de recepción. **Aprobada e implementada en P5 (2026-11-23):** `purchaseOrderReceipt` en el enum de `StockMovement`, sin migrar ni reinterpretar historial; extensión mínima de la operación participante de `InventoryService`. La alternativa `entry` + `originRef` queda descartada.
- [x] **B** — Cancelación desde `draft`. **Aprobada formalmente e implementada en P6 (2026-11-23):** `draft → cancelled` y `pending → cancelled` solo sin recepciones; `received`/`cancelled` y cualquier `received > 0` o `receipts[]` se rechazan con `409`; sin stock, movimientos ni compensaciones. Motivo opcional auditado como `cancellationReason` conforme a `design.md` y `04:22`.
- [x] **C** — Edición de `pending` antes de recepciones: respaldada por `04:22`; implementada y verificada en P4.
- [x] **D** — Descuento de cantidades en camino de la sugerencia. **Aprobada formalmente por el usuario el 2026-11-23: no descontar, solo mostrar.** Se conserva `faltante = max(0, minStock - stock)` y el algoritmo de P2/P3 sin cambios; `pendingInOrder` no se suma al stock ni se resta del faltante. Evidencia: `tests/unit/purchaseOrderSuggestions.test.js` 9/9 y comprobación explícita `-3`/`10` → `13`, `2`/`10` → `8`, `10`/`10` → `0`; stock 10/min 10/pending 99 no genera sugerencia ni deducción.
- [x] **E** — Alcance del bloqueo de desactivación. Aprobada e implementada en P4: solo `pending` bloquea; `draft`, `received` y `cancelled` no. La casilla se regulariza ahora para reflejar el estado real; ADR-033 no se reescribió.

## Validación SDD documental de esta ronda

- [x] `openspec validate 08-pedidos --strict`.
- [x] `openspec validate --specs`.
- [x] `openspec instructions apply --change 08-pedidos --json`.
- [x] `openspec list`.
- [x] `git diff --check`, `git status` y `git diff --stat`.
- [x] No ejecutar `npm test`: no se modificó código (esta casilla corresponde solo a P1).

## Validación SDD de P2 (2026-11-22)

Evidencia registrada sin agregar casillas, para preservar el total canónico de 54 tareas:

- Pruebas focales de las cuatro suites nuevas: 20/20 aprobadas.
- Regresión completa `npm test` con concurrencia 1: 627 totales, 624 aprobadas, 0 fallidas, 3 omitidas.
- `openspec validate 08-pedidos --strict` → válido.
- `openspec validate --specs` → 3/3.
- `openspec instructions apply --change 08-pedidos --json` → 22/54, estado `ready`.
- `openspec list` → P3–P7 permanecen sin marcar.
- `git diff --check` sin errores; `git status` sin `git add`, commit ni restore.

### Auditoría correctiva de P2 (2026-11-22)

Evidencia adicional sin agregar casillas, para preservar el total canónico de 54 tareas:

- Pruebas focales tras las correcciones: 26/26 aprobadas, 0 fallidas (~0,83 s).
- Regresión completa `npm test` (concurrencia 1): 633 totales, 630 aprobadas, 0 fallidas, 3 omitidas (~307,46 s); las omisiones son las mismas de partida (Atlas de inventario y carreras Atlas de productos y ventas).
- `openspec validate 08-pedidos --strict` → válido tras acortar los enunciados R02, R03, R05 y R11; los detalles se conservan en escenarios existentes, sin cambiar el número de 52.
- `openspec validate --specs` → 3 especificaciones, 0 fallos.
- `openspec instructions apply --change 08-pedidos --json` → 22/54, estado `ready`.
- `openspec list` → P3–P7 permanecen sin marcar.
- `git diff --check` sin errores de whitespace (solo avisos LF→CRLF del entorno Windows); `git status` sin staging, commit, push, stash, reset, clean ni restore.

## Validación SDD de P3 (2026-11-23)

Evidencia registrada sin agregar casillas, para preservar el total canónico de 54 tareas:

- Pruebas focales de las siete suites de 08: **71/71 aprobadas, 0 fallidas, 0 omitidas** (~24,18 s). Incluyen P2 sin cambios, unitarias puras, HTTP con dobles e integración real sobre MongoDB aislado.
- Numeración concurrente real: cinco `POST` simultáneos sobre base aislada con transacciones → cinco números distintos, `Counter.sequence = 5` y cinco borradores persistidos. No se usaron mocks para esta afirmación.
- Regresión completa `npm test` (concurrencia 1): **678 pruebas, 675 aprobadas, 0 fallidas, 3 omitidas**, 331,82 s. Las omisiones son las mismas de partida; el incremento de 45 pruebas corresponde a P3.
- `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 27/54, 27 restantes, `ready`; `openspec list` → 08-pedidos 27/54, 09 y 10 en 0.
- `git diff --check` → corregida la línea en blanco al final de `modules/08-pedidos.md`; `git status`/`git diff --stat` → sin staging ni operaciones destructivas. Quedan solo avisos LF→CRLF preexistentes.
- R06-S02 sigue pendiente: `PATCH` sobre `pending` responde `409 CONFLICT` con mensaje ADR-033. No se escribió `Product.pendingOrderGuardRevision`, no se implementó `hasPendingOrders` y no se marcaron decisiones A, B, D ni E.

## Auditoría correctiva de P4 (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo 54:

- Hallazgo: el adaptador real devolvía `false` ante `null`/`undefined`, no exigía un resultado arreglo y no garantizaba la sesión. Corrección: `createPendingOrderQuery` valida `find`, `limit` y `lean`, asocia la misma `session` recibida antes de ejecutar y solo considera `false` un arreglo vacío; cualquier otra forma, error, ID inválido o sesión no aplicable devuelve `unavailable` sin `lean()`.
- Contrato exacto verificado: `[]` → `false`; arreglo no vacío → `true`; `null`, `undefined`, primitivos, objetos inesperados, errores de MongoDB, ID inválido, modelo o método ausente y sesión no garantizable → `unavailable`. Filtro `{ status: 'pending', 'items.productId': productId }`, `limit(1)`, solo lectura, sin transacciones propias, sin importaciones circulares y sin exponer errores de infraestructura; el puerto público no cambió.
- Focales: adaptador **22/22** (`tests/unit/pendingOrderAdapter.test.js`, conserva las 5 pruebas originales y agrega 18 casos AUD); desactivación **27/27** (`tests/unit/productService.status.test.js` con `tests/integration/productRoutes.test.js`), 0 fallidas.
- Regresión única: `npm test` → **715 pruebas, 711 aprobadas, 0 fallidas, 4 omitidas**, 381940,101 ms (~381,94 s), concurrencia 1, sin `PURCHASE_ORDER_RACE_TESTS`. Las carreras A–E no se reejecutaron; F sigue siendo simulación de fallo inyectado.
- Validaciones: `openspec validate 08-pedidos --strict` → válido; se acortó R15 a 427 caracteres y sus detalles quedaron en R15-S03, conservando 17 requisitos y los 53 escenarios actuales (52 al cierre de P2); `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 33/54, `ready`; `openspec list` → 08-pedidos 33/54, 09 0/14 y 10 0/15.
- Git: `git diff --check` sin errores de whitespace (solo avisos LF→CRLF preexistentes); `git status --short` → 165 entradas (37 modificados, 128 sin seguimiento), sin staging ni operaciones destructivas.
- Respaldo previo a P4: 295 archivos y 58 directorios, sin `.git`/`node_modules`/`coverage`/`dist` ni `.env`/`.pem`/`.key`, sin manifiesto ni checksum; no incluye los cuatro archivos nuevos de P4: `src/services/pendingOrderAdapter.js`, `tests/integration/purchaseOrderConfirmation.test.js`, `tests/integration/purchaseOrderRaces.test.js` y `tests/unit/pendingOrderAdapter.test.js`.
- Decisión A sigue pendiente: se recomienda `purchaseOrderReceipt` por trazabilidad explícita, condicionado a autorizar el cambio en 05; la alternativa `entry` + `originRef` evita ampliar el enum pero mezcla naturalezas. Ambas exigen la operación participante de `InventoryService`. B y D continúan pendientes; E permanece aprobada e implementada en P4. P5 no se autorizó.

## Validación SDD de P5 (2026-11-23)

Evidencia registrada sin agregar casillas; el total canónico sigue siendo 54:

- Focales P5: 12/12 en la suite nueva; focales ampliadas 91/91; HTTP real y carreras 11/11; regresión única `npm test` → 742/737/0/5, 385331,6598 ms (detalles en la sección «Evidencia de P5»).
- `openspec validate 08-pedidos --strict` → válido tras acortar R11 y R12 a ≤500 caracteres y mover el detalle de huella, `E11000`, contención y presupuesto BSON a escenarios nuevos o existentes; se conservan 17 requisitos y ahora 54 escenarios. `openspec validate 05-inventario --strict` → válido tras acortar «Saldo inicial del producto y responsabilidad del inventario» y «Registro de movimiento observable», con la extensión de 08-P5 documentada en escenarios.
- `openspec validate --specs` → 3 especificaciones, 0 fallos. `openspec instructions apply --change 08-pedidos --json` → 42/54, 12 restantes, `ready`. `openspec list` → 08-pedidos 42/54, 05-inventario 48/49, 07-tickets 31/32, 06-ventas completo, 04-productos 127/140, 09-reportes 0/14, 10-entrega 0/15.
- Git: `git diff --check` sin errores de whitespace (solo avisos LF→CRLF del entorno Windows); `git status --porcelain=v1` → 167 entradas (37 modificados, 130 sin seguimiento), sin staging ni operaciones destructivas; `git diff --stat` → 37 archivos, 8301 inserciones y 566 borrados. El incremento respecto de P4 corresponde a los dos archivos nuevos de P5 y a la documentación.
- Respaldo previo a P5: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P5-BACKUP-20261123`, 298 archivos con `MANIFEST.sha256`, `sha256sum -c` estado 0, `EXCLUDED_DIRS=0` y `SECRET_NAMES=0`.
- A quedó aprobada e implementada en P5; B y D siguen pendientes. P6 y P7 no se implementaron; no se archivó 08 ni se declaró cierre técnico local. El informe final se entrega sin continuar automáticamente.

## Auditoría correctiva final de P5 (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo 54 y P6/P7 no se marcaron.

- Hallazgos: A-01 y A-06 sin defecto; A-02/A-03/A-04 brechas de cobertura cerradas; A-05 corregido con `mongoose.mongo.BSON.calculateObjectSize` y respaldo UTF-8; A-07 sin defecto. No se modificó `withTransaction`, OpenAPI ni contratos de 06/07.
- Pruebas nuevas: `tests/unit/purchaseOrderReceiptAudit.test.js` (AUD-01..AUD-08) y `tests/integration/purchaseOrderReceiptAudit.test.js` (AUD-HTTP-01..AUD-HTTP-04), con base aislada `minimarket_test_08_po_receipts_audit`.
- Focales: `node --test --test-concurrency=1 tests/unit/purchaseOrderReceiptAudit.test.js tests/unit/purchaseOrderReceipt.test.js tests/unit/applyStockVariations.test.js` → 27/27 aprobadas; HTTP real: `node --test --test-concurrency=1 tests/integration/purchaseOrderReceiptAudit.test.js` → 4/4 aprobadas.
- Regresión final: `npm test` (concurrencia 1) → 754 pruebas, 749 aprobadas, 0 fallidas, 5 omitidas, 415085,7467 ms. Las omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin su flag (11/11 en su ejecución separada original).
- Validaciones: `openspec validate 08-pedidos --strict` y `openspec validate 05-inventario --strict` → válidos; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 42/54; `openspec list` → 08 42/54, 05 48/49, 07 31/32, 06 completo, 04 127/140, 09 0/14, 10 0/15; `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF).
- Respaldo previo preservado y reverificado: `TP-FINAL-P5-BACKUP-20261123`, 299 archivos y `sha256sum -c MANIFEST.sha256` con estado 0. Archivos posteriores: las dos suites P5 originales y las dos suites de auditoría. Copia recuperable posterior a P5 propuesta, no ejecutada.
- Decisión B: recomendación no implementada de permitir `draft → cancelled` sin stock ni movimientos, condicionada a la aprobación formal; `closureOutcome` por cantidades (`none`/`short`/`complete`) sin inferirse del estado `received`. D sigue pendiente e independiente. No se archivó 08 ni se declaró cierre técnico local.

## Evidencia de P6 (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo 54. Las cinco tareas de P6 y la decisión B se marcaron en su sección; P7 y la decisión D permanecen `[ ]`.

- Corrección BSON: `estimateReceiptDocumentBytes(order, receipt, bson = BSON)` mide con `mongoose.mongo.BSON.calculateObjectSize` e incluye el `_id` que Mongoose agrega a cada recepción (divergencia medida: 17 B). Sin API, con excepción o con resultado no entero seguro → `500 INTERNAL_ERROR` sin detalles, antes de stock, recepciones o idempotencia; se eliminó el respaldo `JSON.stringify`. El parámetro `bson` solo se inyecta en pruebas; el límite de 12 MiB y la conservación del historial quedan intactos.
- Dos pruebas HTTP de estados terminales P5: `tests/integration/purchaseOrderReceiptAudit.test.js` AUD-HTTP-05 (`received`) y AUD-HTTP-06 (`cancelled`) → `409` sin stock, movimientos, receipts, versión ni `IdempotencyRecord`. Suite → **6/6**.
- Cierre y cancelación: DTOs estrictos, `computeClosureOutcome`, `assertCleanForCancellation`, `close`/`cancel` transaccionales, handlers y rutas `PATCH /:id/close` y `PATCH /:id/cancel` con CSRF; `cancellationReason` opcional en el modelo. Sin stock, movimientos, contador ni guardas de ADR-033.
- Unitarias: BSON **7/7**; `purchaseOrderClosure.test.js` + `purchaseOrderCancellation.test.js` **21/21**; `purchaseOrderTransitionRaces.test.js` **8/8**.
- Focales conjuntas: `node --test --test-concurrency=1 tests/unit/purchaseOrderBsonBudget.test.js tests/unit/purchaseOrderReceiptAudit.test.js tests/unit/purchaseOrderClosure.test.js tests/unit/purchaseOrderCancellation.test.js tests/unit/purchaseOrderTransitionRaces.test.js tests/integration/purchaseOrderReceiptAudit.test.js tests/integration/purchaseOrderLifecycle.test.js` → **62 pruebas, 62 aprobadas, 0 fallidas**, 74031,7369 ms, `EXIT 0`.
- HTTP real: `node --test --test-concurrency=1 tests/integration/purchaseOrderLifecycle.test.js` → **12/12**, ~47,58 s, sobre `minimarket_test_08_po_lifecycle`.
- Carreras reales: `timeout --signal=TERM 120s node --test --test-concurrency=1 tests/integration/purchaseOrderTransitionRaces.test.js` → **8/8**, ~19,77 s, `EXIT 0`, sobre `minimarket_test_08_po_transition_races`. El `timeout` se usó porque una ejecución intermedia dejó MongoDB abierto por un `disconnectTestDb` faltante; corregido, la suite termina sola.
- Regresión completa única: `npm test` → **812 pruebas, 807 aprobadas, 0 fallidas, 5 omitidas**, 490221,5563 ms, concurrencia 1, `EXIT 0`. El incremento respecto de la auditoría P5 (754/749/0/5) son 58 pruebas nuevas. Las cinco omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin su flag, ejecutada por separado en su ronda (11/11).
- Validaciones: `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → **48/54**, 6 restantes (cinco de P7 y la decisión D), `ready`; `openspec list` → 08-pedidos 48/54, 05-inventario 48/49, 07-tickets 31/32, 06-ventas completo, 04-productos 127/140, 09-reportes 0/14, 10-entrega 0/15.
- Git: `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF preexistentes en Windows); `git status --porcelain=v1` → 176 entradas (37 modificados, 139 sin seguimiento); `git diff --stat` → 37 archivos, 8400 inserciones y 566 borrados en archivos con seguimiento. No se ejecutaron `git add`, commit, push, stash, reset, clean ni restore.
- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P6-BACKUP-20261123`, 303 archivos, `sha256sum -c MANIFEST.sha256` con estado 0, sin secretos ni carpetas prohibidas. No se borró respaldo alguno.
- Hallazgos y limitaciones: el objeto BSON del driver está congelado, por eso la falla de medición se prueba con un medidor inyectado; el commit ambiguo real no se reprodujo. Las carreras unitarias usan dobles y las reales barreras artificiales: no se afirma cobertura exhaustiva de interleavings naturales. ADR-033 se verificó en base real: solo `pending` bloquea, `finalGuard = beforeGuard + 2` y cierre/cancelación no decrementan la guarda. Swagger, README y `.env.example` siguen en P7; no se archivó 08 ni se declaró cierre técnico local.
- El texto literal de las 35 condiciones HTTP originales no consta en el repositorio: la trazabilidad previa se reconstruyó de contratos, delta y pruebas, y esa limitación ya fue informada.

## Formalización de P08-D (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo 54. La casilla de la decisión D se marcó con la evidencia siguiente; las cinco tareas de P7 permanecen `[ ]` hasta su verificación individual.

- Aprobación: el usuario aprobó formalmente P08-D el 2026-11-23 con la recomendación existente: **no descontar** `pendingInOrder` de la sugerencia; solo mostrarlo. Fundamento: `reference/04-datos-y-reglas.md:21` exige mostrar lo pendiente aparte y no tratarlo como stock disponible; descontarlo alteraría la semántica de la fórmula autorizada `faltante = max(0, minStock - stock)` (`01:11`, `05:16`).
- Implementación: ninguna modificación del algoritmo. `src/utils/purchaseOrderSuggestions.js` ya cumplía la decisión desde P2/P3; se preservó tal cual. Solo se actualizaron documentos: `design.md` (§6, §11, §14), esta casilla, `modules/08-pedidos.md`, `proposal.md` y `reference/07-registro-de-decisiones.md`.
- Verificación previa a la formalización: `node --test --test-concurrency=1 tests/unit/purchaseOrderSuggestions.test.js` → **9/9 aprobadas, 0 fallidas**. Comprobación explícita con `calculateShortage` y `buildReplenishmentSuggestions`: `-3`/`10` → `13`; `2`/`10` → `8`; `10`/`10` → `0`; producto con stock 10, minStock 10 y pending 99 no genera sugerencia ni deducción alguna.
- La delta spec no requirió cambios: R02-S02 ya fija `faltante = 8` con `pendingInOrder = 5` mostrado aparte, coherente con la decisión aprobada.
- Respaldo previo a P7 verificado antes de estas ediciones: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P7-BACKUP-20261123`, 311 archivos + `MANIFEST.sha256`, `sha256sum -c` con estado 0, 0 carpetas excluidas, 0 nombres secretos; las seis suites nuevas de P6 presentes. Respaldos P5/P6 preservados y P6 reverificado con estado 0.

## Validación SDD de P7 (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo 54. Las cinco tareas de P7 se marcaron en su sección con esta evidencia; la decisión D ya estaba formalizada. No se archivó 08.

- OpenAPI: `src/docs/openapi.js` publica las siete rutas canónicas de `03:33-39` (nueve operaciones HTTP) bajo el tag `Pedidos`, con 11 esquemas nuevos, cabecera `Idempotency-Key` solo en recepciones, CSRF en mutaciones, `429` en las nueve y sobre ADR-008 sin `422`. Verificado por import: 9 operaciones, 407 `$ref` resueltos, 0 faltantes. La única ocurrencia literal de `422` (descripción del tag) se refraseó; las citas de fuente `04:22` no contienen el substring.
- Suite OpenAPI: `node --test --test-concurrency=1 tests/unit/openapiContracts.test.js` → **31/31 aprobadas, 0 fallidas**. Son 11 contratos congelados de 01–07 (contadores globales ampliados legítimamente 40→49 operaciones y 30→37 rutas, contratos por operación intactos) más 20 verificaciones P7 nuevas (P7-01..P7-20: rutas canónicas, admin/CSRF, `Idempotency-Key`, DTO estrictos, esquemas públicos sin campos técnicos, P08-D en sugerencias, sin `422`, `429`, numeración y versión).
- Contratos públicos y seguridad: los esquemas coinciden con `toPurchaseOrderDto` y con la salida de sugerencias; `sessionCookie`/`csrfToken` conforme a ADR-001/ADR-016; sin `idempotencyKey`, `_id`, `__v`, `pendingOrderGuardRevision` ni `stockRevision` en los DTO públicos. P08-D documentada en el esquema de sugerencias (no descontar `pendingInOrder`).
- README actualizado (P6 cierre/cancelación, OpenAPI de 08 publicado, tabla y tag `Pedidos`, regresión P7). `.env.example` sin cambios: P7 no introdujo variables nuevas ni dependencias; no se expusieron secretos.
- Regresión completa única: `npm test` (concurrencia 1) → **832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas**, 25 suites, `duration_ms 501286.0848`, `EXIT 0`. El incremento respecto de P6 (812/807/0/5) son exactamente las 20 verificaciones OpenAPI P7. Las cinco omisiones son las suites opt-in conocidas (`INVENTORY_ATLAS_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `SALES_ATLAS_TESTS`), ejecutadas en sus rondas originales; no se cuentan como aprobadas.
- Validaciones: `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → **54/54**, 0 restantes; `openspec list` → 08-pedidos completo, 05-inventario 48/49, 07-tickets 31/32, 06-ventas completo, 04-productos 127/140, 09-reportes 0/14, 10-entrega 0/15.
- Git: `git diff --check` sin errores de whitespace (solo avisos LF→CRLF preexistentes en Windows); `git status --porcelain=v1` → 176 entradas (37 modificados, 139 sin seguimiento), sin archivos nuevos ni staging; `git diff --stat` → 37 archivos con seguimiento. No se ejecutaron `git add`, commit, push, stash, reset, clean ni restore.
- Respaldo post-P6 preservado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P7-BACKUP-20261123`, 311 archivos + `MANIFEST.sha256`, `sha256sum -c` estado 0. Respaldos P5/P6 intactos; no se borró respaldo alguno.
- Cierre técnico local: todas las pruebas disponibles pasan (827/827, 0 fallidas); se declara cierre técnico local de 08 **sin archivar** el cambio. Limitaciones reales heredadas y documentadas: commit ambiguo real solo inyectado; carreras con barreras artificiales; impresión física de 07 no verificada; el texto literal de las 35 condiciones HTTP originales no consta en el repo; la validación OpenSpec es estructural, no aprobación funcional. No se iniciaron 09 ni 10.

## Auditoría extraordinaria de concurrencia (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo **54/54** y las decisiones A–E no se modifican. Alcance exclusivo: RACE-DB-01 y RACE-DB-05. I1 de 09-reportes se aprobó funcionalmente (Atlas 8/8, focales 77/77) y no se tocó; I2 sigue sin autorizar.

- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P08-RACE-AUDIT-BACKUP-20261123`, 320 archivos + `MANIFEST.sha256`, `sha256sum -c` estado 0, sin secretos ni dependencias; respaldos anteriores preservados.
- Diagnóstico A+B: falso positivo de `assertSingleWinner` y carrera permitida por `01:13`, `04:22`, R06-S02, R12-S03 y R13-S02/S04. No hubo doble confirmación incompatible, actualización perdida ni fallo de aislamiento. `withTransaction` reintenta, relee la versión y puede confirmar v3 y v4 secuencialmente sobre filtros condicionales `{ status: 'pending', version }`.
- Evidencia real: RACE-DB-01 → recepción v3 y cierre v4 `short`, stock 7, 1 movimiento `+2`, 1 `IdempotencyRecord`; RACE-DB-05 → edición v3 `ordered 12`, cierre v4 por reintento, guarda 2, stock 5, 0 movimientos y 0 idempotencia. Sin escrituras parciales.
- Corrección solo en `tests/integration/purchaseOrderTransitionRaces.test.js`: `persisted()` incluye `closureOutcome`; RACE-DB-01/05 validan estados finales permitidos en lugar de un único ganador; nuevas RACE-DB-08 (recibir antes de cerrar) y RACE-DB-09 (editar antes de cerrar). Suite 8 → 10 pruebas. Sin cambios de producción ni de contratos.
- Repeticiones secuenciales de la auditoría anterior: **10/10, 10/10, 10/10, 10/10, 9/10**. El último fallo fue RACE-DB-06 con el mismo `assertSingleWinner` (`2 !== 1`): `pending v3 ordered 12` + `cancelled v4 ordered 12`, persistido `cancelled`, v4, `ordered 12`, guarda 1→2, stock 5, 0/0. En ese momento quedó fuera de alcance; **posteriormente se autorizó y cerró** su corrección en la sección «Cierre de RACE-DB-06».
- Regresión única: `npm test` (concurrencia 1) → **872/867/0/5**, 26 suites, `duration_ms 525964.7743`, `EXIT 0`; 06-ventas I2/I3/I4/I5, 07-tickets I4/I5 y 08 P3–P6 aprobados. I1 Atlas de 09 omitida en esa ejecución por variables opt-in; verificada por separado con `REPORTS_SALES_ATLAS_TESTS=1 node --env-file=.env --test --test-concurrency=1 tests/integration/reportSalesAtlas.test.js` → **8/8**, sin secretos en el log. No se repitió la regresión.
- Sin `git add`, commit, push, stash, reset, clean ni restore; sin archivado OpenSpec. Detalle completo en `modules/08-pedidos.md`, sección «Auditoría extraordinaria de concurrencia».

## Cierre de RACE-DB-06 (2026-11-23)

Evidencia registrada sin agregar casillas ni tareas; el total canónico sigue siendo **54/54**, las decisiones A–E no cambian y 09-reportes permanece con I1 aprobado y 0/14. Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-P08-RACE-DB06-BACKUP-20261123`, 320 archivos + `MANIFEST.sha256`, estado 0 verificado desde el respaldo; anteriores preservados.

- Causa: mismo `assertSingleWinner` que RACE-DB-01/05. R06-S02 y R14-S01 hacen legales edición y cancelación sobre `pending` sin recepciones; R12-S03 permite reintentar y confirmar v4 sobre la edición v3; R06-S03 exige `409` a una edición posterior a la cancelación.
- Doble éxito observado: `pending v3 ordered 12` + `cancelled v4 ordered 12`, persistido `cancelled v4 ordered 12`, `cancelledBy`/`cancelledAt` auditados, guarda 1→2, stock 5, 0 movimientos y 0 idempotencia. También se observó cancelación v3 con edición rechazada `409 CONFLICT` y guarda sin cambios.
- Estados finales permitidos: A `cancelled v3 / ordered 10 / guarda sin incremento`; B `cancelled v4 / ordered 12 / guarda +1`; C `pending v3 / ordered 12 / guarda +1 / cancelación 409`. Los tres con `received 0`, `receipts 0`, stock 5, 0 `StockMovement` y 0 `IdempotencyRecord`.
- Corrección únicamente en `tests/integration/purchaseOrderTransitionRaces.test.js`: tres ramas estrictas, versiones 3/4 con dos éxitos, errores `409 CONFLICT`, auditoría de cancelación e inventario intacto; `persisted()` incorpora `cancelledAt`. Sin cambios de producción, contratos, barreras ni otras pruebas.
- Resultados: RACE-DB-06 aislado 6/6; escenarios relacionados 5/5; suite de carreras **10/10 × 5** (`EXIT 0` en todas). 40 iteraciones instrumentadas con estados registrados: casos A y B presentes salvo repetición 4 (solo A); la rama C no se reprodujo naturalmente, pero es legal por R12-S02/R14-S01 y está cubierta por la aserción.
- Regresión final única: con `REPORTS_SALES_ATLAS_TESTS=1`, `npm test` (concurrencia 1) → **880/875/0/5**, 26 suites, `duration_ms 552405.9442`, `EXIT 0`; I1 Atlas de 09 ejecutada dentro de la regresión **8/8** sobre base derivada aislada. Cinco suites opt-in conocidas omitidas; sin secretos en el log. Sin operaciones Git de escritura ni archivado.
