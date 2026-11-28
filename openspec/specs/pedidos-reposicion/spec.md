# pedidos-reposicion Specification

## Purpose

Gestiona pedidos de reposición a proveedores: sugerencias basadas en stock y mínimo, creación y confirmación de pedidos, recepciones parciales con movimientos de inventario, estados, cierre, cancelación, control de versiones, concurrencia e idempotencia, preservando el historial y sin compras automáticas, facturación fiscal ni pagos.

## Requirements

### Requirement: R01 — Reposición a proveedores y propiedad del inventario
El sistema SHALL modelar únicamente pedidos de reposición a proveedores y SHALL mantener a `InventoryService` como único propietario de `Product.stock` y `StockMovement`. Ninguna operación de pedidos SHALL escribir stock ni movimientos directamente, iniciar una transacción ajena ni crear pedidos de clientes, pagos o facturación.

#### Scenario: R01-S01 — alcance de reposición
- **GIVEN** un administrador autenticado
- **WHEN** se consulta o se crea un pedido
- **THEN** la operación se refiere siempre a un `supplierId` y a productos de reposición, sin pedidos de clientes ni pagos a proveedores

#### Scenario: R01-S02 — propiedad de las escrituras de inventario
- **GIVEN** una recepción de pedido
- **WHEN** se incrementa el stock
- **THEN** el incremento y el movimiento se producen mediante la operación autorizada de `InventoryService` con la sesión compartida, no desde el servicio de pedidos

### Requirement: R02 — Sugerencias de reposición con stock negativo
El sistema SHALL calcular sugerencias sin escrituras, agrupadas por proveedor principal, con `faltante = max(0, minStock - stock)` incluso si `stock` es negativo, y SHALL mostrar `pendingInOrder` como dato separado. Las cantidades y totales SHALL ser enteros seguros; ante datos internos inválidos SHALL emitir un error controlado clasificable como fallo interno. La operación SHALL ser determinista y SHALL NOT mutar la entrada.

#### Scenario: R02-S01 — stock negativo
- **GIVEN** un producto con `stock = -3` y `minStock = 10`
- **WHEN** se consultan sugerencias
- **THEN** el `faltante` es `13`, sin acotar el stock a cero

#### Scenario: R02-S02 — pendiente informativo, no disponible
- **GIVEN** un producto con `stock = 2`, `minStock = 10` y `pendingInOrder = 5`
- **WHEN** se consultan sugerencias
- **THEN** el `faltante` es `8`, `pendingInOrder` se muestra aparte y el stock disponible sigue siendo `2`

#### Scenario: R02-S03 — consulta pura y agrupada
- **GIVEN** varios productos con faltante, con cantidades fraccionarias, no seguras, pendiente negativo o totales desbordados entre los datos internos
- **WHEN** se ejecuta `GET /api/purchase-orders/suggestions`
- **THEN** se agrupan por proveedor principal, no se crea ningún pedido, no se escribe producto, stock ni movimiento, no se muta la entrada, el resultado es determinista y unos datos internos inválidos producen un error controlado clasificable como `500 INTERNAL_ERROR`, nunca como `400 VALIDATION_ERROR` imputable al cliente

### Requirement: R03 — Proveedor principal inactivo y selección manual
El sistema SHALL advertir cuando el proveedor principal esté inactivo o falte, permitir al administrador elegir manualmente un alternativo activo asociado y SHALL NOT asignar proveedores automáticamente. Sin principal identificable, SHALL dejar `primarySupplierId` en `null`, advertir la ausencia y mostrar alternativas activas sin inferir una ni crear pedidos.

#### Scenario: R03-S01 — advertencia y ausencia de principal
- **GIVEN** un producto cuyo proveedor principal está inactivo, o un producto sin asignación principal identificable
- **WHEN** se prepara una sugerencia o un pedido
- **THEN** si el principal está inactivo la respuesta incluye `primarySupplierInactive: true` y una advertencia visible; si falta la asignación, `primarySupplierId` es `null`, la advertencia indica claramente la ausencia, se listan las alternativas activas asociadas y no se selecciona ningún proveedor ni se crea pedido automáticamente

#### Scenario: R03-S02 — alternativa activa elegida por el administrador
- **GIVEN** un proveedor alternativo activo asociado al producto
- **WHEN** el administrador crea el pedido con ese `supplierId`
- **THEN** se acepta el pedido y se conserva la advertencia de cambio de proveedor

