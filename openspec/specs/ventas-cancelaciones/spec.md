# ventas-cancelaciones Specification

## Purpose

Esta especificación describe el registro y la confirmación transaccional de ventas: vista previa sin escrituras con token firmado, control de revisiones e idempotencia, cálculo monetario exacto en centavos con descuentos, numeración atómica, snapshots inmutables de producto y comercio, movimientos de stock auditables con aceptación explícita de saldos negativos y cancelación única con compensación exacta —admin sobre cualquier venta y seller solo sobre las propias—. La configuración comercial mínima se congela al confirmar para su reutilización por el módulo de tickets; la generación de PDF, los pedidos, los reportes y ARCA quedan fuera de alcance.

## Requirements

### Requirement: R01 — Registro de venta con snapshot inmutable y numeración atómica
El sistema SHALL persistir cada venta confirmada en una colección `Sale` con renglones embebidos, un `saleNumber` único asignado desde un `Counter` dentro de la misma transacción, y snapshots de producto y comercio que no se recalculan ni se reescriben después del commit. Solo `status` y `cancellation` SHALL ser mutables con posterioridad.

#### Scenario: R01-S01 — venta multiproducto con número atómico
- **GIVEN** dos productos activos con stock suficiente y un `Counter` con clave `saleNumber`
- **WHEN** se confirma una venta con ambos productos en una transacción
- **THEN** se persiste un `Sale` con dos renglones embebidos, un `saleNumber` único derivado de un `$inc` confirmado y un `StockMovement` por producto con `originRef` `sales.confirm:<saleId>`

#### Scenario: R01-S02 — inicialización concurrente, `E11000` y abort sin número duplicado
- **GIVEN** un `Counter` con índice único sobre `key`, asegurado con `updateOne(... $setOnInsert ... { upsert: true })` antes de la transacción, y una confirmación que falla después de leer el documento
- **WHEN** N inicializaciones concurrentes compiten, aparece `E11000` en el contador o se aborta la transacción por un error de stock
- **THEN** solo existe un documento `Counter`; el `E11000` de inicialización se identifica por índice y se resuelve releyendo el documento, sin reintentarlo como transitorio; un `E11000` inesperado aborta la transacción completa y responde `500 INTERNAL_ERROR`; el `$inc` de la venta abortada se revierte, no existe `Sale` y un nuevo intento obtiene el siguiente número sin duplicados ni huecos confirmados

#### Scenario: R01-S03 — inmutabilidad del histórico
- **GIVEN** una venta confirmada con nombre, barcode, precios y `businessSnapshot` copiados
- **WHEN** cambian después el catálogo en 04, la configuración comercial y el stock en 05
- **THEN** `GET /api/sales/:id` devuelve los mismos snapshots y el `businessSnapshot` de la venta permanece idéntico (cierra R13.2 de 05)

### Requirement: R02 — Preview sin escrituras con token firmado
El sistema SHALL calcular `POST /api/sales/preview` sin persistir documentos ni modificar contadores, stock o revisiones, y SHALL devolver datos comerciales y un `revisionToken` firmado con HMAC-SHA256 y TTL de 10 minutos. Las revisiones SHALL viajar solo en el payload firmado y NO SHALL publicarse como propiedades JSON. El token SHALL firmar `deficitFinal` por renglón con aritmética entera segura, sin duplicar `deficitInicial` ni `incrementoDeficit`.

#### Scenario: R02-S01 — preview sin efectos persistentes
- **GIVEN** un usuario autenticado con CSRF válido y productos activos
- **WHEN** solicita un preview
- **THEN** recibe importes, `stockActual`, `stockResultante`, `deficitFinal`, `deficitInicial`, `incrementoDeficit` y `requiereAceptacionNegativo` con aritmética entera segura, y un `revisionToken`, sin `priceRevision` ni `stockRevision` como propiedades de la respuesta, sin que se creen `Sale`, `IdempotencyRecord`, movimientos ni incrementos de contador o revisión

