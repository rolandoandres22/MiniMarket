# inventario-movimientos Specification

## Purpose

Define el contrato observable del inventario de MiniMarket API: ingresos y ajustes que actualizan el saldo entero del producto con un movimiento inmutable y auditable, la respuesta idéntica ante reintentos idempotentes y la preservación de los datos comerciales y de los snapshots históricos.

## Requirements

### Requirement: Saldo inicial del producto y responsabilidad del inventario
El sistema SHALL conservar el saldo inicial de alta de `04-productos` (ADR-036, sin movimiento). Después del alta, solo `InventoryService` SHALL modificar `Product.stock` y crear `StockMovement`. Los endpoints HTTP son adaptadores y 06/08 SHALL usar operaciones internas con sesión compartida, sin HTTP internas. Una operación participante SHALL exigir `session` y SHALL NOT iniciar/confirmar/abortar la transacción ajena ni crear `IdempotencyRecord`. El saldo admite negativos.

#### Scenario: Alta con saldo inicial y sin movimiento
- **GIVEN** un producto creado en 04 con `stock: 7`
- **WHEN** se consulta su historial de inventario
- **THEN** el saldo vigente es `7` y no existe ningún movimiento generado por el alta

#### Scenario: Saldo negativo persistido
- **GIVEN** un producto con saldo `-5`
- **WHEN** se consulta su saldo
- **THEN** responde `200` con `-5` y sin rechazo por ser negativo

#### Scenario: Edición comercial de 04 no altera el saldo
- **GIVEN** un producto con saldo `5`
- **WHEN** se aplica un `PATCH /api/products/:id` válido con `expectedVersion` vigente
- **THEN** el saldo sigue siendo `5` y no se crea ningún movimiento

#### Scenario: Extensión mínima para recepciones de 08
- **GIVEN** la operación participante `applyStockVariations` con una sesión externa y tipo `purchaseOrderReceipt`
- **WHEN** se confirma una recepción de pedido
- **THEN** el saldo y `stockRevision` se incrementan con `$inc` atómico en esa sesión, se crea el movimiento con `originRef` de 08, y la operación no inicia ni cierra la transacción ni registra idempotencia propia

### Requirement: Ingreso de stock
El sistema SHALL registrar ingresos mediante `POST /api/inventory/entries`, incrementando el saldo del producto existente y creando exactamente un movimiento de ingreso con `quantityChange` positivo. El cuerpo SHALL exigir `productId` y `quantity` entero positivo de `1` a `999999999`. El saldo anterior y el nuevo SHALL quedar registrados en el movimiento. La respuesta exitosa SHALL ser `201` con identificador de producto, saldo anterior, saldo nuevo y movimiento confirmado.

#### Scenario: Ingreso sobre saldo negativo
- **GIVEN** un producto con saldo `-5`
- **WHEN** se registra un ingreso de `10` unidades
- **THEN** el saldo queda en `5` y existe un único movimiento con `quantityChange: +10`, `previousStock: -5` y `newStock: 5`

#### Scenario: Ingreso sobre producto inexistente
- **GIVEN** un identificador de producto que no existe
- **WHEN** se envía el ingreso
- **THEN** responde `404 NOT_FOUND` y no se crea movimiento ni se modifica saldo

#### Scenario: Ingreso por ambos roles
- **GIVEN** un usuario `admin` y otro `seller` autenticados
- **WHEN** cada uno registra un ingreso válido
- **THEN** ambos responden con éxito y cada operación produce su movimiento

### Requirement: Ajuste de stock con motivo obligatorio
El sistema SHALL registrar ajustes mediante `POST /api/inventory/adjustments` con `productId`, `quantityChange` entero con signo distinto de cero (magnitud <= `999999999`) y `reason` obligatorio. El ajuste SHALL ser relativo, no absoluto. `reason` SHALL recibir `trim` y tener `1..500` puntos de código Unicode. La respuesta exitosa SHALL ser `201` con saldo anterior, saldo nuevo y movimiento confirmado.

#### Scenario: Ajuste con motivo
- **GIVEN** un producto existente y un motivo informado
- **WHEN** se registra un ajuste
- **THEN** responde con éxito y el movimiento conserva el motivo y el cambio con signo

#### Scenario: Ajuste sin motivo
- **GIVEN** un ajuste sin el campo de motivo
- **WHEN** se envía `POST /api/inventory/adjustments`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para el motivo y sin movimiento ni cambio de saldo

