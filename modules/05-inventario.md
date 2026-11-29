# Módulo 05 — Movimientos auditables e idempotencia

**Estado:** cierre técnico local verificado con Atlas de prueba y revisión formal completada el 2026-11-26 (Incremento D16); 49/49 tareas, sin archivar. 04-productos quedó archivado el 2026-11-26 (140/140, spec base `productos-precios` con 46 requisitos y 305 escenarios). Extensión mínima autorizada el 2026-11-23 para 08-P5: `purchaseOrderReceipt` en `StockMovement` y en la operación participante de `InventoryService`. 06-ventas (60/60) y 08-pedidos (54/54) tienen cierre técnico local aprobado; ninguno se archivó.

## Requisitos de origen

Consultar `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md`, `reference/06-plan.md` y `reference/07-registro-de-decisiones.md`. No reinterpretar permisos ni reglas aprobadas.

## Trazabilidad verificada (2026-11-22)

- Requisito → especificación: 14 requisitos y 40 escenarios en `openspec/changes/05-inventario/specs/inventario-movimientos/spec.md`, derivados de `reference/01:11`, `03:24-27`, `04:11,15,19-20`, `05:10,12,19` y ADR-001, ADR-002 (parcial), ADR-003, ADR-008, ADR-032, ADR-036.
- Diseño → `openspec/changes/05-inventario/design.md`: propiedad de InventoryService, contratos HTTP aprobados, idempotencia ADR-003, `stockRevision` ADR-002 parcial, algoritmo transaccional y concurrencia.
- Tareas → `openspec/changes/05-inventario/tasks.md`: 8 grupos y 49 tareas; **49 completas y 0 pendientes** tras D16. 8.1–8.5 se completaron con evidencia real; 8.6 se marcó el 2026-11-26 tras la revisión formal, sin archivar el change.
- Dependencia previa: `04-productos` cerrado (140/140) y archivado el 2026-11-26 (D15), con spec base `productos-precios`. No se modificaron sus artefactos ni sus contratos comerciales en D16.
- ADR-036: saldo inicial de alta sin movimiento; esquema persistido admite negativos.
- Fuera de alcance original: ventas/preview (06), tickets/settings (07), pedidos/reposición (08), snapshots históricos y frontend. Única excepción posterior autorizada: la extensión participante de P5/08 descrita abajo.

## Decisiones ratificadas

1. **InventoryService único propietario** de escrituras post-alta de `Product.stock` y `StockMovement`; los cuatro endpoints son adaptadores delgados. Las operaciones de 06/08 participan de la sesión del llamador sin iniciar/confirmar/abortar transacciones ajenas, sin `endSession` y sin crear `IdempotencyRecord`; está prohibido usar HTTP interno para stock.
2. **ADR-003 aprobado**: sin TTL, `{scope,key}` único, scope operación+usuario, `Idempotency-Key` obligatoria 1..255 `[A-Za-z0-9._:-]`, SHA-256 del DTO validado/canonicalizado con `fingerprintVersion`, defaults solo los definidos por contrato, omisión ≠ null, replay mismo status/cuerpo, payload distinto 409, saldo/movimiento/registro en la misma transacción, `E11000` de idempotencia con relectura acotada en sesión nueva, commit ambiguo sin reejecución ciega y sin claves ni secretos en logs.
3. **ADR-002 aprobado parcialmente**: `stockRevision` entero seguro, oculto, no editable comercialmente, incrementado atómicamente por cada variación confirmada; compensatorios incrementan; replay/fallo/rollback no incrementan; `version`/`updatedAt` intactos. Quedan fuera del alcance revisión/fingerprint de precio, cambios de precio, `revisionToken`, coordinación con 06 y cambios comerciales revertidos.
4. **Concurrencia aprobada**: transacción MongoDB, `$inc`, movimiento e idempotencia en el mismo commit, saldos anterior/posterior exactos, relectura por intento, rollback total y `Number.isSafeInteger` para saldo y revisión. `src/utils/transaction.js` no se modificó en este incremento.
5. **Contratos HTTP aprobados**: entradas `quantity` 1..999999999; ajustes `quantityChange` ≠0 con magnitud ≤999999999 y `reason` trim 1..500 puntos de código; GET stock `?productId`; GET movements `?productId,page,limit` con defaults 1/20 y máximo 100, orden `timestamp DESC,_id DESC`; productos inactivos permitidos; saldo negativo admitido; `originRef` `inventory.entries`/`inventory.adjustments`; roles `admin`/`seller`; CSRF solo en POST; sobre ADR-008 sin 422 ni 429 comercial propio.