#### Scenario: R02-S02 — token íntegro y vinculado
- **GIVEN** un preview emitido para un usuario y una lista de productos
- **WHEN** se inspecciona el token
- **THEN** tiene tres segmentos `B64URL(payload).expEpochMs.HMAC_SHA256_HEX`, el payload es canónico, `sub` es ese usuario, y firma por renglón `deficitFinal = max(0, −(stockActual − cantidadSolicitada))` con aritmética entera segura; la firma se compara en tiempo constante con la clave derivada `HMAC_SHA256(JWT_SECRET, "sales.preview|v1")`. HMAC-SHA256 da integridad y autenticidad condicionadas a la clave, **no cifrado**, por lo que las revisiones pueden leerse en Base64URL sin publicarse como propiedades JSON independientes

#### Scenario: R02-S03 — orden canónico de renglones
- **GIVEN** un preview con productos enviados en orden arbitrario
- **WHEN** se calcula el `requestFingerprint` de la confirmación
- **THEN** los ítems se ordenan por `productId` ascendente y el fingerprint no depende del orden recibido

### Requirement: R03 — Validación de token y detección de revisiones obsoletas
El sistema SHALL validar firma, canonicidad, expiración, versión, operación, usuario y coincidencia con el cuerpo solo en operaciones nuevas, y SHALL rechazar con `409 CONFLICT` cualquier preview obsoleto, incluido un precio que cambió A→B→A, detectado por la monotonía de `priceRevision`. Cualquier diferencia de `priceRevision` o `stockRevision` entre preview y confirmación SHALL producir `409 CONFLICT` con independencia de las magnitudes de déficit calculadas.

#### Scenario: R03-S01 — precio A→B→A
- **GIVEN** un preview con `priceRevision` 0 para un precio A, dos ediciones efectivas A→B→A y un `priceRevision` vigente 2
- **WHEN** se confirma con el token original
- **THEN** se responde `409 CONFLICT` por revisión de precio aunque el precio actual vuelva a ser A, sin escrituras

#### Scenario: R03-S02 — stock cambiado entre preview y confirmación
- **GIVEN** un preview con `stockRevision` vigente en ese momento
- **WHEN** otra operación de inventario modifica el stock y se confirma con el token anterior
- **THEN** se responde `409 CONFLICT` por `stockRevision`, aunque el saldo restante siga siendo suficiente

#### Scenario: R03-S03 — token alterado en operación nueva
- **GIVEN** una confirmación sin `IdempotencyRecord` previo y un token con la firma modificada
- **WHEN** se procesa la solicitud
- **THEN** se responde `409 CONFLICT` sin crear `Sale`, movimientos ni registro de idempotencia

#### Scenario: R03-S04 — token expirado en operación nueva
- **GIVEN** una primera confirmación con un token cuyo `exp <= now`
- **WHEN** se consulta el registro de idempotencia y no existe
- **THEN** se valida el token, se responde `409 CONFLICT` y no se persiste ningún documento

### Requirement: R04 — Idempotencia de confirmación por clave y fingerprint
El sistema SHALL consultar `IdempotencyRecord` por `scope = sales.confirm:<userId>` y clave antes de interpretar el token, SHALL devolver el status y cuerpo originales cuando coincide el `requestFingerprint` —incluso con token vencido— y SHALL responder `409 CONFLICT` si la misma clave se usa con carga distinta. El registro SHALL persistir sin TTL.

#### Scenario: R04-S01 — replay con token expirado
- **GIVEN** una venta ya confirmada, su `IdempotencyRecord` con resultado y un token expirado
- **WHEN** se repite la solicitud con la misma clave y el mismo payload
- **THEN** se devuelven exactamente el `resultStatus` y el `resultBody` originales, sin validar token, sin consultar estado del producto y sin crear otra venta ni segunda descontación

#### Scenario: R04-S02 — misma clave con payload distinto
- **GIVEN** un `IdempotencyRecord` confirmado para una clave
- **WHEN** se envía otra solicitud con la misma clave pero distinto fingerprint comercial
- **THEN** se responde `409 CONFLICT` y no se modifica la venta original