#### Scenario: Ajuste con motivo vacío
- **GIVEN** un ajuste con el motivo como cadena vacía
- **WHEN** se envía la solicitud
- **THEN** responde `400 VALIDATION_ERROR` con detalle para el motivo

### Requirement: Historial append-only y compensación
El sistema SHALL conservar los movimientos sin borrado ni edición. Una corrección SHALL registrarse como un movimiento nuevo que compense el error, manteniendo el registro original disponible en el historial.

#### Scenario: Corrección de un ajuste erróneo
- **GIVEN** un ajuste erróneo ya registrado
- **WHEN** se registra el movimiento compensatorio
- **THEN** el historial contiene ambos movimientos y el primero permanece intacto

#### Scenario: Sin borrado de movimientos
- **GIVEN** un movimiento existente
- **WHEN** se intenta corregir el historial eliminando o modificando ese registro
- **THEN** el sistema no altera el registro y la corrección exige un movimiento nuevo

#### Scenario: Saldo resultante de la compensación
- **GIVEN** un saldo modificado por un ajuste erróneo
- **WHEN** se aplica el movimiento compensatorio exacto
- **THEN** el saldo vuelve al valor previo al error y ambos movimientos siguen en el historial

### Requirement: Registro de movimiento observable
El sistema SHALL exponer en el historial los campos aprobados `productId`, `type`, `quantityChange` con signo, `previousStock`, `newStock`, `userId`, `reason`, `originRef` y `timestamp` en formato ISO UTC. `originRef` SHALL identificar el origen de la operación; para operaciones manuales de este capability SHALL ser `inventory.entries` o `inventory.adjustments`. Los movimientos históricos y los formatos de 06 no se modifican.

#### Scenario: Campos del movimiento de un ingreso
- **GIVEN** un ingreso confirmado
- **WHEN** se consulta el historial
- **THEN** el movimiento expone producto, tipo, cambio con signo, saldos anterior y nuevo, usuario autenticado, motivo cuando aplique, referencia de origen y timestamp ISO UTC

#### Scenario: Origen sin semántica nueva
- **GIVEN** un movimiento creado por un ingreso o ajuste
- **WHEN** se inspecciona su referencia de origen
- **THEN** identifica esa operación sin declarar estados, pedidos ni ventas

#### Scenario: Extensión autorizada para recepciones de 08
- **GIVEN** una recepción confirmada de 08-P5
- **WHEN** se inspecciona su movimiento en el historial
- **THEN** el tipo es `purchaseOrderReceipt`, su `originRef` es `purchaseOrders.receipt:<orderId>:<receiptId>` generado por 08, y los movimientos históricos y los formatos de 06 no se modifican

### Requirement: Consulta del saldo
El sistema SHALL responder `200` con el saldo vigente al consultar `GET /api/inventory/stock` usando query `productId` obligatorio. La respuesta SHALL exponer `{ productId, stock }` y SHALL permitir valores negativos.

#### Scenario: Consulta de saldo negativo
- **GIVEN** un producto con saldo `-5`
- **WHEN** se consulta `GET /api/inventory/stock` para ese producto
- **THEN** responde `200` y expone `-5` como saldo vigente

#### Scenario: Consulta de producto inexistente
- **GIVEN** un identificador de producto inexistente
- **WHEN** se consulta el saldo
- **THEN** responde `404 NOT_FOUND`

#### Scenario: Consulta sin autenticación
- **GIVEN** una solicitud sin cookie de sesión válida
- **WHEN** se consulta el saldo
- **THEN** responde `401 UNAUTHORIZED`

### Requirement: Consulta del historial de movimientos
El sistema SHALL responder `200` con los movimientos disponibles al consultar `GET /api/inventory/movements` con query `productId` obligatorio, sin mutar los registros. La paginación SHALL usar `page` y `limit`, con `page` por defecto `1`, `limit` por defecto `20` y máximo `100`. El orden SHALL ser estable `timestamp DESC, _id DESC`. La respuesta SHALL usar envelope `{ items, page, limit, total, totalPages }`. La paginación extrema SHALL evitar desplazamientos numéricos inseguros.

#### Scenario: Historial con dos movimientos
- **GIVEN** un producto con un ingreso y un ajuste confirmados
- **WHEN** se consulta `GET /api/inventory/movements`
- **THEN** responde `200` con ambos movimientos y sus campos aprobados