## Extensión mínima para 08-P5 (2026-11-23)

- Decisión A aprobada por el usuario: `purchaseOrderReceipt` se agregó al final del enum de `StockMovement`, junto a `entry`, `adjustment`, `sale` y `saleCancellation`. No se migraron ni reinterpretaron movimientos históricos.
- `applyStockVariations` acepta el nuevo tipo como operación participante: sesión externa obligatoria, `$inc` atómico de stock y `stockRevision`, `timestamps: false`, un movimiento por producto y `originRef` generado por 08. No abre, confirma ni aborta la transacción, no cierra la sesión y no registra idempotencia.
- Se verifica con `tests/unit/applyStockVariations.test.js`, `tests/unit/stockMovementModel.test.js`, `tests/unit/openapiContracts.test.js` y la suite real de recepciones de 08 con `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1`. Swagger solo sincronizó el enum; los cuatro endpoints y el contrato HTTP de 05 no cambiaron. `.env.example` no cambió.

## Diseño implementado

- **Modelos:** `StockMovement` append-only con índice `{productId:1,timestamp:-1,_id:-1}`; `IdempotencyRecord` con índice único `{scope:1,key:1}`, sin TTL.
- **Servicio:** `createInventoryService` expone `registerEntry`, `registerAdjustment`, `getStock` y `listMovements`; usa `withTransaction` sin alterarlo.
- **HTTP:** `src/routes/inventory.routes.js` monta `authenticate`, `authorize('admin','seller')` y CSRF en los dos POST; `src/controllers/inventory.controller.js` solo valida y delega.
- **Wiring:** `createServices` construye `inventoryService` con los tres modelos y la misma `connection`; no hay importaciones cruzadas con 06/08.
- **OpenAPI:** cuatro operaciones bajo el tag `Inventario`, esquemas de entrada/salida/movimiento/historial/idempotencia/errores, sectores de seguridad, cookies, CSRF e `Idempotency-Key` documentados; semántica de replay, commit ambiguo y conflicto por clave descrita en las descripciones.

## Pruebas de aceptación

- [x] `-5 + 10 = 5` con único movimiento `+10`.
- [x] Reintento con la misma clave no vuelve a sumar.
- [x] Los movimientos nunca se borran para corregir; la corrección es compensatoria.
- [x] Consultas GET sin escrituras, orden estable y paginación segura.
- [x] Roles, CSRF, ADR-008 y ocultamiento de campos técnicos.
- [x] Revisión formal previa al archivado (8.6).

## Evidencia de verificación

- Fecha: 2026-11-22 (cierre de verificación Incremento 3).
- Archivos nuevos de 05: `src/models/stockMovement.model.js`, `src/models/idempotencyRecord.model.js`, `src/utils/inventoryIdempotency.js`, `src/validators/inventory.validator.js`, `src/services/inventoryService.js`, `src/controllers/inventory.controller.js`, `src/routes/inventory.routes.js`, `tests/unit/stockMovementModel.test.js`, `tests/unit/idempotencyRecordModel.test.js`, `tests/unit/inventoryValidation.test.js`, `tests/unit/inventoryIdempotency.test.js`, `tests/unit/inventoryService.test.js`, `tests/unit/inventoryController.test.js`, `tests/unit/inventoryRoutes.test.js`, `tests/unit/openapiContracts.test.js`, `tests/integration/inventoryRoutes.test.js`, `tests/integration/inventoryOpenApi.test.js`, `tests/integration/inventoryTransactions.test.js`.
- Archivos modificados relevantes a 05: `src/models/product.model.js` (`stockRevision` ADR-002 parcial), `src/validators/product.validator.js` (protege `stockRevision`), `src/services/index.js` (wiring), `src/app.js` (montaje), `src/docs/openapi.js` (rutas/esquemas de Inventario; auditoría de integridad realizada), `README.md`, `modules/05-inventario.md`, `openspec/changes/05-inventario/tasks.md`, `package.json` (`test` pasó a `--test-concurrency=1` por contaminación mongoose global/Atlas en paralelo; ver diagnóstico).
- Ajustes mínimos en `tests/integration/productRoutes.test.js` (no contractuales): la aserción ADR-032 pasó de “modelo StockMovement no registrado” a “no existen documentos en `stockmovements` para el producto creado”, y se agregó una prueba R1.3 que verifica que un `PATCH` comercial válido conserva `stock`/`stockRevision`, incrementa `version` y no crea movimientos. No se cambió ningún contrato de productos.
- No modificados: `src/utils/transaction.js`, contratos comerciales de 04, specs principales, módulos archivados, ADR aprobados, código de 06/08.