#### Scenario: R04-S03 — clave reclamada sin resultado visible
- **GIVEN** otra transacción que reclamó la misma clave y aún no hace visible su resultado
- **WHEN** llega una solicitud con esa clave
- **THEN** se realiza reintento acotado y relectura en sesión nueva; si aparece el resultado se hace replay, si no se responde `500 INTERNAL_ERROR` indicando reintentar con la misma clave, sin reejecutar la venta

### Requirement: R05 — Confirmación transaccional con stock y movimientos
El sistema SHALL confirmar la venta, aplicar el stock, crear los movimientos, consumir el número y guardar el resultado idempotente en una única transacción, y SHALL propagar cualquier error para rollback completo sin compensaciones manuales.

#### Scenario: R05-S01 — atomicidad de la confirmación
- **GIVEN** una confirmación válida con tres productos
- **WHEN** la escritura del tercer movimiento falla
- **THEN** se aborta la transacción: no hay `Sale`, no hay movimientos, ningún stock queda modificado, el contador no avanza y no hay `IdempotencyRecord` confirmado

#### Scenario: R05-S02 — agregación sin revisiones duplicadas
- **GIVEN** variaciones duplicadas para el mismo `productId` en una operación
- **WHEN** se aplican mediante la interfaz interna de inventario
- **THEN** se agrupan en un solo delta, un solo `$inc` de `stock` y un solo incremento de `stockRevision`, con un único `StockMovement`

#### Scenario: R05-S03 — sesión externa obligatoria
- **GIVEN** una llamada a la interfaz interna de inventario sin `session`
- **WHEN** se intentan aplicar las variaciones
- **THEN** se produce un error de programación que se traduce en `500 INTERNAL_ERROR`; la función no inicia, confirma ni aborta la transacción del llamador

### Requirement: R06 — Cálculo monetario exacto y límites
El sistema SHALL calcular importes en centavos con `BigInt` en operaciones intermedias, aplicar `half-up` una sola vez, validar todos los límites antes de persistir y SHALL rechazar con `400 VALIDATION_ERROR` un descuento mayor al subtotal o cualquier importe fuera de `0..999999999`.

#### Scenario: R06-S01 — descuento porcentual con half-up único
- **GIVEN** un subtotal y un descuento porcentual que caen exactamente en medio centavo
- **WHEN** se calcula el preview o la confirmación
- **THEN** `amountCents = (subtotal × P + 5000) / 10000` con división entera, `totalCents = subtotal − amountCents`, sin punto flotante ni redondeo adicional

#### Scenario: R06-S02 — descuento mayor al subtotal
- **GIVEN** un descuento fijo o porcentual cuyo `amountCents` supera el subtotal total
- **WHEN** se solicita preview o confirmación
- **THEN** se responde `400 VALIDATION_ERROR` con detalle `discount`, sin escrituras

#### Scenario: R06-S03 — descuento no oculta subtotal fuera de rango
- **GIVEN** una suma de renglones que excede `999999999` centavos y un descuento que dejaría el total dentro del rango
- **WHEN** se calcula la venta
- **THEN** se rechaza con `400 VALIDATION_ERROR` por el subtotal intermedio fuera de rango, antes de aplicar descuento o persistir

#### Scenario: R06-S04 — medios de pago y descuento fijo
- **GIVEN** una venta con descuento fijo válido y cada medio `cash`, `debit`, `credit` y `transfer`
- **WHEN** se confirma
- **THEN** se persiste el medio indicado y el `amountCents` exacto, sin conversiones ni valores por omisión

### Requirement: R07 — Aceptación explícita de stock negativo
El sistema SHALL aplicar §7 de `design.md` —`stockResultante`, `deficitFinal`, `deficitInicial`, `incrementoDeficit`, `requiereAceptacionNegativo`— con aritmética entera segura y nombres idénticos en preview, token, confirmación y escenarios. `faltanteVenta` NO SHALL usarse. SHALL vender con negativo solo si el preview calculó la aceptación firmada; `minStock` NO SHALL gobernar, pues su déficit es de reposición. Negativo nuevo o Bandera ausente SHALL dar `409 CONFLICT`.

