# Diseño: Sugerencias, pedidos y recepciones

## 1. Fuentes y autoridad

Se respeta el orden de prioridad de `AGENTS.md`: `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, luego `reference/03-contratos-api.md`, luego ADR y fichas. `reference/specs/` no existe y no se invoca. Todo lo que aquí sea propuesta técnica se marca como tal; no se reescriben requisitos aprobados.

Fuentes directas: `01:9-13`, `03:33-39`, `04:12,19-22`, `05:6,8,12,15,16`, `06:14`, ADR-001/002/003/008/031/032/033 y fichas 04–07.

## 2. Alcance y límites

Se modelan **exclusivamente pedidos de reposición a proveedores**. Quedan fuera pedidos de clientes, pagos, facturación, ARCA, compras automáticas y cualquier endpoint no listado en `03:33-39`. `08` no modifica 04, 05, 06, 07, código, tests ni OpenAPI en esta ronda documental.

`InventoryService` sigue siendo el único propietario de `Product.stock` y `StockMovement` (`05:10`, deltas de 05). `08` no escribe stock por su cuenta, no crea movimientos directamente y no inicia ni confirma transacciones ajenas.

## 3. Permisos exactos (verificación de fuentes)

| Fuente | Texto aplicable |
|---|---|
| `03:33-39` | Los siete endpoints de `/api/purchase-orders` figuran con acceso **admin**: `GET /suggestions`, `POST`/`GET /`, `GET`/`PATCH /:id`, `/confirm`, `/receipts`, `/close`, `/cancel`. |
| `01:13` | «admin crea, edita, confirma, recibe, cierra, cancela». No menciona consultas de seller. |
| `05:6` | Seller crea/editar/desactiva catálogos, pero «no crea empleados, modifica settings, pedidos ni ve reportes». Prohíbe modificar; **no otorga lectura**. |
| `03:1` | El inventario está etiquetado como propuesto y OpenAPI será el contrato definitivo; para 08 es la única enumeración canónica disponible y no existe una autorización posterior que la contradiga. |

**Contrato resultante:** los siete endpoints son `admin`-only, incluidas las consultas. No se inventa acceso de lectura para `seller`.

- Sin sesión válida, sesión revocada, usuario inactivo o token expirado → `401 UNAUTHORIZED` (ADR-021).
- Con sesión válida de `seller` → `403 FORBIDDEN`, sin lectura de sugerencias, listados ni detalle.
- Mutaciones (`POST`, `PATCH`) exigen CSRF de doble envío firmado de ADR-001 → `403 FORBIDDEN` si falta, expira o pertenece a otra sesión. `GET` exento.
- No se agrega `422`; se usa el sobre de ADR-008.

**Pruebas HTTP previstas:** `401` anónimo en los siete endpoints; `403` de seller en los siete; `403` por CSRF ausente/alterado/de otra sesión en las cuatro mutaciones; `200` en `GET` de admin; ausencia de datos de pedido en respuestas 401/403.

## 4. Arquitectura prevista (archivos, no creados en esta ronda)

- `src/models/purchaseOrder.model.js`: esquema, invariantes e índices.
- `src/validators/purchaseOrder.validator.js`: DTO estricto y huella canónica de recepciones.
- `src/services/purchaseOrderService.js`: sugerencias puras, ciclo de vida, cierre, cancelación y orquestación transaccional.
- `src/services/pendingOrderAdapter.js`: adaptador real de `hasPendingOrders` (ADR-033).
- `src/services/index.js`: inyección del adaptador; `productService` **no importa** servicios de 08.
- `src/controllers/purchaseOrder.controller.js`, `src/routes/purchaseOrder.routes.js`: adaptadores HTTP delgados.
- `src/docs/openapi.js`, `README.md`, `.env.example`: P7.
- `tests/`: unitarias puras, integración Atlas y regresión.

Las firmas internas son propuestas de implementación, no contratos aprobados. Estado al 2026-11-23: P2 creó modelo/validadores/utilidades, P3 creó el servicio de sugerencias y los adaptadores HTTP, P4 creó `pendingOrderAdapter.js` con su registro en `createServices`, P5 implementó recepciones idempotentes y P6 cierre/cancelación. P7 (OpenAPI, README, regresión y cierre técnico local) está en ejecución; la documentación de pedidos en `src/docs/openapi.js` corresponde a esta ronda.

## 5. Modelo `PurchaseOrder` (propuesto)

### Campos persistentes

| Campo | Tipo / regla |
|---|---|
| `orderNumber` | entero derivado de `Counter` con clave `purchaseOrderNumber`, único; se asigna **una sola vez al crear el pedido en `draft`**. `ensureCounter` se asegura antes de esa transacción y dentro solo se aplica `$inc` sin `upsert`. La confirmación a `pending` conserva el número y **no** incrementa el contador. |
| `supplierId` | `ObjectId` ref `Supplier`, obligatorio y existente; activo al confirmar. |
| `status` | `draft` \| `pending` \| `received` \| `cancelled`. |
| `items[]` | `{ productId, ordered, received }`: enteros seguros positivos `ordered`, `received >= 0`. `pending` **no se persiste**: se calcula como `max(0, ordered - received)` y se expone en el DTO. `04:12` lo lista como campo conceptual; evitar duplicarlo evita divergencias. |
| `receipts[]` | historial embebido con `_id`, `createdBy`, `createdAt`, `lines[{productId, quantity}]`, `note` opcional de la recepción, `originRef` de cada movimiento y `idempotencyKey` usada. Append-only: nunca se edita ni elimina una recepción. `idempotencyKey` y `originRef` son técnicos: no se aceptan en el DTO de entrada y la clave nunca se expone en la respuesta. |
| `closureReason` | cadena obligatoria y no vacía cuando `status = received`; ausente en otros estados. |
| `closureOutcome` | `none` \| `short` \| `complete`; se calcula **por producto**, no por sumas globales: `none` si ningún producto tiene cantidades recibidas; `short` si existe alguna recepción pero al menos un producto conserva `pending > 0`; `complete` si **todos** los productos tienen `received >= ordered`. Un excedente en un producto no compensa el faltante de otro. |
| Auditoría | `createdBy/At`, `updatedBy/At`, `confirmedBy/At`, `closedBy/At`, `cancelledBy/At`, `version` optimista para `PATCH`. |
| Cancelación | `cancelledBy/At`; `cancellationReason` opcional auditado cuando el administrador lo aporta. `04:22` solo exige motivo para el cierre, así que su ausencia no bloquea la cancelación (interpretación registrada en P6). |

`version` de `PurchaseOrder` es propia del módulo; **no** es `Product.version` ni `stockRevision`.

### Invariantes

1. `ordered` > 0; `received` >= 0; `pending` derivado nunca negativo.
2. Un solo `receipts[]` por clave de idempotencia confirmada; la suma de `lines` por producto equivale al acumulado `received` de ese producto.
3. `draft` es editable conforme al contrato; `pending` sin recepciones también es editable conforme a `04:22`. Después de la **primera recepción** no se permiten cambios en cantidades ni en composición del pedido: no se agregan, eliminan ni reemplazan productos y no se modifica `ordered`. Los estados terminales `received` y `cancelled` no admiten edición. El cambio de proveedor o de productos en `draft`/`pending` sin recepciones es una decisión de diseño de 08 que debe respetar `01:9` y ADR-031: el proveedor elegido debe estar activo; si el principal está inactivo se advierte y se permite elegir manualmente un alternativo activo asociado, sin reemplazo automático. `04:22` autoriza la edición de `pending` antes de recepciones sin enumerar los campos editables; por prudencia, P3 limitará el cambio de composición a pedidos sin recepciones y lo documentará antes de habilitarlo.
4. Solo `pending` admite recepciones; `received` y `cancelled` son terminales y rechazan cualquier mutación con `409 CONFLICT`.
5. `closureOutcome` y las cantidades, nunca el estado `received`, son autoridad para saber si la recepción física fue completa (`04:22`).
6. Toda transición efectiva incrementa `version` una sola vez; rechazos y no-op no escriben.

### Índices previstos

- `{ orderNumber: 1 }` único.
- `{ supplierId: 1, status: 1 }` para listados por proveedor/estado.
- `{ status: 1, createdAt: -1 }` para listados.
- `{ 'items.productId': 1, status: 1 }` multitermino para el adaptador de ADR-033.
- `{ scope: 1, key: 1 }` único ya existente en `IdempotencyRecord`; no se crea otro índice de idempotencia.

### Representación pública vs técnica

La respuesta expone `orderNumber`, proveedor, estado, ítems con `ordered`/`received`/`pending`, recepciones, cierre y auditoría legible. No expone `pendingOrderGuardRevision` de `Product`, `stockRevision`, hashes, JWT, `jti`, claves completas (incluida `Idempotency-Key`) ni mensajes crudos de infraestructura. Los campos derivados se calculan en la serialización. No existe nota a nivel pedido (`04:12`): la única `note` admitida es la de cada recepción, con `trim` y hasta 500 puntos de código.

## 6. Sugerencias de reposición (`GET /suggestions`)

Operación **pura y sin escrituras**, ejecutable por admin.

- Para cada producto con `stock < minStock` (o con `stock` negativo), `faltante = max(0, minStock - stock)` sin acotar el stock a cero. Ejemplo canónico: `stock = -3`, `minStock = 10` → `faltante = 13` (`04:21`; el ejemplo `01:11` con `-5`/`10` da `15`).
- Campos por fila: `productId`, nombre, barcode, `stock`, `minStock`, `faltante`, `pendingInOrder` (suma de `pending` en pedidos `pending` que contienen el producto), `primarySupplierId`, `primarySupplierInactive`, `alternativeSuppliers[]` activos asociados y `warning`.
- `pendingInOrder` se **muestra aparte**: no se suma al stock disponible y no se descuenta del faltante. Decisión D aprobada formalmente por el usuario el 2026-11-23 (**no descontar**); el algoritmo de P2/P3 se preserva sin cambios. Ejemplos verificados: `stock -3`/`minStock 10` → `13`; `stock 2`/`minStock 10` → `8` (con pendiente 5 mostrado aparte); `stock 10`/`minStock 10` → `0` y sin sugerencia aunque el pendiente sea 99.
- Agrupación por proveedor principal. Si el principal está inactivo, `primarySupplierInactive: true` y `warning` explícito; la sugerencia **no** asigna proveedor alternativo por su cuenta. Si no hay principal identificado de forma confiable, se mantienen `primarySupplierId = null` y la advertencia de asignación faltante, se listan los alternativos activos asociados y **no** se infiere uno por orden de arreglo. `POST /purchase-orders` permite elegir manualmente un alternativo activo asociado al producto (`01:9`, `04:21`, ADR-031).
- Los datos de entrada son internos. `stock`, `minStock`, `pendingInOrder` y los totales deben ser enteros seguros dentro de rangos autorizados; sin `Number(x) || 0`, sin conversiones silenciosas, sin pendientes negativos y sin sumas fuera de rango. Un dato inválido produce `PurchaseOrderSuggestionDataError` (`PURCHASE_ORDER_SUGGESTION_DATA_INVALID`): la futura frontera HTTP lo clasifica como fallo interno (`500`), **no** como `400` del cliente. La función no consulta ni escribe MongoDB, no muta la entrada y es determinista.
- No se genera pedido desde el `GET`; no hay compra automática.

## 7. Estados y transiciones

| Desde | Hacia | Operación | Permiso | Precondición | Resultado / error |
|---|---|---|---|---|---|
| — | `draft` | `POST /` | admin | proveedor existente y activo; ítems válidos | `201`; número atómico; **sin movimientos de stock** |
| `draft` | `draft` | `PATCH /:id` | admin | `version` vigente | edita proveedor/ítems; `409` si versión obsoleta |
| `draft` | `pending` | `PATCH /:id/confirm` | admin | productos activos; proveedor activo | `200`; escribe guard de ADR-033; **stock intacto** |
| `pending` | `pending` | `PATCH /:id` | admin | **cero recepciones**, `version` vigente | edita cantidades/proveedor; `409` si ya recibió |
| `pending` | `pending` | `POST /:id/receipts` | admin | estado `pending`, DTO válido, `Idempotency-Key` | acumula `received`, incrementa stock solo por lo recibido; sigue `pending` |
| `pending` | `received` | `PATCH /:id/close` | admin | motivo obligatorio | `closureOutcome` `none`/`short`/`complete`; terminal |
| `pending` | `cancelled` | `PATCH /:id/cancel` | admin | **cero recepciones** | `200`; sin movimientos compensatorios |
| `draft` | `cancelled` | `PATCH /:id/cancel` | admin | cero recepciones; decisión B aprobada | `200`; sin movimientos compensatorios |
| `received` / `cancelled` | cualquiera | cualquier mutación | admin | — | `409 CONFLICT`; transiciones terminales repetidas también `409` |
| `draft` | `received` | `close` | admin | — | `409 CONFLICT`: el cierre administra un pedido confirmado |

Una recepción que completa todas las cantidades **no** cambia el estado a `received`: el cambio a `received` es el cierre administrativo. Esto evita inferir recepción física completa desde el estado, exigencia literal de `04:22`.

## 8. Confirmación y guarda ADR-033

- `confirm` valida dentro de la transacción que todos los productos siguen `isActive: true` y que el proveedor está activo; cualquier cambio desde el borrador produce `409 CONFLICT` y relectura en el reintento.
- Antes de persistir el pedido `pending`, se hace `$inc` atómico sobre `Product.pendingOrderGuardRevision` para cada producto, en orden determinista por `productId`, con la misma sesión (`ADR-033`). No se alteran `version`, `updatedAt`, `stock` ni precios.
- Se usa `withTransaction` con `translateWriteConflict: true`, como 04/05/06. Cada reintento relee producto, proveedor y versiones. Agotados: solo WriteConflict identificado con certeza → `409`; el resto → `500` global. `withTransaction` no se modifica.
- `ensureCounter` para `purchaseOrderNumber` se ejecuta **fuera** de la transacción con `$setOnInsert`; dentro solo `$inc` sin `upsert`. Un `E11000` inesperado es `500`, nunca un número alternativo ni doble incremento.

## 9. Adaptador real de pedidos pendientes

- `createPendingOrderQuery(PurchaseOrderModel)` devuelve `(productId, { session } = {}) => Promise<true | false | 'unavailable'>` con consulta `{ status: 'pending', 'items.productId': productId }`, `limit(1)` y la sesión recibida. Uso exclusivo de `productId` (`src/services/pendingOrderAdapter.js`).
- Contrato exacto del tri-estado: un arreglo vacío de consulta válida y concluida devuelve `false`; un arreglo no vacío devuelve `true`. `null`, `undefined`, primitivos, objetos inesperados, errores de MongoDB, identificadores inválidos y modelo o métodos ausentes devuelven `unavailable`. `false` nunca se deriva de una consulta fallida o incompleta.
- La sesión, cuando se recibe, se asocia antes de ejecutar la lectura. Si `session` falta, lanza o no devuelve un objeto de consulta utilizable, se devuelve `unavailable` sin llamar a `lean()`: no se ejecuta una comprobación implícitamente fuera de la transacción. `find()` y `limit()` solo construyen el `Query` de Mongoose; `lean()` es la única ejecución y su resultado debe ser un arreglo.
- Se registra en `createServices` como adaptador real por omisión; `resolvePendingOrderQuery(hasPendingOrders ?? realPendingOrderQuery)` conserva la prioridad **explícito > real > `unavailable`**. `productService` sigue sin importar 08.
- **Decisión E formalizada el 2026-11-23:** solo los pedidos en estado `pending` bloquean, según `01:10` y `04:22`. `draft`, `received` y `cancelled` no bloquean. La nota de ADR-033 usa «estados pendientes» en sentido amplio, pero remite la definición de estados a 08; no se reescribió el ADR.
- Error de consulta, forma inesperada, `ObjectId` inválido o adaptador ausente → `'unavailable'` o excepción; `productService` aplica fail-closed con `409 CONFLICT`. **Nunca** se devuelve `false` por fallo. Verificado en HTTP 23–28 y carrera F (inyección, no carrera natural).
- No cambia `Product`, no modifica la firma de `pendingOrderPort.js` y no duplica la validación de categoría de ADR-032.

## 10. Recepciones, idempotencia y atomicidad

### Recepción

`POST /:id/receipts` identifica el pedido en la ruta. DTO estricto y normalizado: `items[{productId, quantity}]` con `quantity` entero seguro positivo, `note` opcional de la recepción y campos desconocidos rechazados. No se aceptan `idempotencyKey` ni `originRef` en el cuerpo: son campos técnicos. Productos duplicados dentro de una misma recepción se rechazan con `400 VALIDATION_ERROR` (decisión técnica de simplicidad y determinismo). Tampoco se acepta `note` en los DTO de creación/edición del pedido.

- Parcial: acumula `received` por producto; estado permanece `pending`.
- Sucesiva: cada recepción agrega un elemento a `receipts[]`; el acumulado nunca se reescribe.
- Excedente: se acepta `received > ordered`; ejemplo `ordered = 20`, `received = 25` → se conservan ambos y `pending = 0`. Stock aumenta **25**, nunca 20 ni 45.
- Confirmar un pedido no incrementa stock. Lo pendiente nunca se trata como disponible.
- Producto que cambió de estado desde la confirmación: se revalida `isActive` dentro de la transacción; si está inactivo o no existe, `409 CONFLICT`/`404 NOT_FOUND` según corresponda y sin escrituras. No se crea movimiento para un producto inactivo ni se aplica recepción parcial silenciosa.
- Cada recepción produce un movimiento por producto con `originRef` que identifica pedido y recepción, `quantityChange` positivo, `previousStock`/`newStock` reales y `userId` del admin. Formato canónico generado por el servidor en P5: `purchaseOrders.receipt:<orderId>:<receiptId>`; se persiste en la recepción y nunca lo proporciona el cliente.

### Integración con `InventoryService`

La operación participante ya está autorizada e implementada en P5. `applyStockVariations` recibe `variations`, `userId`, `originRef`, `session` y `movementType`; actualiza stock y `stockRevision` con `$inc` condicional y crea los movimientos, sin abrir/confirmar/abortar la transacción ajena, sin `endSession` y **sin crear** `IdempotencyRecord` (lo posee 08). La extensión se limita a aceptar `purchaseOrderReceipt` junto a `sale`/`saleCancellation`; no altera operaciones previas ni el historial existente. Sesión externa obligatoria: sin ella se rechaza la operación.

### Idempotencia

- `Idempotency-Key` obligatoria en recepciones, **exclusivamente como cabecera HTTP**. Se valida con `validatePurchaseOrderIdempotencyHeader`, que reutiliza `validateIdempotencyKey` de 05 sin modificarlo: 1..255, `[A-Za-z0-9._:-]`, cabecera única, sin claves en logs ni en DTO públicos. Un campo `idempotencyKey` en el JSON se rechaza como técnico. La normalización del cuerpo y la validación de la cabecera son pasos separados; el cálculo de la huella pertenece a P5.
- Scope propuesto: `purchaseOrders.receipt:<userId>`; la huella incluye `orderId` y el DTO validado y canonicalizado —sin `idempotencyKey` ni `originRef`—, con `fingerprintVersion = '1'`. Así la misma clave en otro pedido es carga distinta → `409 CONFLICT`.
- Orden: validar DTO y cabecera → calcular huella en P5 → leer registro → ejecutar. Replay con misma huella devuelve exactamente `resultStatus`/`resultBody` persistidos (`201` y el DTO de recepción). Misma clave con huella distinta → `409 CONFLICT`.
- El registro se reclama dentro de la transacción, como en 05/06; stock, movimientos, acumulados, recepción y resultado se confirman juntos. La huella v1 se construye con `buildInventoryFingerprint({ operation: 'purchaseOrders.receipt', body: { orderId, items, note? } })`, ordenando las líneas por `productId`.
- `E11000` del índice único de idempotencia se identifica contra ese índice, no contra `orderNumber`; se reintenta con relectura acotada en sesión nueva. Sin resultado confirmado tras los reintentos → `RECEIPT_IDEMPOTENCY_PENDING` (`500 INTERNAL_ERROR`) con instrucción de reintentar con la misma clave, sin reejecutar stock.
- `UnknownTransactionCommitResult` → relectura acotada; **nunca** reejecutar la escritura de stock. Sin confirmación → `500` con orientación a `GET /:id` para reconciliar; el cliente conserva la clave.
- WriteConflict agotado identificado con certeza → `409`; errores transitorios o de infraestructura → `500`. No se traducen todos los errores a conflicto.

## 11. Decisiones: fuente, ADR o propuesta

| ID | Decisión | Clasificación | Estado |
|---|---|---|---|
| A | `purchaseOrderReceipt` en el enum de `StockMovement` | Decisión aprobada por el usuario el 2026-11-23. | **Aprobada e implementada en P5.** Se agregó el valor al final del enum sin migrar ni reinterpretar movimientos históricos; `applyStockVariations` lo acepta como operación participante. Alternativa `entry` + `originRef` descartada. Extensión contractual mínima registrada en 05 y en `reference/07-registro-de-decisiones.md`. |
| B | Cancelar desde `draft` | Propuesta técnica derivada de «cancelación solo sin recepciones»; no texto literal. | **Aprobada formalmente e implementada en P6 (2026-11-23).** `draft → cancelled` y `pending → cancelled` sin recepciones; `received`/`cancelled`, `receipts[]` o `received > 0` → `409`. Sin stock, movimientos ni compensaciones. No se reescribieron ADR anteriores. |
| C | Editar `pending` antes de recepciones | **Requisito original** (`04:22`), no decisión nueva. | Respaldado. Se implementa con `version`, cero recepciones y admin; no requiere aprobación adicional. |
| D | Descontar cantidades en camino de la sugerencia | Propuesta técnica no autorizada: `04:21` solo exige mostrar lo pendiente aparte. | **Aprobada formalmente por el usuario el 2026-11-23: no descontar.** `faltante` conserva la fórmula autorizada `max(0, minStock - stock)` y `pendingInOrder` es informativo: no se suma al stock ni se resta del faltante. El algoritmo existente de P2/P3 se preserva sin modificaciones; verificado con `tests/unit/purchaseOrderSuggestions.test.js` (9/9) y comprobación explícita de `-3`/`10` → `13`, `2`/`10` → `8`, `10`/`10` → `0` y stock 10/min 10/pending 99 sin sugerencia. |
| E | Solo `pending` bloquea la desactivación | Interpretación respaldada por `01:10`/`04:22`; la nota de ADR-033 dice «estados pendientes» de forma amplia y remite la definición de estados a 08. | **Aprobada e implementada en P4 (2026-11-23)**. Solo `pending` bloquea; `draft`, `received` y `cancelled` permiten la baja lógica. Sin reescritura de ADR-033. Registrada en `reference/07-registro-de-decisiones.md`. |

La validación estricta de OpenSpec demostrará consistencia estructural; **no** aprueba estas decisiones.

## 12. Contrato HTTP y errores

Las siete rutas canónicas de `03:33-39` quedan implementadas hasta P6 como nueve operaciones HTTP (`POST/GET` en `/` y `GET/PATCH` en `/:id` combinan dos métodos cada una): `GET /suggestions`; `POST`/`GET /`; `GET`/`PATCH /:id`; `PATCH /:id/confirm`; `POST /:id/receipts`; `PATCH /:id/close`; `PATCH /:id/cancel`. Su documentación en OpenAPI corresponde a P7.

- Errores: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `500 INTERNAL_ERROR`; sobre `{ error: { code, message, details: [] } }`, `details` siempre arreglo. Sin `422`, sin `stack`, sin datos internos.
- `404` para pedido/proveedor/producto inexistente; `409` para transiciones inválidas, versión obsoleta, proveedor/producto inactivo al confirmar o recibir, recepción tras cierre/cancelación y clave idempotente reutilizada con otra carga.
- `PurchaseOrderSuggestionDataError` indica datos internos inconsistentes: la frontera HTTP futura lo traduce a `500 INTERNAL_ERROR`, nunca a `400 VALIDATION_ERROR`.
- `GET` no exige CSRF; todas las mutaciones sí. JWT HTTPOnly de 8 h y sesiones revocables según ADR-001.
- OpenAPI, README y `.env.example` se actualizan en P7; **no** en esta ronda.

## 13. Requisitos SHALL (resumen)

Los textos completos y escenarios están en `specs/pedidos-reposicion/spec.md`.

- **R01** alcance de reposición y propiedad de inventario. **R02** sugerencias y stock negativo. **R03** proveedor inactivo y selección manual. **R04** permisos y CSRF. **R05** modelo, número único y representación. **R06** estados/transiciones. **R07** confirmación sin stock y guarda ADR-033. **R08** recepciones parciales/sucesivas. **R09** excedentes y conservación de cantidades. **R10** movimientos y trazabilidad. **R11** idempotencia. **R12** atomicidad y concurrencia. **R13** cierre y `closureOutcome`. **R14** cancelación. **R15** adaptador de desactivación. **R16** contrato HTTP, errores y documentación. **R17** no regresión y límites.

## 14. Matriz de trazabilidad

Reconciliación D24 (2026-11-27): la matriz se expande de 17 filas por requisito a 56 filas individuales, una por escenario del delta, conservando los 17 requisitos y el orden contractual.
Leyenda: **V** verificado con ejecución directa; **S** verificado con salvedad declarada (simulación o inyección controlada, o brecha puntual de cobertura); **P** pendiente por dependencia futura; **Diferido** fuera de alcance. No se asigna V por existir 54/54 tareas.
El delta normativo, `tasks.md`, las decisiones A–E y la evidencia histórica de P5–P7 permanecen intactos; cada reserva se conserva en la última columna.

| Requisito | Escenario | Implementación | Prueba / evidencia documentada | Estado | Reserva / dependencia |
|---|---|---|---|---|---|
| R01 — Reposición a proveedores y propiedad del inventario | R01-S01 — alcance de reposición | purchaseOrderService.create/suggestions sin escrituras de stock ni pedidos de cliente | Focales P3-01/31-36; HTTP P3-08/11/18 y P5-H01 sin resultados de cliente ni pago | V | Dependencia 05; sin reserva propia |
| R01 — Reposición a proveedores y propiedad del inventario | R01-S02 — propiedad de las escrituras de inventario | InventoryService.applyStockVariations con sesión externa; purchaseOrderService no toca stock ni movimientos | tests/unit/applyStockVariations.test.js (sesión externa y $inc); P5-H01/H02 sobre Atlas aislado | V | 05 y Decisión A; sin reserva propia |
| R02 — Sugerencias de reposición con stock negativo | R02-S01 — stock negativo | calculateShortage en src/utils/purchaseOrderSuggestions.js sin clamp | tests/unit/purchaseOrderSuggestions.test.js 9/9 (-3/10=13); HTTP P3-31/32 | V | 04; sin reserva propia |
| R02 — Sugerencias de reposición con stock negativo | R02-S02 — pendiente informativo, no disponible | pendingInOrder informativo separado del faltante | 9/9 sugerencias; formalización P08-D; verificación P7-15 | V | Decisión D aprobada el 2026-11-23; algoritmo preservado |
| R02 — Sugerencias de reposición con stock negativo | R02-S03 — consulta pura y agrupada | calculateSuggestions pura; PurchaseOrderSuggestionDataError ante datos internos inválidos | 9/9 (fraccionarios, no seguros, pendiente negativo, overflow); HTTP P3-35/36 → 500 sin details | V | Sin escrituras ni mutación de entrada; 04 |
| R03 — Proveedor principal inactivo y selección manual | R03-S01 — advertencia y ausencia de principal | buildSuggestions con primarySupplierInactive, warning y alternativos activos | Unitarias de sugerencias; HTTP P3-33/34 y P3-01 | V | 04 y ADR-031; sin reserva propia |
| R03 — Proveedor principal inactivo y selección manual | R03-S02 — alternativa activa elegida por el administrador | create con supplierId alternativo activo elegido por el administrador | P3-11 HTTP; P3-10/12 unitarias; P3-08 creación válida | V | 04 y ADR-031; sin reemplazo automático |
| R03 — Proveedor principal inactivo y selección manual | R03-S03 — proveedor inactivo rechazado | assertCatalog relee proveedor en sesión; create 400 y confirm 409 sin escritura | P3-10 unitario; P4-12/13/15; HTTP purchaseOrderRoutes.test.js y purchaseOrderConfirmation.test.js; focales 71/71 y 72/72 | V | Texto literal de las 35 condiciones HTTP originales ausente en el repo (heredado, no imputable) |
| R04 — Acceso exclusivo de administrador y CSRF | R04-S01 — administrador consulta | auth/authorize('admin') en GET /suggestions, listado y detalle | P3-01/31/32/33/34/36; HTTP aislado 8/8 | V | 02 y ADR-001 |
| R04 — Acceso exclusivo de administrador y CSRF | R04-S02 — seller sin lectura | authorize('admin') en las nueve operaciones de siete rutas canónicas | P3-02/05; P4-03; P5-02; LIFE-HTTP-10 | V | 02; sin lectura de seller |
| R04 — Acceso exclusivo de administrador y CSRF | R04-S03 — autenticación y CSRF | authenticate y middleware CSRF de doble envío; GET exento | P3-03/04/05/06/07; P4-03..08; P5-02..06; LIFE-HTTP-10/11; CSRF expirado en tests/integration/authFlows.test.js y catalogSuppliers.test.js de 02 | S | Salvedad de cobertura: el token expirado se demuestra en el middleware global de 02, no en un caso HTTP propio de 08 |
| R05 — Modelo `PurchaseOrder`, numeración y representación | R05-S01 — número asignado solo al crear el borrador | ensureCounter fuera de transacción y $inc atómico sin upsert; número conservado en confirm | tests/unit/purchaseOrderNumber.test.js; P3-18 doble HTTP; P4-01/06/16/20/21/22 | V | 05; concurrencia simulada con dobles y barreras, sin E11000 natural |
| R05 — Modelo `PurchaseOrder`, numeración y representación | R05-S02 — derivación de pendiente | toPurchaseOrderDto deriva pending y sanea receipts y campos técnicos | tests/unit/purchaseOrderModel.test.js; P3-22/23/24/25; P7-12/13/14 | V | Sin campo técnico expuesto |
| R05 — Modelo `PurchaseOrder`, numeración y representación | R05-S03 — versión propia | validator exige version >= 1; writing condicional por versión y no-op sin save | P3-27/28 unitarias; HTTP P3-22..30 (409 y no-op v2) | V | Patrón de versión heredado de 06 |
| R06 — Estados y transiciones | R06-S01 — borrador y confirmación | create en draft, PATCH y confirm desde draft con número estable | P3-08/26; P4-01/02/16/20/21/22 | V | Sin dependencia adicional |
| R06 — Estados y transiciones | R06-S02 — edición de pending antes de recepciones | PATCH de pending solo con receipts vacías, versión vigente y proveedor activo | P4-29/30/31/35; P3-30; AUD-HTTP-05/06 | V | Decisión C respaldada por 04:22; Decisión E para bloqueo |
| R06 — Estados y transiciones | R06-S03 — terminales | guardas de estado terminal en editar, confirmar, recibir, cerrar y cancelar | P4-10/11; P5-F11; LIFE-HTTP-06/09; CLOSE-U07; CANCEL-U06 | V | Sin dependencia adicional |
| R07 — Confirmación sin stock y guarda ADR-033 | R07-S01 — stock intacto | confirm solo escribe guardas y estado, sin InventoryService | P4-01..22; P5-H01 antes de recepción; tests/integration/purchaseOrderConfirmation.test.js | V | ADR-033 y 04 |
| R07 — Confirmación sin stock y guarda ADR-033 | R07-S02 — escritura de control | writePendingGuards con orden determinista, misma sesión y sin tocar stock/version/updatedAt | S-01/S-02/S-04 unitarias; HTTP P4-23..28; ADR-033 en base real con finalGuard=beforeGuard+2 | V | ADR-033 |
| R07 — Confirmación sin stock y guarda ADR-033 | R07-S03 — producto inactivo | assertCatalog con conflictOnInactive dentro de la transacción de confirmación | P4-12/13/15; HTTP confirm 409 con cero movimientos; carrera desactivación frente a confirmación | V | Carreras con barreras artificiales (limitación heredada) |
| R07 — Confirmación sin stock y guarda ADR-033 | R07-S04 — confirmación repetida o terminal | confirm rechaza pending, received y cancelled antes de catálogo, guardas y contador | P4-10/11 iteran los tres estados; HTTP purchaseOrderConfirmation.test.js:178-190 y 199-202; terminales 6/6 | V | Preparación HTTP del caso cancelled por updateOne directo; comportamiento cubierto además en unitario |
| R08 — Recepciones parciales y sucesivas | R08-S01 — dos recepciones parciales | receive acumula received por producto y agrega receipts[] append-only | P5-F02/F03; P5-H02 (4+3=7, dos receipts, originRef) | V | 05 |
| R08 — Recepciones parciales y sucesivas | R08-S02 — estado inválido | receive exige estado pending sin escribir stock ni movimientos | P5-F11; P5-H06; P6 AUD-HTTP-05/06 | V | Sin dependencia adicional |
| R08 — Recepciones parciales y sucesivas | R08-S03 — DTO inválido | validatePurchaseOrder DTO estricto y validación separada de la cabecera | purchaseOrderValidator.test.js; P5-07/08/09/10/11; P5-H05; purchaseOrderReceiptAudit.test.js; 91/91 y 11/11 | V | ADR-003 y 06 heredados |
| R09 — Excedentes y conservación de solicitado/recibido | R09-S01 — pedido 20, recibido 25 | ordered y received conservados; stock incrementado solo por lo recibido | P5-H01 (20/25 → +25); AUD-06 | V | Sin dependencia adicional |
| R09 — Excedentes y conservación de solicitado/recibido | R09-S02 — excedente parcial | acumulado incremental por operación; pending derivado sin compensaciones | P5-H02 y P5-F03 (5+18=23, stock +18) | V | Sin dependencia adicional |
| R10 — Movimientos auditables de recepción | R10-S01 — trazabilidad por producto | applyStockVariations con movementType purchaseOrderReceipt y originRef canónico | P5-H01/H02; tests/unit/applyStockVariations.test.js y stockMovementModel.test.js | V | 05 y Decisión A; sin migración de historial |
| R10 — Movimientos auditables de recepción | R10-S02 — producto cambiado desde la confirmación | revalidación de isActive y existencia dentro de la recepción | P5-F11/H06; P3-13/14; P4-12/13/15 | V | 409 o 404 según disponibilidad; sin movimientos ni stock |
| R10 — Movimientos auditables de recepción | R10-S03 — sin movimiento al confirmar | confirm no invoca applyStockVariations; las guardas usan timestamps false | tests/integration/purchaseOrderConfirmation.test.js:225-248 y 287-288 con StockMovementModel.countDocuments({}) === 0; P5-F02; sin GET de historial posterior | S | Falta la consulta literal del WHEN: GET /api/inventory/movements?productId=... o InventoryService.listMovements tras confirmar; evidencia indirecta fuerte |
| R11 — Idempotencia de recepciones | R11-S01 — replay idéntico | buildInventoryFingerprint v1 y replay del resultado persistido | P5-F01/F04; P5-H03; AUD-01/03/04 | V | ADR-003 y 06 |
| R11 — Idempotencia de recepciones | R11-S02 — carga distinta y cabecera inválida | validatePurchaseOrderIdempotencyHeader y rechazo de campos técnicos en el cuerpo | P5-F05; P5-H04/H05; AUD-02; validator tests | V | ADR-003 y 06 |
| R11 — Idempotencia de recepciones | R11-S03 — reclamo concurrente | reclamo del registro único dentro de la transacción con relectura acotada | P5-F06 (E11000 inyectado); carreras R02/R03 con barreras; AUD-05 | S | Barreras artificiales y errores inyectados; no se reprodujo contención natural con reintentos agotados |
| R11 — Idempotencia de recepciones | R11-S04 — commit ambiguo | UnknownTransactionCommitResult → relectura de la clave sin reejecutar stock | P5-F07 y AUD-05 con inyección controlada | S | Commit ambiguo real del driver no reproducido; inyección controlada declarada |
| R12 — Atomicidad, concurrencia y recuperación | R12-S01 — todo o nada | transacción única con sesión compartida y abort sin efectos parciales | P5-F09/F10; P5-H07 con fallo inyectado en StockMovementModel.create | S | Errores inyectados, no fallo natural de escritura |
| R12 — Atomicidad, concurrencia y recuperación | R12-S02 — WriteConflict y errores transitorios | withTransaction con translateWriteConflict; 409 identificado y 500 para errores transitorios | P5-F08; R01 con barrera → 409 sin acumulados ni registros; RACE-DB-06 | S | WriteConflict inyectado y barreras artificiales; rama legal C no capturada en 40 iteraciones |
| R12 — Atomicidad, concurrencia y recuperación | R12-S03 — relectura en cada reintento | relectura y revalidación de producto, proveedor, versión y estado en cada reintento | RACE-DB-01/05/06 con expectativas corregidas; S-08/S-09; P4-34 | S | Barreras artificiales; no se afirma cobertura exhaustiva de interleavings naturales |
| R12 — Atomicidad, concurrencia y recuperación | R12-S04 — presupuesto BSON preventivo | estimateReceiptDocumentBytes con BSON.calculateObjectSize y techo preventivo de 12 MiB | BSON-01/02/03; P5-F12; AUD-07 | S | Límite conservador sin determinación empírica del techo real de Atlas; no se probó un documento cercano a 16 MiB |
| R12 — Atomicidad, concurrencia y recuperación | R12-S05 — medición BSON no disponible o inválida | fail-closed si la medición falta, lanza o devuelve valor no entero; sin JSON.stringify | BSON-04/05/06/07 con medidor inyectado | S | Objeto BSON del driver congelado: fallo de medición inyectado |
| R13 — Cierre administrativo y `closureOutcome` | R13-S01 — cierre sin recepciones | computeClosureOutcome y PATCH /:id/close con motivo | CLOSE-U01; LIFE-HTTP-01 | V | P5; sin movimientos |
| R13 — Cierre administrativo y `closureOutcome` | R13-S02 — cierre parcial y completo por producto | closureOutcome calculado por producto, no por sumas globales | CLOSE-U02/03/05; LIFE-HTTP-02/03/05 | V | P5 |
| R13 — Cierre administrativo y `closureOutcome` | R13-S03 — motivo y terminalidad | close exige motivo no vacío; pedido cerrado o recepción posterior dan 409 | CLOSE-U06/07/09; LIFE-HTTP-06; HTTP 12 | V | Sin dependencia adicional |
| R13 — Cierre administrativo y `closureOutcome` | R13-S04 — excedente parcial no compensa faltante | excedente en un producto no compensa faltante en otro | CLOSE-U04; LIFE-HTTP-04; A 15-10 y B 5-10 → short | V | Sin dependencia adicional |
| R14 — Cancelación sin recepciones | R14-S01 — cancelación limpia | cancel condicional sin recepciones; sin stock, movimientos ni compensación | CANCEL-U01/02/09/10; LIFE-HTTP-08; RACE-DB-02/04/06/07 | S | Salvedad de carrera: rama legal C de RACE-DB-06 no reproducida naturalmente en 40 iteraciones; barreras artificiales |
| R14 — Cancelación sin recepciones | R14-S02 — recepción previa | cancel rechaza receipts o received acumulado con 409 | CANCEL-U03/04/05; LIFE-HTTP-09 | V | Sin dependencia adicional |
| R14 — Cancelación sin recepciones | R14-S03 — cancelación repetida o terminal | cancel repetido o sobre received/cancelled da 409 sin cambios | CANCEL-U06/07; LIFE-HTTP-09; AUD-HTTP-05/06 | V | Sin dependencia adicional |
| R14 — Cancelación sin recepciones | R14-S04 — cancelación de borrador | cancel desde draft con motivo opcional auditado | CANCEL-U01/U08; LIFE-HTTP-07; carreras de transición | S | Decisión B aprobada el 2026-11-23; comparte la salvedad de cobertura natural de RACE-DB-06 |
| R15 — Adaptador real de pedidos pendientes | R15-S01 — producto con pedido pending | pendingOrderAdapter devuelve true para pending y productService bloquea con 409 | P4-23..28 HTTP; pendingOrderAdapter.test.js; ADR-033 en base real | V | 04 y ADR-033 |
| R15 — Adaptador real de pedidos pendientes | R15-S02 — estados no bloqueantes (decisión E) | solo status pending bloquea; draft, received y cancelled no bloquean | P4-24/25/26/27/28; ADR-033 HTTP y base real | V | Decisión E aprobada el 2026-11-23 |
| R15 — Adaptador real de pedidos pendientes | R15-S03 — fallo del adaptador | tri-estado fail-closed; unavailable o excepción sin inferir false; sin lean() si falla la sesión | pendingOrderAdapter.test.js 22/22; carrera F inyectada; HTTP 23-28 | S | Errores de consulta y sesión no asociable inyectados: simulación controlada |
| R15 — Adaptador real de pedidos pendientes | R15-S04 — independencia de módulos | servicesContainer inyecta el adaptador real sin importaciones cruzadas; prioridad explícito > real > unavailable | tests/unit/servicesContainer.test.js:101-151 (inspección del grafo); P4-AUD-16/18 | V | Comentario obsoleto en src/services/pendingOrderPort.js:4-6,19 (texto, no conducta) |
| R16 — Contrato HTTP, errores y documentación | R16-S01 — inventario de rutas | router con siete rutas canónicas y nueve operaciones; sin rutas propias alternativas | P7-01/02; inspección de rutas; HTTP P3/P4/P5/P6 | V | Sin dependencia adicional |
| R16 — Contrato HTTP, errores y documentación | R16-S02 — sobre de errores | sobre ADR-008 con seis códigos, details arreglo, sin 422 ni datos internos | P3-09/15; P4-09; P5-13/14; P7-18 | V | Texto literal de las 35 condiciones HTTP originales ausente (heredado) |
| R16 — Contrato HTTP, errores y documentación | R16-S03 — documentación | src/docs/openapi.js publica pedidos; README actualizado | P7-01..P7-20; suite 31/31; 407 $ref resueltos y 0 faltantes; tasks.md:210-213 | V | .env.example sin cambios por no introducir variables ni dependencias |
| R17 — No regresión y límites del cambio | R17-S01 — regresión | regresión de 04/05/06/07 sin fallas nuevas atribuibles a pedidos | npm test 880/875/0/5 EXIT 0; I1 Atlas de 09 8/8; regresión D9 1066/1066 EXIT 0 | S | Salvedad documental: cinco suites opt-in se ejecutaron por separado en sus rondas; D24 no repite la regresión |
| R17 — No regresión y límites del cambio | R17-S02 — límites de alcance | alcance limitado a reposición; sin cliente, pago, factura, ARCA ni compra automática | Revisión de modelo, rutas y OpenAPI; P7-01/02; 54/54 tareas y decisiones A–E intactas | S | Salvedad de redacción: «no modificar OpenAPI en esta ronda documental» debe leerse con las extensiones autorizadas de P5 (enum) y P7 (publicación) |
| R17 — No regresión y límites del cambio | R17-S03 — valor de la validación | validación OpenSpec interpretada como consistencia estructural, no aprobación funcional | design.md:167 y 217; tasks.md:100/215/218; openspec validate 08-pedidos --strict ejecutado con éxito | V | A, B, D y E ya aprobadas; el adjetivo «pendientes» se conserva como texto histórico |

## 15. Verificación y limitaciones

- Focales P5: `node --test --test-concurrency=1 tests/unit/purchaseOrderReceipt.test.js tests/unit/purchaseOrderRoutes.test.js tests/unit/openapiContracts.test.js tests/unit/applyStockVariations.test.js tests/unit/purchaseOrderValidator.test.js tests/unit/purchaseOrderService.test.js` → 91/91 aprobadas, 0 fallidas. Regresión completa única: `npm test` → 742 pruebas, 737 aprobadas, 0 fallidas, 5 omitidas, 385331,6598 ms; las omisiones son cuatro suites opt-in previas y la suite de carreras P5 ejecutada por separado con su flag.
- Integración P5 real: `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1 node --test --test-concurrency=1 tests/integration/purchaseOrderReceipt.test.js` → 11/11 aprobadas, 0 fallidas, ~50,56 s; siete flujos HTTP y cuatro carreras sobre el mismo aislamiento de Atlas. H07 es fallo inyectado en `StockMovementModel.create`, no carrera natural. En R01, la barrera artificial sobre la escritura del pedido puede agotar los reintentos y devolver `409 CONFLICT`; la aserción verificada exige que solo las confirmaciones dejen acumulados, stock, movimientos y registros. No se interpreta ese `409` como pérdida de atomicidad ni se fuerza que todas las solicitudes concurrentes prosperen.
- Límite BSON preventivo: `RECEIPT_MAX_DOCUMENT_BYTES = 12 * 1024 * 1024`; una estimación previa que lo excede responde `409 CONFLICT` antes de escribir stock. No se trunca ni se elimina `receipts[]`. No se determinó empíricamente el techo exacto de Atlas: el límite aplicado es conservador y no sustituye una prueba de capacidad con documentos cercanos a 16 MB.
- Corrección fail-closed de P5 (2026-11-23): `estimateReceiptDocumentBytes` usa `mongoose.mongo.BSON.calculateObjectSize` sobre una proyección que incluye el `_id` que Mongoose agrega a cada recepción (17 B medidos de divergencia). Si la medición falta, lanza o devuelve un valor no entero seguro, se responde `500 INTERNAL_ERROR` sin detalles de serialización antes de cualquier variación de stock; se eliminó el respaldo `JSON.stringify`, que podía subestimar BSON. `withTransaction` no se modificó.
- P6 (2026-11-23): corrección BSON **7/7**; dos pruebas HTTP sobre `received`/`cancelled` dentro de la suite de auditoría **6/6**; cierre y cancelación unitarias **21/21**; carreras simuladas **8/8**; HTTP real **12/12**; carreras reales sobre MongoDB aislado **8/8** con `EXIT 0`. Focales conjuntas **62/62**, 74031,7369 ms.
- Regresión completa única tras P6: `npm test` → **812 pruebas, 807 aprobadas, 0 fallidas, 5 omitidas**, 490221,5563 ms, concurrencia 1, `EXIT 0`. El incremento respecto de la auditoría P5 (754/749/0/5) son 58 pruebas nuevas; las omisiones son las cuatro suites opt-in previas y la suite de carreras P5 sin su flag.
- P7 (2026-11-23): OpenAPI de las nueve operaciones publicado (tag `Pedidos`, 11 esquemas, `Idempotency-Key` solo en recepciones, CSRF en mutaciones, `429` en las nueve, sin `422`); suite OpenAPI **31/31** (11 contratos congelados de 01–07 con contadores ampliados 40→49 operaciones y 30→37 rutas, más 20 verificaciones P7). Regresión completa única: `npm test` → **832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas**, 25 suites, `duration_ms 501286.0848`, concurrencia 1, `EXIT 0`; el incremento respecto de P6 (812/807/0/5) son las 20 verificaciones OpenAPI P7. Las cinco omisiones son las suites opt-in conocidas, ejecutadas en sus rondas. README actualizado; `.env.example` sin cambios (sin variables ni dependencias nuevas).
- Validaciones finales (P7): `openspec validate 08-pedidos --strict` → válido; `openspec validate --specs` → 3/3; `openspec instructions apply --change 08-pedidos --json` → 54/54, 0 restantes; `openspec list` → 08-pedidos completo, 09-reportes 0/14 y 10-entrega 0/15; `git diff --check` → sin errores de whitespace (solo avisos LF→CRLF preexistentes); `git status --porcelain=v1` → 176 entradas (37 modificados, 139 sin seguimiento), sin staging ni operaciones destructivas.
- El commit ambiguo real del driver (`UnknownTransactionCommitResult`) no se reprodujo en Atlas; se cubre con inyección controlada en pruebas unitarias y la ruta de relectura no reejecuta stock. El objeto BSON del driver es congelado, por eso el fallo de medición se inyecta en pruebas. Las carreras usan barreras artificiales: no se afirma cobertura exhaustiva de interleavings naturales.
- Las tareas P1–P7 y las decisiones A, B, C, D y E están marcadas como completadas (54/54). P7 verificó el OpenAPI (31/31) y la regresión única (832/827/0/5); se declara cierre técnico local de 08 sin archivar el cambio. No se iniciaron 09 ni 10.
- Auditoría extraordinaria de concurrencia (2026-11-23): RACE-DB-01, RACE-DB-05 y, en cierre posterior autorizado, RACE-DB-06 eran falsos positivos de `assertSingleWinner` (A) sobre carreras permitidas por `04:22`/R06-S02/R12-S03/R13-S02/R14-S01 (B); `withTransaction` reintenta, relee versión y puede confirmar v3 y v4 sin actualización perdida. La corrección fue solo de prueba: estados finales permitidos + RACE-DB-08/09 (recibir/editar antes de cerrar) y tres ramas legales para editar/cancelar. Sin cambios de producción ni de contratos; 54/54 y A–E intactos. Tras la corrección: suite de carreras 10/10 × 5, RACE-DB-06 aislado 6/6 y regresión final 880/875/0/5 con `EXIT 0` e I1 Atlas de 09 ejecutada dentro (8/8). La rama de edición ganadora con cancelación en `409` es legal pero no se reprodujo naturalmente en 40 iteraciones. Ver detalle en `modules/08-pedidos.md` y en `tasks.md`.