### Comandos y resultados reales

- `git status --short` / `git diff --stat`: working tree con cambios preexistentes de 04 y cambios de 05; no se restauró ni se borró trabajo ajeno. `git diff --check` sin errores (solo advertencias LF/CRLF en archivos versionados).
- `node --check src/docs/openapi.js` → OK.
- Auditoría estructural OpenAPI (script de inspección sobre `openApiSpec` importado): **24 paths, 33 operaciones, 7 tags, 39 schemas, 90 `$ref`, 0 refs faltantes, 0 paths duplicados, 0 campos ocultos expuestos**. Paths incluyen auth/users/categories/suppliers/products (7 ops en 5 paths) e inventory (4). Sin `stockRevision`, `requestFingerprint`, `fingerprintVersion`, `pendingOrderGuardRevision`, `scope`, `key`, `resultStatus`, `resultBody`. `passwordHash` aparece únicamente en la descripción de `UserPublic` que indica que nunca se incluye; no es un campo publicado. `Idempotency-Key` aparece solo como cabecera documentada. Comparación contra `HEAD:src/docs/openapi.js`: 15 paths y 20 schemas previos sin cambios, `securitySchemes` idéntico.
- `node --test tests/unit/inventoryService.test.js tests/unit/inventoryValidation.test.js tests/unit/inventoryIdempotency.test.js` → 31/31 pass. `node --test tests/unit/inventoryService.test.js tests/unit/servicesContainer.test.js` → 27/27 pass (consultas + wiring). `node --test tests/unit/inventoryRoutes.test.js` → 4/4. `node --test tests/unit/inventoryController.test.js` → 2/2. `node --test tests/unit/openapiContracts.test.js` → 5/5.
- `node --test tests/integration/inventoryRoutes.test.js` → **13/13 pass** originalmente (validación de `Idempotency-Key`, 401/403/CSRF, replay 201 idéntico, 409 por payload distinto, 404 inexistente, inactivo permitido, empate `timestamp DESC,_id DESC`, exclusión de otro producto, paginación extrema segura, sin escrituras ante errores).
- `node --test --test-concurrency=1 tests/unit/inventoryService.test.js tests/unit/inventoryController.test.js tests/integration/inventoryOpenApi.test.js` → **38/38 pass** (ronda focalizada; incluye las dos pruebas nuevas de superficie pública y la de OpenAPI sin edición/borrado).
- `node --test --test-concurrency=1 tests/integration/inventoryRoutes.test.js tests/integration/productRoutes.test.js` → **32/32 pass** en bases aisladas `minimarket_test_05_inventory_http` y `minimarket_test_04_products` (~68 s; incluye las tres pruebas HTTP nuevas R4.2, R8.3 y R1.3).
- `node --test tests/integration/inventoryOpenApi.test.js` → 4/4 pass originalmente; 5/5 tras la prueba de contrato agregada.
- **Atlas opt-in modo normal**: `node --test tests/integration/inventoryTransactions.test.js` (sin `INVENTORY_ATLAS_TESTS`) → 1 skip informado: “integración transaccional de inventario omitida: requiere INVENTORY_ATLAS_TESTS=1 y MONGODB_URI”.
- **Atlas opt-in modo explícito**: `INVENTORY_ATLAS_TESTS=1 node --test tests/integration/inventoryTransactions.test.js` → **20/20 pass**, base aislada `minimarket_test_05_inventory`, ~20.7s. PowerShell: `$env:INVENTORY_ATLAS_TESTS='1'; node --test tests/integration/inventoryTransactions.test.js`.
- **Regresión general vigente**: `npm test` (`node --test --test-concurrency=1`) → **356 pruebas, 354 pass, 0 fail, 2 skipped, 9 suites, ~156.7s** (`C:/Users/MaxPower117/AppData/Local/Temp/opencode/npmtest-ronda-final.log`). Los 2 skipped son los opt-in esperados (carreras 04 `PRODUCT_RACE_TESTS` y transaccionales 05 `INVENTORY_ATLAS_TESTS`). Antes de la ronda focalizada el resultado era 350/348/0/2; la diferencia son exactamente las seis pruebas nuevas.
- `openspec validate 05-inventario --strict` → `Change '05-inventario' is valid`. `openspec validate --specs` → 3 passed, 0 failed. `openspec instructions apply --change 05-inventario --json` → `total=49, complete=48, remaining=1` (conteo vigente; 8.1–8.5 completadas, 8.6 pendiente). `openspec list` muestra `05-inventario` 48/49 en progreso y `04-productos` 127/140 abierto. Requisitos/escenarios del delta: 14/40.