#### Scenario: R03-S03 — proveedor inactivo rechazado
- **GIVEN** un proveedor inactivo
- **WHEN** se intenta crear o confirmar un pedido con él
- **THEN** se responde `400 VALIDATION_ERROR` o `409 CONFLICT` según la operación, sin escribir el pedido

### Requirement: R04 — Acceso exclusivo de administrador y CSRF
El sistema SHALL exigir una sesión válida de `admin` en los siete endpoints de `/api/purchase-orders`, incluidas las consultas, y SHALL exigir CSRF de ADR-001 en todas las mutaciones. `seller` SHALL recibir `403 FORBIDDEN` sin datos de pedidos.

#### Scenario: R04-S01 — administrador consulta
- **GIVEN** una sesión válida de admin
- **WHEN** consulta sugerencias, listado y detalle
- **THEN** obtiene `200` con el DTO autorizado

#### Scenario: R04-S02 — seller sin lectura
- **GIVEN** una sesión válida de seller
- **WHEN** intenta cualquier una de las siete rutas de pedidos
- **THEN** obtiene `403 FORBIDDEN` sin sugerencias, listados ni detalle

#### Scenario: R04-S03 — autenticación y CSRF
- **GIVEN** una petición sin sesión válida o con token CSRF ausente, alterado, expirado o de otra sesión
- **WHEN** se envía a una ruta de pedidos
- **THEN** responde `401 UNAUTHORIZED` o `403 FORBIDDEN` respectivamente; los `GET` no exigen CSRF

### Requirement: R05 — Modelo `PurchaseOrder`, numeración y representación
El sistema SHALL persistir `PurchaseOrder` con `orderNumber` único asignado una sola vez al crear el `draft`, proveedor, estado, ítems con `ordered`/`received`, recepciones, auditoría, cierre y versión propia. El DTO público SHALL derivar `pending` desde `ordered - received`, ocultar campos técnicos y SHALL NOT exponer nota de pedido: `note` solo pertenece a cada recepción.

#### Scenario: R05-S01 — número asignado solo al crear el borrador
- **GIVEN** el contador `purchaseOrderNumber` inicializado antes de la transacción de creación
- **WHEN** se crean pedidos concurrentemente en `draft`
- **THEN** cada pedido recibe un `orderNumber` distinto derivado de un `$inc` confirmado, sin `upsert` interno ni reasignación ante `E11000`, y la confirmación posterior a `pending` conserva el mismo número sin incrementar nuevamente el contador

#### Scenario: R05-S02 — derivación de pendiente
- **GIVEN** un ítem con `ordered = 20` y `received = 25`, con una nota de recepción con espacios extremos
- **WHEN** se serializa el pedido
- **THEN** `pending` es `0`, se conservan ambos acumulados, no se expone campo técnico de inventario ni de guarda, la recepción muestra su `note` normalizada con `trim` y el pedido no expone `note`

#### Scenario: R05-S03 — versión propia
- **GIVEN** un pedido con `version` vigente
- **WHEN** se edita con una versión obsoleta
- **THEN** se responde `409 CONFLICT` sin escritura parcial; un no-op no incrementa `version`

### Requirement: R06 — Estados y transiciones
El sistema SHALL usar solo `draft`, `pending`, `received` y `cancelled`; permitir edición de `draft` y de `pending` únicamente antes de cualquier recepción; bloquear desde la primera recepción todo cambio de cantidades o composición; y tratar `received` y `cancelled` como estados terminales que rechazan mutaciones con `409 CONFLICT`.

#### Scenario: R06-S01 — borrador y confirmación
- **GIVEN** un pedido en `draft`
- **WHEN** se edita proveedor y productos respetando proveedores activos y después se confirma
- **THEN** la edición es válida, la confirmación lo lleva a `pending` solo desde `draft` y el `orderNumber` no se reasigna

#### Scenario: R06-S02 — edición de pending antes de recepciones
- **GIVEN** un pedido `pending` sin recepciones
- **WHEN** el admin lo edita con su versión vigente
- **THEN** se acepta el cambio de proveedor o de composición si el proveedor está activo (`01:9`, ADR-031); si el principal está inactivo se elige manualmente un alternativo activo asociado, sin reemplazo automático; si ya existe una recepción, se responde `409 CONFLICT` sin cambios en cantidades ni productos

#### Scenario: R06-S03 — terminales
- **GIVEN** un pedido `received` o `cancelled`
- **WHEN** se intenta editar, confirmar, recibir, cerrar o cancelar nuevamente
- **THEN** se responde `409 CONFLICT` y no se modifica el pedido