#### Scenario: R07-S01 — déficit final e incremento: casos A–E con aceptación explícita
- **GIVEN** estas combinaciones de `stockActual / minStock / cantidadSolicitada`: A `8/10/3`, B `2/0/5`, C `-2/5/1`, D `10/10/10`, E `0/0/1`
- **WHEN** se calculan con `BigInt` `stockResultante = stockActual − cantidadSolicitada`, `deficitFinal = max(0, −stockResultante)`, `deficitInicial = max(0, −stockActual)`, `incrementoDeficit = deficitFinal − deficitInicial` y `requiereAceptacionNegativo = stockResultante < 0`, y confirma un seller o un admin con `acceptsNegativeStock: true` firmado solo cuando el preview tuvo `deficitFinal > 0`
- **THEN** A da `stockResultante 5 / deficitFinal 0 / incrementoDeficit 0` y D da `0/0/0`: confirman sin negativo ni aceptación. B da `-3/3/3`, C da `-3/3/1` y E da `-1/1/1`: confirman con aceptación porque `stockResultante < 0`, con movimiento `sale` de `quantityChange` negativo e incremento **interno** de `stockRevision`. En C el saldo ya era `-2`, por lo que `deficitInicial = 2` y la operación solo profundiza el negativo en `1`; aun así requiere aceptación. Los déficit de reposición de A (2) y C (7) no gobiernan la decisión

#### Scenario: R07-S02 — negativo nuevo sin aceptación
- **GIVEN** un preview con `stockResultante ≥ 0` y `deficitFinal = 0`, y un stock modificado antes de la confirmación que ahora produce `stockResultante < 0`
- **WHEN** se confirma con `acceptsNegativeStock` ausente
- **THEN** se responde `409 CONFLICT` y se requiere nuevo preview con aceptación explícita, con independencia de `minStock`; si además cambió `stockRevision`, el `409` se produce por la revisión obsoleta (R03-S02)

### Requirement: R08 — Producto inactivo, inexistente y preview obsoleto
El sistema SHALL rechazar con `404 NOT_FOUND` un producto inexistente y con `409 CONFLICT` un producto inactivo al preparar o al confirmar una operación nueva, sin permitir que un replay confirmado vuelva a consultar el estado comercial.

#### Scenario: R08-S01 — producto inactivo en preview
- **GIVEN** un producto desactivado en 04
- **WHEN** se solicita un preview que lo incluye
- **THEN** se responde `409 CONFLICT` «producto no habilitado para venta» con detalle por ítem

#### Scenario: R08-S02 — producto desactivado después del preview
- **GIVEN** un preview válido y una desactivación posterior del producto
- **WHEN** se intenta una confirmación nueva con ese token
- **THEN** se responde `409 CONFLICT` «preview obsoleto» y se exige nuevo preview

#### Scenario: R08-S03 — replay con producto desactivado
- **GIVEN** una venta confirmada cuyo producto luego se desactivó
- **WHEN** se repite la confirmación con la misma clave y payload
- **THEN** se devuelve el resultado original sin consultar `isActive`

#### Scenario: R08-S04 — producto inexistente
- **GIVEN** un `productId` válido que no existe en la base
- **WHEN** se solicita preview o confirmación nueva
- **THEN** se responde `404 NOT_FOUND` con detalle `items[i].productId`, sin escrituras

### Requirement: R09 — Snapshot comercial obligatorio y configuración mínima
El sistema SHALL exigir un documento `BusinessSettings` con `name`, `address` y `phone` obligatorios y `footer?` opcional, sin defaults comerciales, y SHALL copiarlo a `Sale.businessSnapshot` leyéndolo con la sesión de la confirmación; si falta, SHALL fallar con `409 CONFLICT` sin escrituras parciales.

#### Scenario: R09-S01 — confirmación con snapshot congelado
- **GIVEN** un `BusinessSettings` configurado y una confirmación válida
- **WHEN** se confirma la venta
- **THEN** se lee el documento con la sesión y se copian sus campos a `Sale.businessSnapshot` dentro de la transacción