### Ronda focalizada de cobertura (2026-11-22, cierre)

Sin cambios de código de producción. Se agregaron seis pruebas:

- **R1.3** (`tests/integration/productRoutes.test.js`): producto con `stock: 5`, `PATCH` comercial autorizado con `expectedVersion` vigente; responde 200, `stock` y `stockRevision` intactos, `version` 1→2, `updatedAt` cambiado y cero movimientos para ese producto.
- **R4.2** (`tests/integration/inventoryRoutes.test.js`, `inventoryOpenApi.test.js`, `inventoryService.test.js`, `inventoryController.test.js`): `PATCH`/`PUT`/`DELETE` sobre `/api/inventory/movements` y `/api/inventory/movements/:id` responden `404 NOT_FOUND`; OpenAPI declara solo los cuatro métodos aprobados y ninguna ruta por id; la superficie pública del servicio y del controlador es exactamente `registerEntry`, `registerAdjustment`, `getStock`, `listMovements`; la compensación crea un movimiento nuevo, deja el original byte a byte intacto y restaura el saldo con `stockRevision` 2.
- **R8.3** (`tests/integration/inventoryRoutes.test.js`): acceso previo 200, `POST /api/auth/logout` con CSRF, reutilización de la cookie revocada en las cuatro rutas → `401 UNAUTHORIZED` en todas, sin cambios en `Product.stock`, `stockRevision`, `StockMovement` ni `IdempotencyRecord`. La ausencia de sesión ya estaba cubierta por la prueba HTTP de 401 en las cuatro rutas.

Matriz vigente reconciliada en D18 (2026-11-26): **41 verificados, 1 parcial (R10.3), 0 pendientes, 0 diferidos** sobre 42 escenarios. La cifra anterior de 40 escenarios con 39 verificados / 1 parcial corresponde al estado del 2026-11-22 y se conserva como dato histórico; la sección D18 documenta los dos escenarios incorporados por 08-P5 y su evidencia. R13.2 se cerró el 2026-11-22 con la prueba I5.11 de `06-ventas` (`tests/integration/saleCancellationRoutes.test.js`), ejecutada y aprobada sobre base Atlas aislada: edición de nombre/barcode/precio y de `BusinessSettings` más cancelación no alteran snapshots ni importes, y los movimientos `sale` originales quedan intactos. No se inflaron conteos ni se marcaron tareas canónicas nuevas de 05.

### Diagnóstico del timeout/fallos iniciales de `npm test`

- La ejecución anterior con `--test-concurrency=4` terminó con 4 fallos en `tests/integration/productRoutes.test.js` (401/404/11000) y riesgo de timeout. El mismo archivo aislado pasó 16/16. Causa: suites de integración usan conexión global `mongoose` y helpers que hacen `mongoose.connect/disconnect`; en paralelo se contaminan bases/sesiones entre suites.
- Corrección mínima aplicada: `package.json` `test` cambió a `--test-concurrency=1`. No se omitieron casos. La suite completa pasó 350/348/0/2 en su momento y 356/354/0/2 tras la ronda focalizada. Se documenta como ajuste de infraestructura de pruebas Atlas/mongoose global.

### Cobertura por grupo de tareas