### Requirement: R07 — Confirmación sin stock y guarda ADR-033
El sistema SHALL confirmar un pedido dentro de una transacción, validando que productos y proveedor sigan activos, escribiendo el guarda técnico de ADR-033 antes de persistir el estado `pending` y sin modificar stock ni precios.

#### Scenario: R07-S01 — stock intacto
- **GIVEN** un pedido `draft` con cantidades definidas
- **WHEN** se confirma
- **THEN** el estado pasa a `pending`, pero `Product.stock` y `StockMovement` permanecen sin cambios

#### Scenario: R07-S02 — escritura de control
- **GIVEN** un pedido multiproducto activo
- **WHEN** se confirma en una transacción
- **THEN** se incrementa `pendingOrderGuardRevision` de cada producto en orden determinista, con la misma sesión, sin alterar `version`, `updatedAt`, stock ni precio

#### Scenario: R07-S03 — producto inactivo
- **GIVEN** un producto del borrador que fue desactivado
- **WHEN** se confirma el pedido
- **THEN** se responde `409 CONFLICT`, no se escribe el guarda ni el pedido y no se crea movimiento

#### Scenario: R07-S04 — confirmación repetida o terminal
- **GIVEN** un pedido ya `pending`, `received` o `cancelled`
- **WHEN** se intenta confirmar nuevamente
- **THEN** se responde `409 CONFLICT` sin escribir guardas, sin incrementar `version` ni modificar el contador de pedidos

### Requirement: R08 — Recepciones parciales y sucesivas
El sistema SHALL registrar recepciones como operaciones independientes sobre pedidos `pending`, acumulando `received` por producto sin reescribir recepciones previas y manteniendo el estado `pending` mientras quede una recepción parcial. El DTO público SHALL contener solo `items` y `note` opcional de la recepción: SHALL NOT aceptar `idempotencyKey`, `originRef` ni nota a nivel pedido; `originRef` SHALL ser generado por el servidor al registrar la recepción en P5.

#### Scenario: R08-S01 — dos recepciones parciales
- **GIVEN** un pedido de 10 unidades
- **WHEN** se reciben 4 y después 3
- **THEN** `received = 7`, `pending = 3`, existen dos entradas en `receipts[]` con `originRef` generado por el servidor y `note` solo a nivel recepción, y el estado sigue `pending`

#### Scenario: R08-S02 — estado inválido
- **GIVEN** un pedido en `draft`, `received` o `cancelled`
- **WHEN** se intenta registrar una recepción
- **THEN** se responde `409 CONFLICT` sin escribir stock ni movimiento

#### Scenario: R08-S03 — DTO inválido
- **GIVEN** cantidades decimales, cero, negativas, producto ajeno al pedido o producto duplicado en la misma recepción, o un intento de enviar `idempotencyKey`, `originRef` o nota de pedido en el cuerpo
- **WHEN** se envía la recepción
- **THEN** se responde `400 VALIDATION_ERROR` con detalle por campo y sin escrituras; la clave de idempotencia solo se acepta en la cabecera `Idempotency-Key`

### Requirement: R09 — Excedentes y conservación de solicitado/recibido
El sistema SHALL aceptar recepciones que superen lo solicitado, conservar por separado `ordered` y `received`, derivar `pending` como `max(0, ordered - received)` e incrementar el stock exactamente por lo recibido.

#### Scenario: R09-S01 — pedido 20, recibido 25
- **GIVEN** un pedido con 20 unidades solicitadas
- **WHEN** se reciben 25
- **THEN** se registran `ordered = 20` y `received = 25`, `pending = 0` y el stock aumenta 25

#### Scenario: R09-S02 — excedente parcial
- **GIVEN** un pedido de 20 con recepción previa de 5
- **WHEN** se reciben 18 adicionales
- **THEN** `received = 23`, `pending = 0` y el stock aumenta solo 18 en esa operación

### Requirement: R10 — Movimientos auditables de recepción
El sistema SHALL crear un `StockMovement` inmutable por producto recibido, con variación positiva, saldos previo y nuevo reales, usuario responsable y un `originRef` generado por el servidor que relacione el movimiento con el pedido y la recepción, con formato `purchaseOrders.receipt:<orderId>:<receiptId>` y persistido en la recepción. El cliente SHALL NOT poder especificarlo ni sobrescribirlo.