#### Scenario: La consulta no modifica el historial
- **GIVEN** un historial con movimientos
- **WHEN** se repite la consulta
- **THEN** la cantidad y el contenido de los movimientos no cambian

#### Scenario: Historial de producto inexistente
- **GIVEN** un identificador de producto inexistente
- **WHEN** se consulta el historial
- **THEN** responde `404 NOT_FOUND`

### Requirement: Autenticación, roles y defensa CSRF
El sistema SHALL exigir una sesión JWT válida en cookie HTTPOnly en los cuatro endpoints, SHALL autorizar exclusivamente a `admin` y `seller`, y SHALL exigir la cabecera CSRF de ADR-001 en las mutaciones `POST`. Las consultas `GET` SHALL quedar exentas de CSRF.

#### Scenario: Mutación sin token CSRF
- **GIVEN** un usuario autenticado con rol permitido
- **WHEN** envía un ingreso sin `X-CSRF-Token` o con un token inválido
- **THEN** responde `403 FORBIDDEN` y no se modifica saldo ni historial

#### Scenario: Seller autorizado
- **GIVEN** un `seller` autenticado con CSRF válido
- **WHEN** registra un ajuste con motivo
- **THEN** la operación se acepta conforme a los permisos aprobados

#### Scenario: Sesión ausente o revocada
- **GIVEN** una solicitud sin cookie válida o con la sesión revocada
- **WHEN** se intenta cualquier endpoint de inventario
- **THEN** responde `401 UNAUTHORIZED`

### Requirement: Validación de entrada y errores uniformes
El sistema SHALL validar identificadores, cantidades, motivo y campos desconocidos, y responder con el sobre ADR-008 (`400/401/403/404/409/500`, sin `422`; sin `429` comercial propio sin contrato aprobado). SHALL permitir operaciones autorizadas sobre productos inactivos, rechazar cantidad cero y exigir que el saldo resultante sea entero seguro de JavaScript, admitiendo negativos.

#### Scenario: Identificador mal formado
- **GIVEN** un `productId` con formato inválido
- **WHEN** se envía un ingreso
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `productId`

#### Scenario: Campo desconocido
- **GIVEN** un cuerpo con un campo no previsto
- **WHEN** se envía el ajuste
- **THEN** responde `400 VALIDATION_ERROR` con detalle por campo y sin escrituras

#### Scenario: Cantidad no entera
- **GIVEN** una cantidad con decimales o como cadena
- **WHEN** se envía el ingreso
- **THEN** responde `400 VALIDATION_ERROR` con detalle para la cantidad

#### Scenario: Sobre de error uniforme
- **GIVEN** cualquiera de los errores anteriores
- **WHEN** se inspecciona la respuesta
- **THEN** usa el sobre de ADR-008 con `details` siempre como arreglo y sin exponer secretos

### Requirement: Atomicidad y rollback
El sistema SHALL actualizar el saldo y crear el movimiento en una sola transacción MongoDB. Cuando la operación HTTP requiera idempotencia, el registro confirmado SHALL persistirse en el mismo commit. Si falla alguna de las operaciones, SHALL no persistir ninguna. Los reintentos SHALL recalcular la operación completa, releer producto y clave por intento, y no SHALL dejar escrituras parciales.

#### Scenario: Fallo al registrar el movimiento
- **GIVEN** un saldo inicial válido y un movimiento que falla al persistirse
- **WHEN** se ejecuta la operación
- **THEN** el saldo permanece intacto, no hay movimiento y la respuesta es de error

#### Scenario: Validación fallida sin escrituras
- **GIVEN** un cuerpo inválido
- **WHEN** se intenta registrar
- **THEN** no se incrementa el saldo ni se crea movimiento

#### Scenario: Conflicto de escritura agotado
- **GIVEN** un `WriteConflict` identificado con certeza tras agotar los reintentos
- **WHEN** finaliza la operación
- **THEN** responde `409 CONFLICT` sin cambios parciales, conforme a la política de ADR-032

### Requirement: Concurrencia sin pérdida de actualizaciones
El sistema SHALL impedir pérdida de actualizaciones ante concurrencia sobre el mismo producto. Cada operación confirmada SHALL producir su movimiento y el saldo final SHALL reflejar todas las confirmaciones. La estrategia aprobada SHALL usar transacción MongoDB, `$inc` atómico y verificación `Number.isSafeInteger` para saldo resultante y `stockRevision`, verificable en MongoDB transaccional real.