#### Scenario: R09-S02 — configuración ausente
- **GIVEN** que no existe `BusinessSettings` o falta `name`, `address` o `phone`
- **WHEN** se confirma una venta
- **THEN** se responde `409 CONFLICT` «configuración del comercio no disponible» sin crear Sale, movimientos ni contador

#### Scenario: R09-S03 — reutilización por 07
- **GIVEN** el subcomponente mínimo implementado en 06
- **WHEN** se planifica 07
- **THEN** 07 reutiliza el mismo documento y solo añade el generador PDF, sin redefinir `BusinessSettings` ni generar PDF en 06

### Requirement: R10 — Cancelación única con compensación exacta
El sistema SHALL permitir una sola transición `confirmed → cancelled` por venta, con compensación exacta de las cantidades vendidas en la misma transacción, y SHALL responder `409 CONFLICT` a una segunda cancelación sin sumar stock otra vez.

#### Scenario: R10-S01 — cancelación por admin o seller propio
- **GIVEN** una venta `confirmed`
- **WHEN** la cancela un admin o el seller propietario con CSRF válido
- **THEN** el estado pasa a `cancelled`, se registran deltas exactos y se crea un `saleCancellation` por producto con `originRef` `sales.cancel:<saleId>` y `stockRevision` incrementado

#### Scenario: R10-S02 — segunda cancelación
- **GIVEN** una venta ya `cancelled`
- **WHEN** se solicita otra cancelación
- **THEN** se responde `409 CONFLICT` y el stock no se modifica

#### Scenario: R10-S03 — dos cancelaciones concurrentes
- **GIVEN** dos solicitudes de cancelación simultáneas sobre la misma venta
- **WHEN** ambas compiten con el filtro `status: 'confirmed'`
- **THEN** solo una confirma, la otra responde `409 CONFLICT`, y el stock se repone una sola vez

#### Scenario: R10-S04 — error en la compensación
- **GIVEN** un fallo al aplicar un delta de reposición
- **WHEN** se cancela la venta
- **THEN** se aborta la transacción, la venta permanece `confirmed` y no queda stock parcialmente repuesto

### Requirement: R11 — Commit ambiguo y WriteConflict sin reposiciones duplicadas
El sistema SHALL evitar reejecutar una cancelación ante commit ambiguo, devolver `500 INTERNAL_ERROR` con orientación a `GET /api/sales/:id` como reconciliación —nunca como replay exacto— y traducir solo un WriteConflict identificado con certeza a `409 CONFLICT`, preservando `500` para errores de infraestructura.

#### Scenario: R11-S01 — commit ambiguo de cancelación
- **GIVEN** una cancelación cuyo resultado de commit no es visible para el servidor
- **WHEN** se informa al cliente
- **THEN** se devuelve `500 INTERNAL_ERROR` indicando consultar `GET /api/sales/:id`; ese GET solo reconcilia estado, no prueba que el commit corresponda a esa solicitud y no se presenta como replay, y un nuevo `PATCH /cancel` sobre una venta cancelada devuelve `409` sin segunda reposición

#### Scenario: R11-S02 — WriteConflict agotado
- **GIVEN** una transacción de cancelación que agota los reintentos con un WriteConflict identificado con certeza
- **WHEN** se agota el reintento
- **THEN** se responde `409 CONFLICT`; un error transitorio o de infraestructura no identificado conserva `500 INTERNAL_ERROR`

### Requirement: R12 — Autorización, autenticación y defensa CSRF
El sistema SHALL exigir JWT válido de sesión no revocada, CSRF de doble envío firmado en toda mutación y permisos por rol: seller solo cancela ventas propias, admin cancela cualquiera; ambos pueden vender y confirmar negativo.

#### Scenario: R12-S01 — seller cancela venta ajena
- **GIVEN** un seller autenticado y una venta de otro usuario
- **WHEN** solicita la cancelación
- **THEN** se responde `403 FORBIDDEN` y no se modifica la venta