#### Scenario: R10-S01 — trazabilidad por producto
- **GIVEN** una recepción con dos productos
- **WHEN** se confirma transaccionalmente
- **THEN** existen dos movimientos con `originRef` que identifica pedido y recepción, y sus deltas coinciden con las cantidades recibidas

#### Scenario: R10-S02 — producto cambiado desde la confirmación
- **GIVEN** un producto del pedido inactivo o inexistente al recibir
- **WHEN** se intenta la recepción
- **THEN** se responde `409 CONFLICT` o `404 NOT_FOUND`, no se crea movimiento y no se modifica stock

#### Scenario: R10-S03 — sin movimiento al confirmar
- **GIVEN** una confirmación de pedido
- **WHEN** se consulta el historial de inventario de sus productos
- **THEN** no existe movimiento generado por esa confirmación

### Requirement: R11 — Idempotencia de recepciones
El sistema SHALL exigir `Idempotency-Key` solo como cabecera HTTP, sin exponerla en logs ni DTO públicos. SHALL usar scope por usuario, huella canónica v1 con `orderId` y DTO sin campos técnicos, devolver el resultado ante replay y responder `409 CONFLICT` si la carga cambia. El `E11000` de idempotencia SHALL resolverse con relectura acotada; sin resultado confirmado SHALL responder `500 INTERNAL_ERROR` sin reejecutar stock.

#### Scenario: R11-S01 — replay idéntico
- **GIVEN** una recepción confirmada con una clave enviada en la cabecera `Idempotency-Key`
- **WHEN** se repite la misma cabecera y carga
- **THEN** se devuelven el mismo `status` y el mismo cuerpo, sin nueva recepción, movimiento ni incremento de stock, y la clave no aparece en logs ni en el DTO público; el resultado persistido incluye el DTO completo del pedido actualizado devuelto por la operación original
- **AND** la huella se construye con `buildInventoryFingerprint({ operation: 'purchaseOrders.receipt', body: { orderId, items, note? } })`, con líneas ordenadas por `productId` y `fingerprintVersion = '1'`

#### Scenario: R11-S02 — carga distinta y cabecera inválida
- **GIVEN** una clave ya usada, o una cabecera `Idempotency-Key` ausente, repetida, vacía, con más de 255 caracteres, con caracteres no admitidos o enviada como campo del cuerpo, sin aceptar `idempotencyKey` ni `originRef` en el JSON
- **WHEN** se envía otra carga, el mismo pedido con cantidades distintas o esa cabecera inválida
- **THEN** en el primer caso se responde `409 CONFLICT` sin escrituras; en el segundo se responde `400 VALIDATION_ERROR` con detalle en `Idempotency-Key` o en el campo técnico rechazado, sin escrituras

#### Scenario: R11-S03 — reclamo concurrente
- **GIVEN** dos recepciones simultáneas con la misma clave y carga
- **WHEN** ambas intentan reclamar el registro único
- **THEN** solo una confirma la operación y la otra replaya el resultado tras relectura acotada; agotada sin resultado, responde `500 INTERNAL_ERROR` pidiendo reintentar con la misma clave. Con distinta carga, una confirma y la otra responde `409 CONFLICT` sin efectos parciales.

#### Scenario: R11-S04 — commit ambiguo
- **GIVEN** un commit con `UnknownTransactionCommitResult`
- **WHEN** se resuelve el estado de la clave
- **THEN** se relee el registro confirmado y se devuelve su resultado; si no hay confirmación, se responde `500 INTERNAL_ERROR` sin reejecutar la escritura de stock (cubierto con inyección controlada; el commit ambiguo real del driver no se reprodujo)

### Requirement: R12 — Atomicidad, concurrencia y recuperación
El sistema SHALL confirmar en una sola transacción recepción, acumulados, stock, movimientos y resultado idempotente; SHALL releer y revalidar los datos dentro de la sesión en cada intento; SHALL reintentar la transacción completa y SHALL traducir a `409 CONFLICT` solo un WriteConflict identificado. Un presupuesto BSON excedido SHALL rechazarse antes de escribir stock, sin truncar `receipts[]`.

#### Scenario: R12-S01 — todo o nada
- **GIVEN** una recepción multiproducto
- **WHEN** falla una escritura intermedia
- **THEN** se aborta la transacción sin acumulados, stock, movimientos ni registro idempotente confirmados

#### Scenario: R12-S02 — WriteConflict y errores transitorios
- **GIVEN** reintentos agotados
- **WHEN** el error es un WriteConflict identificado con certeza
- **THEN** se responde `409 CONFLICT`; los errores transitorios o de infraestructura conservan `500 INTERNAL_ERROR`. Bajo contención artificial se verificó que un `409` no deja acumulados, stock, movimientos ni registros huérfanos; no se afirma que todas las solicitudes en carrera deban confirmarse.