- 4.1–4.5: `getStock`/`listMovements` con validación, 404 inexistente, inactivo permitido, saldo negativo, historial vacío posible, orden `timestamp DESC,_id DESC` con desempate por `_id`, paginación default 1/20 max 100, páginas extremas seguras (sin skip inseguro), sin escrituras y exclusión de movimientos de otros productos.
- 5.1–5.7: router `/api/inventory` con `authenticate`+`authorize('admin','seller')`; CSRF en POST, GET exentos; controladores delgados; sobre ADR-008 con `details` array; 401/403/404/409/400/500 según corresponde; sin 422; sin 429 comercial propio; `createServices` wiring sin imports 06/08; mutaciones no alteran `version`/`updatedAt`/campos comerciales; `stockRevision` oculto.
- 6.1–6.4: esquemas/paths inventario en OpenAPI; cookies/auth/CSRF/`Idempotency-Key` documentados; replay, commit ambiguo y conflicto por payload distinto documentados; sin campos técnicos internos expuestos.
- 7.2: flag opt-in demostrado en ambos modos (skip informado sin flag; 20/20 con `INVENTORY_ATLAS_TESTS=1`). `npm test` normal no ejecuta carreras Atlas de inventario.
- 7.8: Atlas disponible; guardas de omisión informada presentes. No se marcan pruebas Atlas no ejecutadas como aprobadas fuera del modo opt-in.

### Desviaciones, límites y riesgos

- ADR-002 sigue parcial: solo `stockRevision`; no se cierra precio/preview/revisionToken.
- R10.3 permanece **parcial**: WriteConflict natural Atlas no capturado; se usó inyección controlada (7.5), que no equivale a reproducir el fallo real del driver. Commit ambiguo real de driver no capturado; simulación controlada en Inc 2.
- R13.2 quedó **verificado** por 06-ventas I5.11 el 2026-11-22: la prueba de inmutabilidad se ejecutó y pasó; no se marcaron tareas canónicas nuevas de 05. La extensión `saleCancellation` crea movimientos nuevos y no modifica los originales.
- R4.2 queda verificado como **garantía de aplicación**: no hay endpoints ni métodos públicos de edición/borrado y la corrección es compensatoria. No se afirma que MongoDB impida físicamente a un administrador modificar o borrar documentos con acceso directo a la base.
- `npm test` serial (`--test-concurrency=1`) por limitación de helpers con mongoose global; si se refactorizan helpers a conexiones aisladas se puede reevaluar concurrencia.
- El working tree contiene cambios preexistentes de 04 y 05 no comprometidos; no se archivó 04 ni 05, no se hicieron commits/push.
- 8.6 quedó cerrado el 2026-11-26 con la revisión formal de D16; el archivado de 05 sigue sujeto a autorización expresa separada.

## Pendientes para siguiente módulo

- Archivado de `05-inventario`: requiere autorización expresa posterior; no se ejecutó en D16.
- No iniciar `07-tickets` ni `10-entrega` dentro de este cambio; 04/06/08 no tienen dependencias pendientes para 05.

## Incremento D16 — cierre de T49 y revisión formal (2026-11-26)