#### Scenario: Dos entradas simultáneas
- **GIVEN** un producto con saldo `0` y dos entradas concurrentes de `10` y `5`
- **WHEN** ambas confirman
- **THEN** el saldo final es `15` y existen dos movimientos, uno por operación

#### Scenario: Entrada y ajuste simultáneos
- **GIVEN** un saldo inicial y una entrada y un ajuste concurrentes
- **WHEN** ambas confirman
- **THEN** el saldo refleja ambos cambios y cada uno conserva su movimiento

#### Scenario: Limitación sin base transaccional
- **GIVEN** un entorno sin MongoDB con soporte de transacciones
- **WHEN** no pueden ejecutarse las pruebas de concurrencia
- **THEN** el cambio no declara aprobadas la atomicidad ni la concurrencia y registra la limitación

### Requirement: Idempotencia de las mutaciones
El sistema SHALL exigir `Idempotency-Key` en `entries` y `adjustments`, con unicidad `{scope,key}` por operación y usuario. Misma clave+carga equivalente SHALL hacer replay con mismo status y cuerpo; carga distinta SHALL dar `409`. El fingerprint SHALL ser SHA-256 del DTO validado/canonicalizado con `fingerprintVersion`. `E11000` de idempotencia SHALL manejarse con reintento acotado/relectura en sesión nueva; commit ambiguo se recupera con la misma clave, sin reejecución ciega.

#### Scenario: Reintento con la misma clave y carga
- **GIVEN** una operación confirmada con su `Idempotency-Key`
- **WHEN** se repite la misma solicitud
- **THEN** se devuelve el resultado original, el saldo no vuelve a cambiar y no se crea otro movimiento

#### Scenario: Misma clave con carga distinta
- **GIVEN** una clave ya utilizada
- **WHEN** se envía una carga diferente
- **THEN** responde `409 CONFLICT` y no se modifica saldo ni historial

#### Scenario: Solicitudes simultáneas con igual clave
- **GIVEN** dos solicitudes concurrentes con la misma clave y carga
- **WHEN** ambas llegan al servicio
- **THEN** solo una confirma el movimiento y la otra obtiene el mismo resultado sin duplicarlo

### Requirement: Aislamiento de datos comerciales e históricos
Las operaciones de inventario SHALL NOT modificar datos comerciales de `Product`, su `version`, `updatedAt` ni snapshots históricos. `stockRevision` (ADR-002 parcial) SHALL incrementarse solo por variaciones de stock confirmadas, permanecer oculta y no editable comercialmente. `stockRevision` por sí sola SHALL NOT validar el preview completo de 06; precio/`revisionToken`/coordinación quedan pendientes de ADR-002.

#### Scenario: Ingreso sin efectos comerciales
- **GIVEN** un producto con `version`, `updatedAt` y precios vigentes
- **WHEN** se registra un ingreso
- **THEN** esos valores permanecen intactos y solo cambian el saldo y el historial de movimientos

#### Scenario: Snapshot histórico inalterado
- **GIVEN** un producto referenciado por una venta confirmada antes del ingreso
- **WHEN** se registra el movimiento
- **THEN** el snapshot de esa venta no se reescribe

### Requirement: Documentación OpenAPI y evidencia de verificación
El sistema SHALL documentar los cuatro endpoints en OpenAPI 3.0.3 con parámetros, cuerpo, respuestas 2xx/4xx/5xx, cookies, autorización, CSRF y `Idempotency-Key`. Las afirmaciones de atomicidad y concurrencia SHALL declararse verificadas únicamente tras ejecución real contra MongoDB transaccional; en caso contrario SHALL registrarse la limitación real.

#### Scenario: Contrato publicado
- **GIVEN** el documento OpenAPI generado
- **WHEN** se inspeccionan las rutas de `/api/inventory`
- **THEN** están documentadas las cuatro operaciones con sus respuestas y requisitos de seguridad

#### Scenario: Evidencia honesta
- **GIVEN** pruebas de concurrencia no ejecutadas por falta de infraestructura
- **WHEN** se completa la ficha del módulo
- **THEN** se registra la limitación y no se marcan esas pruebas como aprobadas