#### Scenario: R12-S03 — relectura en cada reintento
- **GIVEN** una transacción que se reintenta
- **WHEN** otra operación modificó stock, versión o estado
- **THEN** se releen y revalidan todos los datos antes de reintentar, sin duplicar número de pedido, guarda de ADR-033 ni recepción

#### Scenario: R12-S04 — presupuesto BSON preventivo
- **GIVEN** una recepción cuya estimación de tamaño supera el límite preventivo de 12 MiB
- **WHEN** se envía con una clave válida
- **THEN** se responde `409 CONFLICT` antes de escribir stock, sin truncar ni borrar `receipts[]`; la medición incluye el `_id` que Mongoose agrega a cada recepción

#### Scenario: R12-S05 — medición BSON no disponible o inválida
- **GIVEN** una medición que falta, lanza o devuelve un valor que no es entero seguro
- **WHEN** se intenta registrar una recepción
- **THEN** se responde `500 INTERNAL_ERROR` sin detalles de serialización, antes de variaciones de stock, recepciones o confirmación de idempotencia; no se usa `JSON.stringify` como respaldo

### Requirement: R13 — Cierre administrativo y `closureOutcome`
El sistema SHALL permitir el cierre de un pedido `pending` por admin con motivo obligatorio, asignar `closureOutcome` `none`, `short` o `complete` calculado por producto y no por sumas globales, llevar el estado a `received` como cierre administrativo terminal y prohibir recepciones posteriores.

#### Scenario: R13-S01 — cierre sin recepciones
- **GIVEN** un pedido `pending` sin recepciones
- **WHEN** admin lo cierra con motivo
- **THEN** ningún producto tiene cantidades recibidas, `closureOutcome = none`, sin fingir recepción física ni crear movimiento

#### Scenario: R13-S02 — cierre parcial y completo por producto
- **GIVEN** un pedido con recepciones
- **WHEN** se cierra
- **THEN** `closureOutcome = short` si al menos un producto conserva `pending > 0`, y `closureOutcome = complete` solo si todos los productos tienen `received >= ordered`

#### Scenario: R13-S03 — motivo y terminalidad
- **GIVEN** un cierre sin motivo o un pedido ya cerrado
- **WHEN** se envía `close` o una recepción posterior
- **THEN** se responde `400 VALIDATION_ERROR` o `409 CONFLICT` respectivamente; el estado `received` no se interpreta por sí solo como recepción física completa

#### Scenario: R13-S04 — excedente parcial no compensa faltante
- **GIVEN** dos productos en el pedido: A con `ordered = 10`, `received = 15` y B con `ordered = 10`, `received = 5`
- **WHEN** admin cierra el pedido con motivo
- **THEN** `closureOutcome = short` porque B conserva `pending = 5`, aunque las sumas globales sean `ordered = 20` y `received = 20`

### Requirement: R14 — Cancelación sin recepciones
El sistema SHALL permitir cancelar pedidos `draft` o `pending` sin recepciones (Decisión B aprobada), sin escrituras compensatorias de stock ni movimientos, y SHALL rechazar la cancelación de pedidos con recepciones o ya terminales. El motivo SHALL ser opcional porque `04:22` solo lo exige al cerrar; cuando se aporta, SHALL auditarse como `cancellationReason` junto a `cancelledBy`/`cancelledAt`.

#### Scenario: R14-S01 — cancelación limpia
- **GIVEN** un pedido `pending` sin recepciones
- **WHEN** admin lo cancela
- **THEN** el estado pasa a `cancelled` y no se modifica ningún producto ni se crea movimiento; el número de pedido, las cantidades solicitadas y el historial se conservan

#### Scenario: R14-S02 — recepción previa
- **GIVEN** un pedido con al menos una recepción
- **WHEN** se intenta cancelar
- **THEN** se responde `409 CONFLICT` y se conservan acumulados y movimientos

#### Scenario: R14-S03 — cancelación repetida o terminal
- **GIVEN** un pedido `cancelled` o `received`
- **WHEN** se intenta cancelar nuevamente
- **THEN** se responde `409 CONFLICT` sin cambios

#### Scenario: R14-S04 — cancelación de borrador
- **GIVEN** un pedido `draft` sin recepciones y con motivo opcional
- **WHEN** admin lo cancela
- **THEN** el estado pasa a `cancelled`, se audita el motivo si se aportó y no se incrementa stock ni se crea movimiento (Decisión B)

