# Spec Delta

## Purpose

Hacer opcional el código de barras de los productos manteniendo la normalización, el formato y la unicidad de los códigos informados. La ausencia se representa como `null`, no genera códigos ficticios y no altera precios, inventario, autenticación ni control de versiones.

## MODIFIED Requirements

### Requirement: Formato y normalización de `barcode`

El sistema SHALL aceptar `barcode` opcional en altas y en PATCH comercial: ausencia o `null` significa "sin código" y se devuelve como `null`. Si se informa, SHALL normalizarlo con `trim()`, NFKC y `toUpperCase()`, exigir `^[A-Z0-9_-]{1,64}$` y conservar ceros iniciales sin validar EAN/UPC. Cadena vacía, caracteres inválidos y tipos no string SHALL rechazarse con `400 VALIDATION_ERROR`. PATCH omitido SHALL conservar el código vigente.

#### Scenario: Normalización y valor público almacenado
- **GIVEN** un alta con `barcode: "  abc-123  "`
- **WHEN** se crea el producto
- **THEN** responde `201` con `barcode: "ABC-123"` como valor público

#### Scenario: NFKC y mayúsculas
- **GIVEN** un alta con `barcode: "ａｂｃ"` en caracteres de ancho completo
- **WHEN** se normaliza con NFKC y `toUpperCase()`
- **THEN** el valor almacenado y devuelto es `"ABC"`

#### Scenario: Ceros iniciales significativos
- **GIVEN** un alta con `barcode: "000123"`
- **WHEN** se crea el producto
- **THEN** el código se conserva como `"000123"` y no se equipara a `"123"`

#### Scenario: Espacio interno rechazado
- **GIVEN** un `barcode: "AB CD"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `barcode`

#### Scenario: Carácter no permitido rechazado
- **GIVEN** un `barcode: "AB/CD"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `barcode`

#### Scenario: Longitud fuera de rango rechazada
- **GIVEN** un código de 65 caracteres permitidos o una cadena vacía
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `barcode`

#### Scenario: Código no EAN/UPC aceptado
- **GIVEN** un `barcode: "1234567"` que no cumple un dígito verificador EAN
- **WHEN** se envía la creación
- **THEN** se acepta por cumplir el formato `^[A-Z0-9_-]{1,64}$`

#### Scenario: Barcode ausente o no string rechazado
- **GIVEN** un cuerpo sin `barcode` o con `null`, y por otro lado un cuerpo con el número `123`
- **WHEN** se envían ambas creaciones
- **THEN** la primera responde `201` con `barcode: null` y la segunda responde `400 VALIDATION_ERROR` con detalle para `barcode`

#### Scenario: Alta sin código de barras
- **GIVEN** un cuerpo válido sin la propiedad `barcode`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `barcode: null` y se crea el producto con su `ObjectId`

#### Scenario: Alta con código explícitamente nulo
- **GIVEN** un cuerpo válido con `barcode: null`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `barcode: null` y sin detalle de validación

#### Scenario: PATCH omitido conserva el código
- **GIVEN** un producto con `barcode: "ABC-123"` y `version: 2`
- **WHEN** se envía un PATCH comercial válido sin la propiedad `barcode`
- **THEN** conserva `"ABC-123"` y la versión cambia solo si otra propiedad cambió efectivamente

### Requirement: Clave interna y unicidad global de barcode

El sistema SHALL derivar `barcodeNormalized` del código informado y fijarlo en `null` si no existe, excluyéndolo de JSON. SHALL usar un índice único parcial (`$type: 'string'`) sobre activos e inactivos con código, permitiendo múltiples productos sin código. Colisiones SHALL dar `409 CONFLICT` sin modificar el producto. No SHALL generar códigos ficticios: la identidad sigue siendo el `ObjectId`. El cambio de índice en bases existentes SHALL ser explícito, sin `syncIndexes` ni borrado automático.

#### Scenario: Colisión contra producto inactivo
- **GIVEN** un barcode ya usado por producto inactivo
- **WHEN** se crea otro producto con ese código
- **THEN** responde `409 CONFLICT` con detalle para `barcode` y no se crea el segundo producto