- Literal de T49 (`tasks.md:76`): «Solicitar revisión formal antes de archivar; no archivar mientras 04, 06 y 08 tengan dependencias pendientes». Clasificación: **C + D** (cierre documental y revisión de dependencias previas al archivado), sin obligación funcional ni prueba pendiente.
- Revisión formal ejecutada en D16 por autorización expresa del usuario sobre `AGENTS.md`, `reference/01–07`, el change completo de 05, esta ficha, ADR-002/003 y el estado real de 04/06/08. No se modificaron producción, pruebas, contratos ni ADR.
- Dependencias verificadas: `04-productos` 140/140 y archivado (D15); `06-ventas` 60/60 `all_done`, con dependencia funcional de 05 resuelta y archivado formal declarado como no requisito; `08-pedidos` 54/54 `all_done`, con decisiones A–E formalizadas y dependencias funcionales resueltas. Ninguna dependencia pendiente bloquea el cierre de 05. ADR-002 sigue parcial por decisión ratificada y queda fuera del alcance de 05 (T8.2); no se cerró la parte de precio/`revisionToken`.
- Estado OpenSpec verificado: `05-inventario` 49/49; `04-productos` ausente de changes activos y presente en archive; `productos-precios` con 46 requisitos y 305 escenarios, con hash inalterado. No se archivó 05 ni ningún otro módulo.
- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D15-PRE-D16-BACKUP-20261126`, 330/330 archivos, `sha256sum -c` con 330 líneas `OK`, SHA-256 del manifiesto `4fbcc95e636ae12dd94b11099056f3d3f55a911b63e20e683ef40f716c6e516c`, con los 4 artefactos archivados de 04 y la spec base incluidos, 0 secretos y 33 respaldos preservados (34 total).
- Limitaciones: R10.3 permanece `parcial` (WriteConflict natural no capturado; se usó inyección controlada); el commit ambiguo real solo fue simulado; el texto histórico de `modules/06-ventas.md` y `openspec/changes/08-pedidos/proposal.md` aún describe 04/05 como abiertos y no se tocó por estar fuera de alcance. No se repitió la regresión general: D16 solo modificó documentación y D9 (1066/1066, EXIT=0) sigue vigente.

## Incremento D18 — reconciliación de cobertura 40 → 42 (2026-11-26)

- Alcance exclusivamente documental y de verificación focal: no se modificaron `src/`, `tests/`, specs del delta, `tasks.md`, ADR existentes, OpenAPI, `package.json`, dependencias, módulos distintos de 05 ni la documentación archivada de 04. No se archivó ningún change ni se abrieron o cerraron tareas. Conteo vigente: 14 requisitos, 42 escenarios y 49/49 tareas completas; `05-inventario` permanece activo y `04-productos` archivado con sus cuatro artefactos y su spec base intactos.
- Respaldo previo verificado: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D17-PRE-D18-BACKUP-20261126`, 330/330 archivos, `sha256sum -c` con 330 líneas `OK` y 0 fallos, 0 ausentes/diferencias/extras frente al árbol previo, SHA-256 del manifiesto `dcbb9e09f56d39f6e7804010e54241bd29a8797bb79752a0a2eb3d4bf920b3f6`. Incluye `.env.example`, los cuatro artefactos archivados de 04 y `productos-precios`; excluye `.env` real, secretos, `.git`, `node_modules`, `coverage`, `dist` y temporales. Se preservaron los 34 respaldos anteriores (35 total).
- Reconstrucción del delta: la comparación contra el respaldo P5 del 2026-11-23 (14 requisitos / 40 escenarios / 0 extensiones) demuestra exactamente dos inserciones, sin borrados ni cambios de título. Escenarios vigentes 1–3 = históricos 1–3; 5–15 = históricos 4–14; 17–42 = históricos 15–40. `R10.3` es el escenario vigente 32 e histórico 30; no se reasignó por las inserciones. No hay duplicados ni omisiones.
- **Escenario adicional 1 — `R01.4`, posición 4**, requisito «Saldo inicial del producto y responsabilidad del inventario», sin identificador histórico. Incorporado el 2026-11-23 por la Decisión A / P08-A (`08-pedidos` P5). Literal: **GIVEN** «la operación participante `applyStockVariations` con una sesión externa y tipo `purchaseOrderReceipt`»; **WHEN** «se confirma una recepción de pedido»; **THEN** «el saldo y `stockRevision` se incrementan con `$inc` atómico en esa sesión, se crea el movimiento con `originRef` de 08, y la operación no inicia ni cierra la transacción ni registra idempotencia propia». Implementación: `purchaseOrderReceipt` en el enum de `StockMovement` y operación participante de `InventoryService` con sesión externa obligatoria, `$inc`, `timestamps: false`, sin transacción, `endSession` ni `IdempotencyRecord` propios; no se migró historial. Evidencia: `tests/unit/applyStockVariations.test.js`, `tests/unit/stockMovementModel.test.js`, `tests/unit/openapiContracts.test.js` y las suites reales de recepciones con `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1`. Estado: **verificado** dentro de esas condiciones.
- **Escenario adicional 2 — `R05.3`, posición 16**, requisito «Registro de movimiento observable», sin identificador histórico. Incorporado el 2026-11-23 por la misma Decisión A / P08-A. Literal: **GIVEN** «una recepción confirmada de 08-P5»; **WHEN** «se inspecciona su movimiento en el historial»; **THEN** «el tipo es `purchaseOrderReceipt`, su `originRef` es `purchaseOrders.receipt:<orderId>:<receiptId>` generado por 08, y los movimientos históricos y los formatos de 06 no se modifican». Implementación: el tipo se persiste en el movimiento emitido por la operación participante y 08 genera `originRef`; el modelo es append-only, oculta metadatos internos en `toJSON` y no hubo migración ni cambio de contratos de 06. Evidencia: las mismas suites focales, `P5-H01` (`^purchaseOrders\.receipt:<orderId>:<receiptId>$`, stock 20 → 45, movimiento auditado), `AUD-HTTP-01/03` (replay y encadenamiento sin reescribir historial ni `stockRevision`) y la verificación OpenAPI del enum. Estado: **verificado** dentro de esas condiciones.
- Ejecución D18: focales unitarias `node --test --test-concurrency=1` sobre cinco archivos → **75/75, EXIT 0**; integración aislada `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --env-file=.env --test --test-concurrency=1` sobre dos archivos → **17/17, EXIT 0**, bases `minimarket_test_08_po_receipts` y `minimarket_test_08_po_receipts_audit`, sin secretos impresos. Se reutilizan 91/91 focales y 11/11 HTTP+carreras de P5/P7 como evidencia histórica, no como ejecución nueva. D9 (1066/1066, EXIT 0) sigue siendo la última regresión general; no se repitió porque D18 no cambió código ni pruebas.
- Limitaciones: las unitarias usan dobles; la integración se ejecutó sobre Atlas aislado con barreras artificiales; los códigos `112`, `codeName: WriteConflict` y `TransientTransactionError` se reprodujeron por inyección controlada, no por una carrera natural agotada; la conservación de movimientos históricos y formatos de 06 se verifica por esquema append-only, ausencia de migración y pruebas focales, no por inspección exhaustiva de producción. `R10.3` permanece **parcial** sin defecto funcional reproducible demostrado.
- Clasificación final vigente: **42 escenarios — 41 verificados, 1 parcial (`R10.3`), 0 pendientes, 0 diferidos**. El archivado sigue sujeto a autorización expresa posterior.