### Requirement: R15 — Adaptador real de pedidos pendientes
El sistema SHALL entregar un adaptador real de `hasPendingOrders(productId, { session })` inyectado desde `createServices`, que consulte solo pedidos `pending` con `limit(1)` en la sesión recibida y SHALL preservar el tri-estado fail-closed de ADR-033: `false` solo ante arreglo vacío de consulta válida, `true` ante coincidencias y `unavailable` ante cualquier anomalía. SHALL NOT modificar `Product` ni `pendingOrderPort.js`.

#### Scenario: R15-S01 — producto con pedido pending
- **GIVEN** un pedido `pending` que contiene el producto
- **WHEN** se intenta desactivar el producto
- **THEN** el adaptador devuelve `true` y `productService` responde `409 CONFLICT` sin escribir

#### Scenario: R15-S02 — estados no bloqueantes (decisión E)
- **GIVEN** productos vinculados solo a pedidos `draft`, `received` o `cancelled`
- **WHEN** se consulta el puerto
- **THEN** devuelve `false` y la desactivación no es bloqueada por pedidos; decisión E formalizada y verificada en P4

#### Scenario: R15-S03 — fallo del adaptador
- **GIVEN** un error de consulta, un resultado `null`, `undefined`, primitivo u objeto inesperado, un identificador inválido, un modelo o método ausente, la ausencia del adaptador o una sesión exigida que no puede asociarse
- **WHEN** se intenta desactivar un producto
- **THEN** el resultado es `unavailable` o una excepción y la operación se bloquea con `409 CONFLICT`; si la sesión no puede asociarse, no se ejecuta `lean()`; nunca se interpreta como `false`

#### Scenario: R15-S04 — independencia de módulos
- **GIVEN** el wiring de servicios
- **WHEN** se construyen los servicios
- **THEN** `productService` no importa servicios de 08, la prioridad es explícito > adaptador real de 08 > `unavailable`, y no se modifica `Product`

### Requirement: R16 — Contrato HTTP, errores y documentación
El sistema SHALL exponer solo los siete endpoints canónicos de `reference/03-contratos-api.md`, usar el sobre de errores de ADR-008 sin `422`, y documentar rutas, CSRF, `Idempotency-Key` y respuestas en Swagger antes de declarar completo el módulo.

#### Scenario: R16-S01 — inventario de rutas
- **GIVEN** la aplicación con el módulo implementado
- **WHEN** se revisan las rutas registradas
- **THEN** aparecen exactamente las siete rutas canónicas y ninguna alternativa propia

#### Scenario: R16-S02 — sobre de errores
- **GIVEN** validaciones, conflictos o errores internos
- **WHEN** se responde una petición
- **THEN** el cuerpo es `{ error: { code, message, details: [] } }` con códigos `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT` o `INTERNAL_ERROR`, sin `422`, `stack`, tokens ni datos internos

#### Scenario: R16-S03 — documentación
- **GIVEN** la implementación completada
- **WHEN** se publica Swagger
- **THEN** las siete rutas, los roles, la cabecera de idempotencia y las respuestas de error están documentadas; `.env.example` y README se actualizan solo si corresponde

### Requirement: R17 — No regresión y límites del cambio
El sistema SHALL conservar el comportamiento de 04, 05, 06 y 07 y SHALL NOT incorporar pedidos de clientes, pagos, facturación externa, ARCA, compras automáticas ni modificación de contratos aprobados sin autorización.

#### Scenario: R17-S01 — regresión
- **GIVEN** las suites vigentes de 04/05/06/07
- **WHEN** se ejecuta la regresión tras implementar 08
- **THEN** no aparecen fallas nuevas atribuibles a pedidos y se registran comandos, resultados y limitaciones reales

#### Scenario: R17-S02 — límites de alcance
- **GIVEN** el contrato de este cambio
- **WHEN** se revisan modelo, rutas y documentación
- **THEN** no existen cliente, checkout, pago, factura, ARCA ni compra automática, y no se modificaron 04, 05, 06, 07, `withTransaction` ni OpenAPI en esta ronda documental

#### Scenario: R17-S03 — valor de la validación
- **GIVEN** `openspec validate 08-pedidos --strict`
- **WHEN** la validación es exitosa
- **THEN** se interpreta como consistencia estructural de la especificación, no como aprobación funcional de las decisiones pendientes A, B, D o E