#### Scenario: R12-S02 — sesión revocada
- **GIVEN** un JWT con `jti` revocado o usuario desactivado
- **WHEN** solicita preview, confirmación o cancelación
- **THEN** se responde `401 UNAUTHORIZED` con sobre de ADR-008

#### Scenario: R12-S03 — CSRF ausente o alterado
- **GIVEN** una mutación autenticada por cookie sin `X-CSRF-Token` válido
- **WHEN** se envía preview, confirmación o cancelación
- **THEN** se responde `403 FORBIDDEN`; `GET` permanece exento

### Requirement: R13 — Validación de payload, reglas de renglones y errores ADR-008
El sistema SHALL rechazar con `400 VALIDATION_ERROR` productos duplicados, cantidades o números de ítems fuera de los límites técnicos (`1..999999999` y `1..100`), campos desconocidos y type inválidos; SHALL usar el sobre uniforme de ADR-008 sin introducir `422`.

#### Scenario: R13-S01 — productos repetidos
- **GIVEN** un payload con el mismo `productId` en dos renglones
- **WHEN** se solicita preview o confirmación
- **THEN** se responde `400 VALIDATION_ERROR` con detalle `items[i].productId`, sin agruparlos ni aplicar idempotencia

#### Scenario: R13-S02 — límites técnicos
- **GIVEN** una cantidad `0`, una cantidad no segura, un arreglo vacío o más de 100 ítems
- **WHEN** se valida la solicitud
- **THEN** se responde `400 VALIDATION_ERROR` con detalle por campo

#### Scenario: R13-S03 — enums y sobre de errores
- **GIVEN** un `paymentMethod` desconocido o un campo técnico como `priceRevision` enviado por HTTP
- **WHEN** se valida la solicitud
- **THEN** se responde `400 VALIDATION_ERROR` con `{ error: { code, message, details: [] } }`, sin `422` ni exponer campos internos

### Requirement: R14 — Integración con 05, campos técnicos y contrato documentado
El sistema SHALL extender `StockMovement` con los tipos `sale` y `saleCancellation` sin alterar los cuatro endpoints manuales de 05, SHALL mantener ocultos los campos técnicos de 04/05/06 y SHALL documentar en OpenAPI rutas, esquemas, seguridad y respuestas de error.

#### Scenario: R14-S01 — movimientos visibles en el historial
- **GIVEN** una venta y su cancelación confirmadas
- **WHEN** se consulta `GET /api/inventory/movements`
- **THEN** aparecen movimientos `sale` y `saleCancellation` con los campos públicos aprobados (`productId`, `type`, `quantityChange`, `previousStock`, `newStock`, `userId`, `reason`, `originRef` y timestamp) y `originRef` de venta, **sin `stockRevision` como propiedad**, sin modificar los scopes de entries y adjustments

#### Scenario: R14-S02 — endpoints manuales intactos
- **GIVEN** las rutas `GET /api/inventory/stock`, `GET /api/inventory/movements`, `POST /api/inventory/entries` y `POST /api/inventory/adjustments`
- **WHEN** se ejecuta la regresión de 05
- **THEN** conservan su comportamiento, idempotencia, `originRef` y contrato previos

#### Scenario: R14-S03 — campos técnicos invisibles
- **GIVEN** respuestas de productos, ventas e inventario y el documento OpenAPI
- **WHEN** se inspeccionan las proyecciones y esquemas
- **THEN** no aparecen `priceRevision`, `stockRevision` (ni en `Product`, `Sale`, `StockMovement` ni en la respuesta de preview), `barcodeNormalized`, `guardRevision`, `pendingOrderGuardRevision` ni `Sale.confirmation`; las revisiones solo viajan dentro del payload firmado del `revisionToken`

#### Scenario: R14-S04 — cobertura OpenAPI
- **GIVEN** el contrato generado
- **WHEN** se valida
- **THEN** documenta `POST /api/sales/preview`, `POST/GET /api/sales`, `GET /api/sales/:id`, `PATCH /api/sales/:id/cancel`, `GET/PATCH /api/business-settings`, cookies, CSRF, autorización, ejemplos y respuestas 400/401/403/404/409/500