## Extensión UI 13-stock-busqueda-productos (2026-11-29)

- **Dependencias previas:** decisiones `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md` sobre movimientos auditables; ADR-030/034/037 de barcode y búsqueda; contratos `productos-precios` e `inventario-movimientos`; ficha de 05. No se modifica 05 en su núcleo: cantidades, motivos, permisos, idempotencia, roles, tipos de movimiento ni payloads de `/api/inventory`.
- **Alcance implementado:** 17/17 tareas del change activo `13-stock-busqueda-productos`. Ruta aditiva `GET /api/products/search/barcode?barcode=` (prefijo anclado y escapado sobre `barcodeNormalized`, activos e inactivos por omisión, envelope paginado), validador y servicio compartidos, OpenAPI (55 operaciones / 42 paths), ADR-039 y rotulado «Stock» en menú y título sin tocar `#/inventory`, `/api/inventory` ni el tag Swagger `Inventario`.
- **Frontend:** `frontend/js/components/productSearch.js` reemplaza el `select` de `frontend/js/pages/inventory.js`; consulta nombre, código exacto y prefijo en paralelo con debounce de 300 ms, deduplica por `id`, muestra «Sin código» y stock, descarta respuestas obsoletas, limpia la selección al escribir y ofrece «Cargar más» hasta agotar `totalPages`. No hay tope silencioso de 20 ni 100.
- **Comandos y resultados reales:**
  - `node --test --test-concurrency=1 tests/unit/productListing.validator.test.js tests/unit/productQuery.test.js tests/unit/productRoutes.test.js tests/unit/productBarcodeSearchHttp.test.js tests/unit/openapiContracts.test.js tests/unit/frontendStockSearch.test.js tests/unit/frontendPosSearch.test.js` → **96/96, EXIT 0** (incluye el POS intacto).
  - `npm test` → **1132 pruebas, 1125 aprobadas, 0 fallidas, 7 omitidas, 32 suites, EXIT 0** (regresión completa; antes del change: 1111/1104/7).
  - `openspec validate 13-stock-busqueda-productos --strict` → `Change ... is valid`, EXIT 0; `openspec validate --specs --strict` → 9/9, EXIT 0; `git diff --check` → EXIT 0, solo los 46 avisos LF→CRLF preexistentes.
- **Limitaciones:** la coincidencia de código es por **prefijo**, no substring, para aprovechar el índice de ADR-037; la migración manual de ese índice en bases existentes sigue pendiente y este change no crea índices ni escribe bases. La verificación es unitaria/DOM falsa y de contrato: **no hubo verificación visual en navegador**, por lo que el change **no se archiva** hasta que el usuario confirme ese chequeo. Tampoco se hizo deploy ni impresión física; `12-dashboard-seller` sigue activo y `07-tickets` permanece en 31/32 sin cambios.