#### Scenario: Colisión por equivalencia de normalización
- **GIVEN** un producto con `barcode: "ABC-123"`
- **WHEN** se crea otro con `barcode: "  abc-123 "`
- **THEN** responde `409 CONFLICT` porque ambos comparten `barcodeNormalized`

#### Scenario: Colisión al editar
- **GIVEN** un barcode ya usado por producto activo
- **WHEN** se edita otro producto para usar ese código
- **THEN** responde `409 CONFLICT` y ningún producto se modifica

#### Scenario: Clave derivada no expuesta
- **GIVEN** un producto persistido con `barcodeNormalized`
- **WHEN** se consulta por detalle o listado
- **THEN** la respuesta incluye `barcode` pero no `barcodeNormalized`

#### Scenario: Sin borrado físico para liberar código
- **GIVEN** un producto con un código asignado
- **WHEN** se envía `DELETE /api/products/:id`
- **THEN** responde `404 NOT_FOUND`, el producto permanece y el código no se libera

#### Scenario: Varios productos sin código
- **GIVEN** una base con el índice parcial ya migrado
- **WHEN** se crean tres productos con `barcode: null`
- **THEN** los tres se crean con `201`, distinto `id` y `barcode: null`

#### Scenario: Sin códigos generados automáticamente
- **GIVEN** un producto creado sin código
- **WHEN** se consulta su detalle
- **THEN** `barcode` es `null`, `id` es un `ObjectId` válido y no hay código derivado de ese `id`

#### Scenario: Migración de índice no implícita
- **GIVEN** una base existente con índice único global sobre `barcodeNormalized`
- **WHEN** se despliega el cambio de esquema sin ejecutar la migración documentada
- **THEN** el índice viejo permanece y la aplicación no elimina documentos ni índices por su cuenta

### Requirement: Búsqueda exacta por barcode

El sistema SHALL exponer `GET /api/products/barcode/:code`, normalizar el parámetro con la misma regla y devolver el producto con coincidencia exacta, activo o inactivo, solo si tiene código. SHALL responder `404 NOT_FOUND` si el código no existe y `400 VALIDATION_ERROR` con detalle para `barcode` si el formato es inválido. SHALL NO aplicar validación EAN/UPC ni buscar productos sin código por esta ruta.

#### Scenario: Búsqueda con minúsculas y espacios
- **GIVEN** un producto con `barcode: "ABC-123"`
- **WHEN** se solicita `GET /api/products/barcode/%20abc-123%20`
- **THEN** responde `200` con ese producto tras normalizar el parámetro

#### Scenario: Búsqueda de producto inactivo
- **GIVEN** un producto inactivo con código válido
- **WHEN** se busca por su barcode exacto
- **THEN** responde `200` con el producto inactivo

#### Scenario: Código inexistente
- **GIVEN** un código con formato válido no registrado
- **WHEN** se solicita la búsqueda exacta
- **THEN** responde `404 NOT_FOUND` sin crear ni modificar productos

#### Scenario: Formato inválido en el parámetro
- **GIVEN** un parámetro de ruta con un espacio interno o un carácter no permitido
- **WHEN** se solicita la búsqueda
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `barcode`

#### Scenario: Ceros iniciales no se omiten
- **GIVEN** productos con códigos `"000123"` y `"123"`
- **WHEN** se busca exactamente `"000123"`
- **THEN** se devuelve solo el producto con ceros iniciales

#### Scenario: Producto sin código se encuentra por nombre
- **GIVEN** un producto activo sin código y con nombre que contiene "Pan"
- **WHEN** se solicita `GET /api/products/search?q=Pan`
- **THEN** el producto aparece en `items` con `barcode: null`

### Requirement: Edición atómica de barcode con control de versión

El sistema SHALL aceptar cambios de `barcode` solo en `PATCH /api/products/:id` con `expectedVersion` vigente y actualización atómica. El cliente SHALL poder conservarlo omitiéndolo, agregarlo con cadena válida o quitarlo con `null`. Agregar o quitar SHALL incrementar `version` una vez y actualizar `updatedAt`; `null` equivalente SHALL ser no-op. Entrada equivalente SHALL NO modificar esos campos. Rechazos SHALL NO modificar parcialmente el producto ni reasignar referencias.

#### Scenario: Cambio efectivo con versión vigente
- **GIVEN** un producto con `version: 2` y `barcode: "ABC-123"`
- **WHEN** se envía `PATCH` con `expectedVersion: 2` y `barcode: "ABC-124"`
- **THEN** responde `200`, el código cambia, `version` es `3` y `updatedAt` se actualiza

#### Scenario: Entrada equivalente sin cambios efectivos
- **GIVEN** un producto con `barcode: "ABC-123"`, `version: 2` y un `updatedAt` conocido
- **WHEN** se envía `PATCH` con `expectedVersion: 2` y `barcode: "  abc-123 "`
- **THEN** responde `200` y `version` y `updatedAt` conservan sus valores

#### Scenario: Entrada equivalente con versión obsoleta
- **GIVEN** el mismo producto con `version: 3` y un `PATCH` con `expectedVersion: 2`
- **WHEN** se envía un código equivalente al vigente
- **THEN** responde `409 CONFLICT` sin modificar `version` ni `updatedAt`

#### Scenario: Colisión durante la edición
- **GIVEN** otro producto ya usa el código destino
- **WHEN** se edita el barcode con `expectedVersion` vigente
- **THEN** responde `409 CONFLICT` con detalle para `barcode` y el producto permanece intacto

#### Scenario: Formato inválido durante la edición
- **GIVEN** un `PATCH` con `barcode: "AB CD"` y `expectedVersion` vigente
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR` y el producto conserva código, versión y timestamp

#### Scenario: Referencias e histórico no se reasignan
- **GIVEN** una venta y un pedido que referencian el código original
- **WHEN** se cambia o se quita el barcode del producto con versión vigente
- **THEN** esas referencias históricas conservan el código original

#### Scenario: Agregar código a producto sin código
- **GIVEN** un producto sin código con `version: 1`
- **WHEN** se envía PATCH con `expectedVersion: 1` y `barcode: "FRUTA-1"`
- **THEN** responde `200` con `barcode: "FRUTA-1"` y `version: 2`

#### Scenario: Quitar código existente
- **GIVEN** un producto con `barcode: "ABC-123"` y `version: 2`
- **WHEN** se envía PATCH con `expectedVersion: 2` y `barcode: null`
- **THEN** responde `200` con `barcode: null`, `version: 3` y `barcodeNormalized` persistido en `null`

#### Scenario: Quitar código inexistente es no-op
- **GIVEN** un producto sin código y con `version: 1`
- **WHEN** se envía PATCH con `expectedVersion: 1` y `barcode: null`
- **THEN** `version` y `updatedAt` permanecen sin cambios si no hay otra modificación efectiva

## ADDED Requirements

### Requirement: Productos sin código en POS, ventas y reportes

El sistema SHALL permitir encontrar un producto sin código por nombre, agregarlo al carrito del POS usando su `ObjectId` y venderlo sin generar códigos sustitutos. Los snapshots de `Sale.items` SHALL conservar `barcode: null` para esos productos y SHALL NO alterar los históricos con código. Los reportes de stock bajo y productos más vendidos SHALL devolver `barcode: null` cuando corresponda, sin cambiar filtros, orden ni cálculos.

#### Scenario: Venta desde POS de producto sin código
- **GIVEN** un producto activo sin código con precio vigente
- **WHEN** se busca por nombre en el POS, se agrega al carrito y se confirma la venta
- **THEN** la confirmación responde `201`, el renglón usa el `id` del producto y su snapshot tiene `barcode: null`

#### Scenario: Búsqueda exacta sigue disponible para código existente
- **GIVEN** productos con y sin código
- **WHEN** el POS busca un código exacto registrado
- **THEN** se muestra ese producto; los productos sin código no aparecen por código sino por nombre

#### Scenario: Reportes anulables
- **GIVEN** ventas confirmadas de productos con y sin código y un producto activo sin código con stock bajo
- **WHEN** se consultan `/api/reports/top-products` y `/api/reports/low-stock`
- **THEN** ambas respuestas son `200` y exponen `barcode: null` en las filas sin código

#### Scenario: Snapshot histórico inmutable
- **GIVEN** una venta confirmada con `barcode: "CAFE-1"`
- **WHEN** se quita el código del producto o se vende otro producto sin código
- **THEN** el snapshot original conserva `"CAFE-1"` y el ticket existente no cambia
