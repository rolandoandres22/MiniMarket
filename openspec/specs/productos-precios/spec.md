# productos-precios Specification

## Purpose

Define el contrato observable de precios de productos de MiniMarket API: dos modalidades en centavos ARS, cálculo exacto con redondeo comercial, transiciones atómicas, control de versión, relaciones con categorías y proveedores, coordinación transaccional con categorías y preservación de los snapshots históricos de ventas.

## Requirements

### Requirement: Importes monetarios en centavos ARS y límites
El sistema SHALL representar todo importe monetario de productos como entero en centavos ARS entre `0` y `999999999`, inclusive. SHALL rechazar con `400 VALIDATION_ERROR` valores negativos, no enteros, fuera de rango o de tipo incorrecto, con un detalle por campo inválido. El cero SHALL ser válido para costo y precio de venta.

#### Scenario: Importe negativo rechazado
- **GIVEN** un cuerpo de alta con `costPriceCents: -1`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `400` con `error.code = "VALIDATION_ERROR"` y detalle para `costPriceCents`

#### Scenario: Importe no entero o de tipo incorrecto rechazado
- **GIVEN** un cuerpo con `salePriceCents: 12.5` o `salePriceCents: "1200"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `salePriceCents` y no se crea el producto

#### Scenario: Costo y precio cero permitidos
- **GIVEN** un producto `MANUAL` con `costPriceCents: 0` y `salePriceCents: 0`
- **WHEN** se crea
- **THEN** responde `201` y ambos importes se devuelven en `0`

#### Scenario: Límite máximo permitido
- **GIVEN** un importe de `999999999` centavos
- **WHEN** se informa como costo o precio manual
- **THEN** se acepta y se devuelve sin cambios

#### Scenario: Importe sobre el máximo rechazado
- **GIVEN** un importe de `1000000000` centavos
- **WHEN** se informa como costo o precio manual
- **THEN** responde `400 VALIDATION_ERROR` con detalle para ese campo

### Requirement: Modalidad de precio obligatoria y campos del producto
El sistema SHALL exigir `pricingMode` con valor `CALCULATED` o `MANUAL` en toda creación y SHALL devolverlo en las respuestas. Todo producto SHALL exponer `pricingMode`, `costPriceCents`, `profitPercentage`, `salePriceCents`, `version` (entero que inicia en 1), `createdAt` y `updatedAt`, además de los campos comerciales aprobados.

#### Scenario: Alta con modalidad CALCULATED
- **GIVEN** `pricingMode: "CALCULATED"`, `costPriceCents: 1000` y `profitPercentage: 20.00`
- **WHEN** se crea el producto
- **THEN** responde `201` con `version: 1`, `createdAt`, `updatedAt` y `salePriceCents` calculado por el servidor

#### Scenario: Alta con modalidad MANUAL
- **GIVEN** `pricingMode: "MANUAL"` y `salePriceCents: 1500`
- **WHEN** se crea el producto sin costo ni porcentaje
- **THEN** responde `201` con `costPriceCents: null`, `profitPercentage: null` y `version: 1`

#### Scenario: Modalidad ausente o inválida
- **GIVEN** un cuerpo sin `pricingMode` o con `"AUTOMATICO"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `pricingMode`

#### Scenario: Alta con modalidad obligatoria versión inicial y timestamps
- **GIVEN** un cuerpo de alta válido con `pricingMode: "MANUAL"` y `salePriceCents: 2500`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `pricingMode: "MANUAL"`, `version: 1`, `createdAt` y `updatedAt` presentes en formato ISO UTC

### Requirement: Porcentaje de ganancia como recargo sobre el costo
El sistema SHALL interpretar `profitPercentage` como recargo sobre `costPriceCents`, nunca como margen sobre el precio final. SHALL aceptar decimales de `0` a `1000.00` inclusive con hasta dos decimales y SHALL rechazar con `400 VALIDATION_ERROR` valores negativos, mayores a `1000.00` o con más de dos decimales.

#### Scenario: Límite superior aceptado
- **GIVEN** `profitPercentage: 1000.00` con un costo válido
- **WHEN** se crea un producto `CALCULATED`
- **THEN** se acepta el porcentaje y se calcula el precio con `P = 100000`

#### Scenario: Porcentaje sobre el máximo rechazado
- **GIVEN** `profitPercentage: 1000.01`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`

#### Scenario: Más de dos decimales rechazado
- **GIVEN** `profitPercentage: 12.345`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`

#### Scenario: Porcentaje negativo rechazado
- **GIVEN** `profitPercentage: -1`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`

### Requirement: Cálculo exacto del precio en CALCULATED
En `CALCULATED` el sistema SHALL calcular `salePriceCents` en el servidor con `P = profitPercentage × 100` como entero y `floor((costPriceCents × (10000 + P) + 5000) / 10000)`. SHALL usar aritmética entera escalada, BigInt o estrategia decimal equivalente, aplicar redondeo comercial half-up una sola vez al resultado final y validar el límite antes de persistir.

#### Scenario: Creación con precio calculado
- **GIVEN** `costPriceCents: 1000` y `profitPercentage: 20.00`
- **WHEN** se crea un producto `CALCULATED`
- **THEN** `salePriceCents` es `1200`

#### Scenario: Recálculo por cambio de costo
- **GIVEN** un producto `CALCULATED` con costo `1000` y porcentaje `20.00` cuyo precio es `1200`
- **WHEN** se actualiza el costo a `1500`
- **THEN** `salePriceCents` pasa a ser `1800`

#### Scenario: Recálculo por cambio de porcentaje
- **GIVEN** un producto `CALCULATED` con costo `1500` y porcentaje `20.00` cuyo precio es `1800`
- **WHEN** se actualiza el porcentaje a `30.00`
- **THEN** `salePriceCents` pasa a ser `1950`

#### Scenario: Costo cero con recargo
- **GIVEN** `costPriceCents: 0` y `profitPercentage: 20.00`
- **WHEN** se crea un producto `CALCULATED`
- **THEN** `salePriceCents` es `0`

#### Scenario: Redondeo half-up en medio centavo
- **GIVEN** `costPriceCents: 100` y `profitPercentage: 0.50`, cuyo resultado exacto es `100.5` centavos
- **WHEN** se calcula el precio
- **THEN** `salePriceCents` es `101` y no `100`

#### Scenario: Cálculo intermedio exacto
- **GIVEN** `costPriceCents: 333` y `profitPercentage: 33.33`, cuyo resultado exacto es `443.9889` centavos
- **WHEN** se calcula el precio
- **THEN** `salePriceCents` es `444` sin truncamiento intermedio

#### Scenario: Precio calculado sobre el máximo
- **GIVEN** `costPriceCents: 999999999` y `profitPercentage: 1000.00`
- **WHEN** se intenta crear el producto
- **THEN** responde `400 VALIDATION_ERROR` por exceder `999999999` centavos y no persiste el producto

### Requirement: El cliente no fija el precio en CALCULATED
El sistema SHALL rechazar con `400 VALIDATION_ERROR` y un detalle para `salePriceCents` cualquier valor enviado por el cliente en creación o edición de un producto `CALCULATED`. El precio SHALL ser derivado exclusivamente por el servidor a partir del costo y el porcentaje.

#### Scenario: Alta CALCULATED con precio del cliente
- **GIVEN** un cuerpo `CALCULATED` que incluye `salePriceCents: 1200`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `salePriceCents`

#### Scenario: Edición CALCULATED con precio del cliente
- **GIVEN** un producto `CALCULATED` y un `PATCH` con `salePriceCents: 9999`
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR`, el precio sigue siendo el calculado y `version` no cambia

### Requirement: Reglas de la modalidad MANUAL
En `MANUAL` el sistema SHALL tomar `salePriceCents` del usuario, SHALL exigir `profitPercentage` nulo y SHALL aceptar `costPriceCents` nulo o entero válido. Un cambio de costo SHALL NO recalcular el precio y el usuario SHALL poder editar `salePriceCents` directamente.

#### Scenario: Alta con precio manual
- **GIVEN** `pricingMode: "MANUAL"`, `salePriceCents: 2500` y `costPriceCents: 1000`
- **WHEN** se crea el producto
- **THEN** responde `201` con `profitPercentage: null` y `salePriceCents: 2500`

#### Scenario: Cambiar el costo no recalcula en MANUAL
- **GIVEN** un producto `MANUAL` con costo `1000` y precio `2500`
- **WHEN** se actualiza el costo a `1500`
- **THEN** `salePriceCents` sigue siendo `2500`

#### Scenario: Edición directa del precio manual
- **GIVEN** un producto `MANUAL` con precio `2500`
- **WHEN** se envía un `PATCH` con `salePriceCents: 2700`
- **THEN** responde `200` y `salePriceCents` es `2700`

### Requirement: Transición de CALCULATED a MANUAL
El sistema SHALL permitir la transición solo con `pricingMode: "MANUAL"` y `salePriceCents` explícito. SHALL conservar `costPriceCents` como dato informativo, SHALL fijar `profitPercentage` en `null` y SHALL persistir el cambio de forma atómica. Una validación fallida SHALL NO modificar ningún campo del producto.

#### Scenario: Transición válida a MANUAL
- **GIVEN** un producto `CALCULATED` con costo `1000`, porcentaje `20.00` y precio `1200`
- **WHEN** se envía `PATCH` con `pricingMode: "MANUAL"` y `salePriceCents: 1350`
- **THEN** responde `200` con `costPriceCents: 1000`, `profitPercentage: null` y `salePriceCents: 1350`

#### Scenario: Transición incompleta a MANUAL
- **GIVEN** un producto `CALCULATED` y un `PATCH` con `pricingMode: "MANUAL"` sin `salePriceCents`
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR`, el producto sigue en `CALCULATED` y conserva su precio y versión

### Requirement: Transición de MANUAL a CALCULATED
El sistema SHALL permitir la transición solo con `pricingMode: "CALCULATED"`, `costPriceCents` y `profitPercentage` explícitos. SHALL recalcular `salePriceCents` con la fórmula aprobada y SHALL rechazar con `400 VALIDATION_ERROR` un `salePriceCents` enviado por el cliente. La transición SHALL ser atómica y una validación fallida SHALL NO modificar el producto.

#### Scenario: Transición válida a CALCULATED
- **GIVEN** un producto `MANUAL` con precio `2500` y un `PATCH` con `pricingMode: "CALCULATED"`, `costPriceCents: 1000` y `profitPercentage: 20.00`
- **WHEN** se envía la edición
- **THEN** responde `200` con `salePriceCents: 1200` calculado por el servidor

#### Scenario: Transición a CALCULATED con precio del cliente
- **GIVEN** un producto `MANUAL` y un `PATCH` con modo, costo, porcentaje y `salePriceCents: 9999`
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `salePriceCents` y el producto permanece `MANUAL` sin cambios

#### Scenario: Transición a CALCULATED sin costo rechazada
- **GIVEN** un producto `MANUAL` con `version: 2` y un `PATCH` con `pricingMode: "CALCULATED"` y `profitPercentage: 20.00` pero sin `costPriceCents`
- **WHEN** se envía la edición con `expectedVersion: 2`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `costPriceCents` y el producto conserva modalidad, precio, `version` y `updatedAt`

#### Scenario: Transición a CALCULATED sin porcentaje rechazada
- **GIVEN** un producto `MANUAL` con `version: 2` y un `PATCH` con `pricingMode: "CALCULATED"` y `costPriceCents: 1000` pero sin `profitPercentage`
- **WHEN** se envía la edición con `expectedVersion: 2`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage` y el producto conserva modalidad, precio, `version` y `updatedAt`

### Requirement: Persistencia atómica de precio y modalidad
El sistema SHALL persistir costo, porcentaje, precio y modalidad como una sola operación atómica. Si alguna validación falla, SHALL NO escribir valores parciales, SHALL NO incrementar `version` y SHALL devolver el sobre de error correspondiente sin modificar el producto.

#### Scenario: Cambio simultáneo de costo y porcentaje
- **GIVEN** un producto `CALCULATED` con costo `1000`, porcentaje `20.00` y precio `1200`
- **WHEN** se envía un `PATCH` con ambos campos nuevos (`1500` y `30.00`) en una sola solicitud
- **THEN** se persisten juntos el costo, el porcentaje y el precio `1950`, con un solo incremento de `version`

#### Scenario: Validación fallida sin escritura parcial
- **GIVEN** un producto `CALCULATED` y un `PATCH` con `costPriceCents: 1500` y `profitPercentage: 1001`
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR`, el costo sigue en su valor original y `version` no cambia

### Requirement: Control de versión en actualizaciones
El sistema SHALL asignar `version = 1` al crear un producto e SHALL incrementarla exactamente una vez por cada modificación efectiva en `PATCH /api/products/:id` y `PATCH /api/products/:id/status`. Toda modificación SHALL exigir `expectedVersion`; si difiere de la versión persistida, SHALL responder `409 CONFLICT`. Las operaciones sin cambios efectivos y las rechazadas SHALL NO modificar `version` ni `updatedAt`.

#### Scenario: Versión inicial
- **GIVEN** un alta válida de producto
- **WHEN** se crea
- **THEN** el producto se devuelve con `version: 1`

#### Scenario: Actualización con versión esperada vigente
- **GIVEN** un producto con `version: 1` y un `PATCH` con `expectedVersion: 1`
- **WHEN** se aplica un cambio efectivo
- **THEN** responde `200` con `version: 2`

#### Scenario: Conflicto por versión obsoleta
- **GIVEN** un producto con `version: 3` y un `PATCH` con `expectedVersion: 2`
- **WHEN** se envía la edición
- **THEN** responde `409` con `error.code = "CONFLICT"` y el producto conserva sus valores y su versión

#### Scenario: Modificación sin versión esperada
- **GIVEN** un `PATCH /api/products/:id` sin `expectedVersion`
- **WHEN** se envía la modificación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `expectedVersion` y no se modifica el producto

#### Scenario: Operación sin cambios efectivos
- **GIVEN** un producto `MANUAL` con precio `2500`, `version: 4` y un `updatedAt` conocido
- **WHEN** se envía un `PATCH` con `expectedVersion: 4` y `salePriceCents: 2500`
- **THEN** responde `200` y `version` y `updatedAt` conservan sus valores

#### Scenario: Versión esperada con tipo incorrecto rechazada
- **GIVEN** un `PATCH` con `expectedVersion` como cadena, booleano, objeto o `null`
- **WHEN** se valida la solicitud
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `expectedVersion` y no se modifica el producto

#### Scenario: Versión esperada no entera o fuera de rango rechazada
- **GIVEN** un `PATCH` con `expectedVersion` decimal, negativo, cero, no seguro o en notación exponencial
- **WHEN** se valida la solicitud
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `expectedVersion`, sin aplicar default ni modificar el producto

#### Scenario: Conflicto por versión obsoleta con cambio equivalente
- **GIVEN** un producto con `name: "Pan"`, `version: 5` y un `PATCH` con `name: "Pan"` y `expectedVersion: 4`
- **WHEN** se envía la edición aunque el valor solicitado sea equivalente al persistido
- **THEN** responde `409 CONFLICT` y `name`, `version` y `updatedAt` permanecen sin cambios

### Requirement: Preservación de snapshots históricos de ventas
El sistema SHALL NO modificar los snapshots de ventas confirmadas ante cambios de precio, costo, porcentaje, modalidad, barcode u otros datos del catálogo. Los importes y nombres ya registrados en una venta SHALL conservarse con los valores vigentes al momento de confirmarla.

#### Scenario: Cambio de precio no altera una venta previa
- **GIVEN** una venta confirmada con `unitPriceCents: 1200`
- **WHEN** se recalcula el precio del producto a `1800`
- **THEN** el snapshot de esa venta sigue registrando `1200`

#### Scenario: Cambio de barcode no altera una venta previa
- **GIVEN** una venta confirmada con un barcode snapshot
- **WHEN** se edita el barcode del producto a otro único
- **THEN** el barcode del snapshot permanece igual

#### Scenario: Cambio de relaciones no altera ventas ni pedidos previos
- **GIVEN** una venta y un pedido con referencias a la categoría y al proveedor originales
- **WHEN** se cambian `categoryId`, `suppliers` o `primarySupplier` del producto
- **THEN** los snapshots de esa venta y de ese pedido conservan las referencias originales

#### Scenario: Cambios de nombre y campos de precio no reescriben snapshots
- **GIVEN** una venta confirmada con `name`, `barcode` y `unitPriceCents` originales y un producto con costo, porcentaje y modalidad vigentes
- **WHEN** se editan `name`, `costPriceCents`, `profitPercentage`, `pricingMode` y `salePriceCents` del producto
- **THEN** el snapshot conserva el `name`, el `barcode`, el `unitPriceCents` y el `subtotalCents` originales y no incorpora costo, porcentaje ni modalidad nuevos

### Requirement: Categoría existente y activa en altas y reasignaciones
El sistema SHALL exigir `categoryId` referenciando una categoría existente y SHALL responder `404 NOT_FOUND` si no existe. Toda asignación nueva SHALL exigir categoría activa; si está inactiva, SHALL responder `409 CONFLICT`. Mantener la categoría actual en una edición comercial de un producto inactivo SHALL NO contarse como reasignación.

#### Scenario: Alta con categoría inexistente
- **GIVEN** un `categoryId` sin categoría persistida
- **WHEN** se envía `POST /api/products`
- **THEN** responde `404 NOT_FOUND` con detalle para `categoryId` y no se crea el producto

#### Scenario: Alta con categoría inactiva
- **GIVEN** un `categoryId` de categoría inactiva
- **WHEN** se envía la creación
- **THEN** responde `409 CONFLICT` con detalle para `categoryId`

#### Scenario: Reasignación a categoría activa en producto inactivo
- **GIVEN** un producto inactivo con categoría inactiva y otra categoría activa
- **WHEN** se reasigna el producto a la categoría activa mediante PATCH comercial
- **THEN** responde `200` y la nueva categoría queda persistida

#### Scenario: Reasignación a categoría inactiva rechazada
- **GIVEN** un producto con categoría activa y un `PATCH` hacia una categoría inactiva
- **WHEN** se envía la edición con `expectedVersion` vigente
- **THEN** responde `409 CONFLICT` y el producto conserva su categoría y versión

#### Scenario: Edición comercial sin reasignar categoría inactiva
- **GIVEN** un producto inactivo cuya categoría está inactiva
- **WHEN** se edita solo su nombre con `expectedVersion` vigente
- **THEN** responde `200` y la categoría inactiva permanece como referencia

### Requirement: Activación condicionada a categoría activa
El sistema SHALL permitir activar o reactivar un producto solo cuando su categoría resultante esté activa. Si la categoría está inactiva, SHALL responder `409 CONFLICT` con detalle para `categoryId` y SHALL NO modificar `isActive`.

#### Scenario: Reactivación con categoría inactiva
- **GIVEN** un producto inactivo cuya categoría está inactiva
- **WHEN** se envía `PATCH /api/products/:id/status` con `isActive: true` y `expectedVersion` vigente
- **THEN** responde `409 CONFLICT` con detalle para `categoryId`, el producto sigue inactivo y `version` y `updatedAt` no cambian

#### Scenario: Activación con categoría activa
- **GIVEN** un producto inactivo cuya categoría está activa
- **WHEN** se activa mediante `/status` con `expectedVersion` vigente
- **THEN** responde `200` con `isActive: true` y `version` incrementada una vez

#### Scenario: Activación con categoría inactiva rechazada con detalle
- **GIVEN** un producto dado de alta inactivo cuya categoría resultante está inactiva
- **WHEN** se envía `PATCH /api/products/:id/status` con `isActive: true` y `expectedVersion` vigente
- **THEN** responde `409 CONFLICT` con detalle para `categoryId` y el sobre de ADR-008, sin modificar `isActive`, `version` ni `updatedAt`

### Requirement: Separación entre edición comercial y cambio de estado
El sistema SHALL aceptar modificaciones comerciales solo en `PATCH /api/products/:id` y cambios de `isActive` solo en `PATCH /api/products/:id/status`, con cuerpo `{ "isActive": boolean, "expectedVersion": number }`. SHALL rechazar `isActive` en el PATCH comercial con `400 VALIDATION_ERROR` y detalle para `isActive`.

#### Scenario: isActive en PATCH comercial rechazado
- **GIVEN** un `PATCH /api/products/:id` con cambios válidos y `isActive: false`
- **WHEN** se envía la edición
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `isActive` y no se modifica el producto

#### Scenario: Edición comercial con relaciones
- **GIVEN** un `PATCH /api/products/:id` con `categoryId`, `suppliers` o `primarySupplier` y `expectedVersion` vigente
- **WHEN** se envía la edición
- **THEN** responde `200` con las relaciones validadas contra el estado final del producto

#### Scenario: Cambio de estado por la ruta /status
- **GIVEN** un producto activo y `PATCH /api/products/:id/status` con `isActive: false` y versión vigente
- **WHEN** se envía la solicitud
- **THEN** responde `200`, el producto queda inactivo y `version` aumenta exactamente en uno

#### Scenario: Cambio de estado con versión obsoleta
- **GIVEN** un `PATCH /status` con `expectedVersion` distinto del persistido
- **WHEN** se envía la solicitud
- **THEN** responde `409 CONFLICT` y `isActive` y `version` permanecen sin cambios

#### Scenario: Activación sobre producto ya activo sin cambios efectivos
- **GIVEN** un producto activo con `version: 4` y `updatedAt` conocido
- **WHEN** se envía `PATCH /api/products/:id/status` con `isActive: true` y `expectedVersion: 4`
- **THEN** responde `200`, `isActive` sigue `true` y `version` y `updatedAt` conservan sus valores sin consultar el puerto de pedidos

### Requirement: Integridad de `suppliers` y `primarySupplier`
El sistema SHALL aceptar `suppliers` como lista vacía con `primarySupplier: null`; si no está vacía, SHALL exigir que `primarySupplier` pertenezca exactamente a la lista, sin duplicados y con referencias existentes. Toda nueva asociación y todo nuevo principal SHALL ser activos. Las relaciones se validan contra el estado final y se persisten atómicamente.

#### Scenario: Producto sin proveedores
- **GIVEN** un alta con `suppliers: []`
- **WHEN** se crea el producto
- **THEN** responde `201` con `primarySupplier: null`

#### Scenario: Principal perteneciente a la lista
- **GIVEN** dos proveedores activos y `primarySupplier` igual al segundo
- **WHEN** se crea el producto
- **THEN** responde `201` con esa lista y ese principal

#### Scenario: Principal fuera de la lista
- **GIVEN** un `primarySupplier` que no figura en `suppliers`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `primarySupplier`

#### Scenario: Proveedores duplicados
- **GIVEN** un `suppliers` con el mismo proveedor dos veces
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `suppliers`

#### Scenario: Proveedor inexistente
- **GIVEN** un `suppliers` con un identificador no persistido
- **WHEN** se envía la creación
- **THEN** responde `404 NOT_FOUND` con detalle para `suppliers`

#### Scenario: Nueva asociación con proveedor inactivo
- **GIVEN** un producto y un proveedor inactivo no asociado
- **WHEN** se intenta agregarlo a `suppliers`
- **THEN** responde `409 CONFLICT` y la lista no se modifica

#### Scenario: Nuevo principal inactivo
- **GIVEN** un proveedor inactivo ya asociado y un intento de seleccionarlo como principal
- **WHEN** se envía el `PATCH` con versión vigente
- **THEN** responde `409 CONFLICT` y el principal anterior se conserva

#### Scenario: Agregar proveedor activo conservando principal inactivo
- **GIVEN** un producto cuyo principal actual está inactivo desde una desactivación posterior
- **WHEN** se agrega un proveedor activo a `suppliers` sin cambiar el principal
- **THEN** responde `200` y el principal inactivo se conserva sin reemplazo automático

#### Scenario: Cambiar principal a proveedor activo
- **GIVEN** un proveedor activo ya incluido en `suppliers`
- **WHEN** se selecciona como principal con `expectedVersion` vigente
- **THEN** responde `200` y el nuevo principal queda persistido

### Requirement: Preservación de relaciones ante desactivación de proveedor
El sistema SHALL conservar las referencias a proveedores desactivados con posterioridad a su asociación, sin eliminarlas ni reemplazar automáticamente al principal. SHALL permitir reactivar el producto aunque su principal esté inactivo, siempre que las demás validaciones se cumplan.

#### Scenario: Desactivación sin cascada
- **GIVEN** un producto que referencia a un proveedor como principal
- **WHEN** ese proveedor se desactiva mediante `/api/suppliers/:id/status`
- **THEN** el producto conserva la referencia y no se reasigna ningún principal

#### Scenario: Reactivación con principal inactivo
- **GIVEN** un producto inactivo con categoría activa y principal inactivo
- **WHEN** se reactiva mediante `/status` con versión vigente
- **THEN** responde `200` y conserva el principal inactivo sin sustituirlo

### Requirement: Coordinación concurrente entre productos y categorías
El sistema SHALL coordinar una desactivación de categoría con altas, activaciones y reasignaciones de categoría, incluso de productos inactivos, para impedir asignaciones nuevas sobre una categoría inactiva y productos activos en categoría inactiva. SHALL revalidar en cada reintento y SHALL responder `409 CONFLICT` a la operación que ya no sea válida, según ADR-032.

#### Scenario: Carrera entre alta de producto y baja de categoría
- **GIVEN** una categoría activa
- **WHEN** se envían simultáneamente su desactivación y un alta de producto con esa categoría
- **THEN** solo una operación confirma y la otra responde `409 CONFLICT` sin estado inconsistente

#### Scenario: Carrera entre activación de producto y baja de categoría
- **GIVEN** un producto inactivo en categoría activa
- **WHEN** se envían simultáneamente su activación y la desactivación de la categoría
- **THEN** solo una confirma; si gana la baja, el producto no queda activo en categoría inactiva

### Requirement: Errores uniformes en relaciones
El sistema SHALL responder `400 VALIDATION_ERROR` con `details` por campo ante entradas inválidas, `404 NOT_FOUND` ante referencias inexistentes y `409 CONFLICT` ante estados inactivos o concurrencia. SHALL reutilizar el sobre de ADR-008 y SHALL NO introducir `422`.

#### Scenario: Referencia inexistente
- **GIVEN** un `categoryId` o proveedor no persistido
- **WHEN** se envía la alta o la edición
- **THEN** responde `404 NOT_FOUND` con el sobre de ADR-008 y detalle del campo

#### Scenario: Estado inactivo o conflicto concurrente
- **GIVEN** una categoría o un proveedor inactivo en una operación que exige activo
- **WHEN** se envía la modificación
- **THEN** responde `409 CONFLICT` con el sobre de ADR-008 y nunca `422`

#### Scenario: ObjectId mal formado en alta de producto
- **GIVEN** un `POST /api/products` con `categoryId`, `suppliers` o `primarySupplier` con formato ObjectId inválido
- **WHEN** se valida la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para cada campo inválido y no se crea el producto

#### Scenario: ObjectId mal formado en edición de producto
- **GIVEN** un `PATCH /api/products/:id` con `categoryId`, `suppliers` o `primarySupplier` con formato ObjectId inválido y `expectedVersion` vigente
- **WHEN** se valida la edición
- **THEN** responde `400 VALIDATION_ERROR` con detalle para cada campo inválido y el producto permanece sin cambios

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

### Requirement: Seguridad y errores en operaciones de barcode
El sistema SHALL aplicar a altas, ediciones y búsqueda de barcode la autenticación y los roles `admin`/`seller` ya aprobados, con CSRF en mutaciones y `GET` exento. SHALL reutilizar el sobre de ADR-008 con `400`, `401`, `403`, `404` y `409` y SHALL NO introducir `422`.

#### Scenario: Mutación sin CSRF
- **GIVEN** un usuario autenticado que edita un barcode sin `X-CSRF-Token`
- **WHEN** se envía el `PATCH`
- **THEN** responde `403 FORBIDDEN` y el producto no se modifica

#### Scenario: Sin autenticación
- **GIVEN** una solicitud de búsqueda de barcode sin sesión
- **WHEN** se envía el `GET`
- **THEN** responde `401 UNAUTHORIZED` con el sobre de ADR-008

#### Scenario: Mutación con rol insuficiente
- **GIVEN** un usuario autenticado con un rol distinto de `admin` o `seller`
- **WHEN** intenta editar el barcode mediante `PATCH /api/products/:id`
- **THEN** responde `403 FORBIDDEN` con el sobre de ADR-008 y el producto no se modifica

#### Scenario: Búsqueda exenta de CSRF
- **GIVEN** un usuario autenticado sin cabecera CSRF
- **WHEN** consulta `GET /api/products/barcode/:code`
- **THEN** la solicitud se procesa normalmente

#### Scenario: Sin respuestas 422 en barcode
- **GIVEN** una validación de formato o una colisión de barcode rechazadas
- **WHEN** se inspecciona la respuesta
- **THEN** usa `VALIDATION_ERROR` o `CONFLICT` dentro del sobre de ADR-008 y nunca `422`

### Requirement: Bloqueo de desactivación por pedidos pendientes (ADR-033)
El sistema SHALL consultar `hasPendingOrders(productId, { session } = {})` solo en la transición efectiva `isActive: true → false` de `PATCH /api/products/:id/status`, dentro de la misma transacción MongoDB. SHALL responder `409 CONFLICT` sin escribir ante `true`, `"unavailable"`, excepción o resultado inesperado, y SHALL NO derivar `false` de errores ni de la ausencia del adaptador. La identificación SHALL ser por `productId`.

#### Scenario: Desactivación sin pedidos pendientes
- **GIVEN** un producto activo y un adaptador que devuelve `false`
- **WHEN** se desactiva con `expectedVersion` vigente
- **THEN** responde `200`, `isActive` pasa a `false`, `version` aumenta una vez y `updatedAt` se actualiza

#### Scenario: Intento de desactivación con pedido pendiente
- **GIVEN** un producto activo y un adaptador que devuelve `true` por un pedido pendiente
- **WHEN** se intenta desactivarlo con versión vigente
- **THEN** responde `409 CONFLICT` con sobre de ADR-008, el producto sigue activo y `version` no cambia

#### Scenario: Desactivación con varios pedidos pendientes
- **GIVEN** un producto activo con varios pedidos pendientes
- **WHEN** se intenta desactivarlo
- **THEN** el adaptador devuelve `true`, la respuesta es `409 CONFLICT` y no se modifica ningún documento

#### Scenario: Adaptador unavailable bloquea la desactivación
- **GIVEN** un adaptador que devuelve `"unavailable"`
- **WHEN** se solicita una desactivación efectiva
- **THEN** responde `409 CONFLICT` y el producto permanece activo

#### Scenario: Adaptador ausente bloquea preventivamente
- **GIVEN** un contenedor sin adaptador explícito y sin adaptador real de 08
- **WHEN** se solicita una desactivación efectiva
- **THEN** se usa `"unavailable"` por defecto, responde `409 CONFLICT` y la ausencia no se interpreta como sin pedidos

#### Scenario: Excepción del adaptador bloquea sin filtrar errores
- **GIVEN** un adaptador que lanza una excepción de consulta
- **WHEN** se solicita la desactivación
- **THEN** responde `409 CONFLICT` con sobre de ADR-008, sin exponer el error interno y sin escribir

#### Scenario: Resultado inesperado del adaptador
- **GIVEN** un adaptador que devuelve un valor distinto de `true`, `false` o `"unavailable"`
- **WHEN** se decide si se permite la desactivación
- **THEN** se aplica fail-closed, responde `409 CONFLICT` y el producto sigue activo

#### Scenario: No-op sobre producto inactivo sin consulta al puerto
- **GIVEN** un producto inactivo y un `/status` con `isActive: false` y `expectedVersion` vigente
- **WHEN** se procesa la solicitud
- **THEN** responde `200`, el puerto no se consulta y `version` y `updatedAt` conservan sus valores

#### Scenario: Reactivación sin consulta al puerto
- **GIVEN** un producto inactivo con categoría activa y `expectedVersion` vigente
- **WHEN** se envía `/status` con `isActive: true`
- **THEN** responde `200`, el puerto no se consulta y se aplican íntegramente las reglas de ADR-031

#### Scenario: Desactivación efectiva exige expectedVersion
- **GIVEN** un `/status` con `isActive: false` y `expectedVersion` ausente u obsoleto
- **WHEN** se envía la solicitud
- **THEN** responde `400 VALIDATION_ERROR` si falta o `409 CONFLICT` si es obsoleto, sin consultar el puerto ni escribir

#### Scenario: Consulta identificada por productId
- **GIVEN** un adaptador que registra sus argumentos
- **WHEN** se intenta desactivar un producto con barcode y nombre conocidos
- **THEN** el puerto recibe el `productId` del producto, nunca su barcode ni su nombre

#### Scenario: Sobre de ADR-008 sin 422 al bloquear
- **GIVEN** una desactivación bloqueada por pedido pendiente o por fail-closed
- **WHEN** se inspecciona la respuesta
- **THEN** usa `409 CONFLICT` con `{ error: { code, message, details: [] } }` y nunca `422`

### Requirement: Campo técnico `pendingOrderGuardRevision` y composición de servicios (ADR-033)
El sistema SHALL incorporar `Product.pendingOrderGuardRevision` como campo técnico oculto en JSON y OpenAPI y SHALL rechazar con `400 VALIDATION_ERROR` su modificación directa. La resolución del puerto SHALL priorizar adaptador explícito > adaptador real de 08 > `"unavailable"`. `productService` SHALL NO importar `orderService`: `createServices` SHALL inyectar las dependencias.

#### Scenario: Campo técnico ausente en JSON y OpenAPI
- **GIVEN** respuestas de alta, edición, consulta y esquemas OpenAPI de productos
- **WHEN** se inspeccionan las claves y propiedades
- **THEN** ninguna contiene `pendingOrderGuardRevision`

#### Scenario: Modificación directa del campo técnico rechazada
- **GIVEN** un `PATCH /api/products/:id` que incluye `pendingOrderGuardRevision`
- **WHEN** se envía con `expectedVersion` vigente
- **THEN** responde `400 VALIDATION_ERROR` con detalle para ese campo y el producto no se modifica

#### Scenario: Prioridad del adaptador explícito inyectado
- **GIVEN** un adaptador explícito y un adaptador real de 08 disponibles
- **WHEN** se construyen los servicios
- **THEN** `productService` recibe el adaptador explícito, no el real

#### Scenario: Ausencia de adaptador real sin interpretar como sin pedidos
- **GIVEN** un adaptador explícito que devuelve `false` y ningún adaptador real de 08
- **WHEN** se intenta desactivar
- **THEN** el resultado `false` del explícito permite la desactivación; si tampoco hay adaptador explícito se usa `"unavailable"` y se bloquea

#### Scenario: Sin importaciones cruzadas con 08
- **GIVEN** `createServices` construyendo `productService`
- **WHEN** se inspeccionan sus importaciones
- **THEN** `productService` no importa `orderService` y recibe el puerto inyectado

#### Scenario: Escritura técnica sin cambios comerciales (pendiente de integración con 08)
- **GIVEN** una futura operación de 08 que incorpora un producto activo a un pedido pendiente
- **WHEN** escribe `pendingOrderGuardRevision` dentro de su transacción
- **THEN** `version`, `updatedAt`, stock, precio y datos comerciales permanecen intactos; escenario pendiente hasta integrar 08

#### Scenario: Desactivación efectiva sin incremento adicional del contador
- **GIVEN** un producto activo con `pendingOrderGuardRevision` en un valor cualquiera
- **WHEN** se desactiva con `false` del puerto y versión vigente
- **THEN** `version` aumenta una sola vez y el contador técnico no se incrementa adicionalmente

### Requirement: Transacción, reintentos y carreras con pedidos (ADR-033)
La lectura y validación de Product, la consulta al puerto y la actualización de estado SHALL ejecutarse en una sola transacción con la sesión de la operación. Cada reintento SHALL releer Product, verificar su estado, revalidar `expectedVersion` y consultar nuevamente el puerto. Al agotarlos, SHALL traducir a `409` solo un WriteConflict identificado con certeza; otros errores SHALL conservar `500`.

#### Scenario: Adaptador recibe la sesión transaccional
- **GIVEN** un adaptador que registra sus argumentos
- **WHEN** se desactiva un producto
- **THEN** recibe `productId` y un segundo argumento con `session`, y la actualización usa esa misma sesión antes del commit

#### Scenario: Consulta al puerto de pedidos y escritura en la misma transacción
- **GIVEN** una desactivación efectiva
- **WHEN** se inspecciona la secuencia dentro de `withTransaction`
- **THEN** lectura, consulta al puerto y actualización ocurren antes del commit y se abortan juntas ante cualquier fallo

#### Scenario: Validación fallida sin escrituras parciales del puerto
- **GIVEN** una transacción que consultó el puerto con `false` y luego detecta una validación inválida
- **WHEN** se aborta
- **THEN** `isActive`, `version`, `updatedAt` y el contador técnico permanecen sin cambios

#### Scenario: Reintentos con relectura de estado, versión y pedidos
- **GIVEN** un primer intento que falla con `TransientTransactionError`
- **WHEN** se reintenta la desactivación
- **THEN** se vuelve a leer Product, su estado y su versión, se revalida `expectedVersion` y se consulta otra vez el puerto

#### Scenario: WriteConflict agotado y otros errores en desactivación
- **GIVEN** reintentos agotados por un WriteConflict identificado con certeza frente a otro error de infraestructura
- **WHEN** se inspeccionan las respuestas
- **THEN** el WriteConflict responde `409 CONFLICT` con sobre de ADR-008 y el otro error conserva `500 INTERNAL_ERROR`

#### Scenario: Conflicto concurrente entre desactivación y creación de pedido pendiente (pendiente de integración con 08)
- **GIVEN** una futura creación de pedido pendiente que escribe el contador técnico
- **WHEN** compite con la desactivación del producto
- **THEN** solo una confirmación es válida y la perdedora responde `409 CONFLICT`; escenario pendiente hasta integrar 08

#### Scenario: Incorporación concurrente a pedido pendiente existente (pendiente de integración con 08)
- **GIVEN** un pedido pendiente existente y un producto activo
- **WHEN** se incorpora el producto al pedido mientras se intenta desactivarlo
- **THEN** la desactivación queda bloqueada si la incorporación confirma primero; escenario pendiente hasta integrar 08

#### Scenario: Pedido multiproducto sin escrituras parciales (pendiente de integración con 08)
- **GIVEN** un futuro pedido pendiente con varios productos y sus `productId`
- **WHEN** se crea o se modifica
- **THEN** los contadores técnicos se escriben en una sola transacción, en orden determinista, sin escrituras parciales; escenario pendiente hasta integrar 08

#### Scenario: Preservación de snapshots históricos ante desactivación
- **GIVEN** ventas o pedidos históricos que referencian el producto
- **WHEN** se bloquea o se confirma una desactivación
- **THEN** sus snapshots no se modifican ni se reasignan

#### Scenario: Regresión de rutas y validaciones tras ADR-033
- **GIVEN** rutas y validaciones previas de productos y categorías
- **WHEN** se ejecuta la regresión tras incorporar el puerto
- **THEN** conservan su contrato, códigos y sobre de errores y no aparecen respuestas `422`

### Requirement: Campos incompatibles y sobre de errores
El sistema SHALL rechazar con `400 VALIDATION_ERROR` y detalle por campo todo campo incompatible con la modalidad vigente, incluido `profitPercentage` nulo en `CALCULATED` o informado en `MANUAL`. SHALL reutilizar el sobre `{ error: { code, message, details: [] } }` de ADR-008 y SHALL NO introducir respuestas `422`.

#### Scenario: Porcentaje ausente en CALCULATED
- **GIVEN** un alta `CALCULATED` con costo válido y sin `profitPercentage`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`

#### Scenario: Porcentaje informado en MANUAL
- **GIVEN** un alta `MANUAL` con `profitPercentage: 10.00`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`

#### Scenario: Sin respuestas 422
- **GIVEN** cualquiera de las validaciones de precio rechazadas
- **WHEN** se inspecciona la respuesta de error
- **THEN** usa el sobre de ADR-008 con código `VALIDATION_ERROR` o `CONFLICT` y nunca `422`

### Requirement: Escritura de control transaccional sobre Category (ADR-032)
El sistema SHALL ejecutar `$inc` sobre `guardRevision` de Category en la misma transacción y antes de escribir Product en toda alta y toda reasignación efectiva de categoría, con producto activo o inactivo, y en activaciones. El orden SHALL ser Category → Product. El campo SHALL NO devolverse en JSON y SHALL NO modificar `updatedAt`. Los no-op y las ediciones sin reasignación SHALL NO escribir control.

#### Scenario: Alta activa con escritura de control
- **GIVEN** una categoría activa y un alta de producto con `isActive: true`
- **WHEN** se confirma la creación
- **THEN** `guardRevision` de esa categoría aumenta en uno en la misma transacción, `updatedAt` de la categoría permanece intacto y el producto queda activo

#### Scenario: Alta de producto inactivo con escritura de control
- **GIVEN** una categoría activa y un alta con `isActive: false`
- **WHEN** se confirma la creación
- **THEN** `guardRevision` de esa categoría aumenta en uno en la misma transacción y el producto queda inactivo con esa categoría

#### Scenario: Activación con escritura de control
- **GIVEN** un producto inactivo con versión vigente y una categoría activa
- **WHEN** se activa mediante `/status`
- **THEN** la escritura de control sobre Category ocurre antes de escribir Product y la respuesta es `200`

#### Scenario: Reasignación de producto activo con escritura de control
- **GIVEN** un producto activo en la categoría A y una categoría B activa
- **WHEN** se reasigna `categoryId` a B con `expectedVersion` vigente
- **THEN** `guardRevision` de B aumenta en uno antes de escribir Product y el producto queda activo en B

#### Scenario: Reasignación de producto inactivo con escritura de control
- **GIVEN** un producto inactivo en la categoría A y una categoría B activa
- **WHEN** se reasigna `categoryId` a B con `expectedVersion` vigente
- **THEN** `guardRevision` de B aumenta en uno antes de escribir Product y el producto queda inactivo en B

#### Scenario: Reasignación a categoría inactiva sin escritura
- **GIVEN** un producto activo y una categoría destino inactiva
- **WHEN** se envía el cambio de `categoryId`
- **THEN** responde `409 CONFLICT` con detalle para `categoryId` y ni Category ni Product se modifican

#### Scenario: Operación sin cambios efectivos sin escritura de control
- **GIVEN** un `PATCH` con `expectedVersion` vigente y valores equivalentes a los vigentes
- **WHEN** se procesa
- **THEN** `guardRevision`, `version` y `updatedAt` conservan sus valores

#### Scenario: Edición comercial sin reasignación sin escritura de control
- **GIVEN** un producto activo
- **WHEN** se modifica solo su nombre con `expectedVersion` vigente
- **THEN** `guardRevision` de su categoría no cambia

#### Scenario: Campo técnico ausente en respuestas
- **GIVEN** respuestas de alta, edición, consulta de producto y consulta de categoría
- **WHEN** se inspeccionan las claves devueltas
- **THEN** ninguna contiene `guardRevision` ni otro campo de control técnico

### Requirement: Transacción compartida y fail-closed del adaptador (ADR-027/ADR-032)
El sistema SHALL invocar `hasActiveProducts(categoryId, { session })` dentro de la misma transacción que modifica `Category.isActive`. Ante `true`, `unavailable` o una excepción del adaptador, SHALL responder `409 CONFLICT` sin modificar Category ni Product; solo ante `false` SHALL confirmar la baja. El adaptador SHALL NO devolver `false` como consecuencia de un error de consulta.

#### Scenario: Adaptador recibe la sesión
- **GIVEN** un adaptador que registra sus argumentos
- **WHEN** se desactiva una categoría
- **THEN** recibe `categoryId` y un segundo argumento con `session`, y la escritura de `isActive` usa esa misma sesión

#### Scenario: Consulta y escritura en la misma transacción
- **GIVEN** una desactivación de categoría
- **WHEN** se inspecciona la secuencia dentro de `withTransaction`
- **THEN** la consulta al adaptador y la actualización de Category ocurren antes del commit y se abortan juntas ante cualquier fallo

#### Scenario: Adaptador no disponible
- **GIVEN** un adaptador que devuelve `unavailable`
- **WHEN** se solicita la baja de una categoría
- **THEN** responde `409 CONFLICT` con detalle `{ field: 'isActive', message }` y no se escribe Category ni Product

#### Scenario: Adaptador falla con excepción
- **GIVEN** un adaptador que lanza un error de consulta
- **WHEN** se solicita la baja de una categoría
- **THEN** responde `409 CONFLICT` sin modificar datos y el error interno no se expone en el sobre

#### Scenario: Error de consulta nunca se interpreta como ausencia de productos
- **GIVEN** un adaptador que falla al consultar
- **WHEN** el servicio decide si puede desactivar
- **THEN** NO trata el fallo como `false` y la categoría permanece activa

#### Scenario: Baja con solo productos inactivos
- **GIVEN** un adaptador que devuelve `false` usando la sesión compartida
- **WHEN** se desactiva la categoría
- **THEN** responde `200` y `isActive` pasa a `false` sin cascadas ni reasignaciones

### Requirement: Reintentos, versiones y ausencia de escrituras parciales (ADR-004/ADR-017/ADR-032)
Ante `TransientTransactionError`, el sistema SHALL reintentar la transacción completa releyendo `isActive` de Category y `version` de Product, y SHALL revalidar `expectedVersion` antes de cada escritura. El incremento de `version` y la actualización de `updatedAt` SHALL ocurrir solo en el commit confirmado. Toda operación rechazada SHALL abortar sin dejar escrituras parciales en Category ni en Product.

#### Scenario: Reintento con versión obsoleta
- **GIVEN** un primer intento que falla con `TransientTransactionError` y otra operación que incrementa `version`
- **WHEN** se reintenta la transacción
- **THEN** la relectura detecta la discrepancia con `expectedVersion`, responde `409 CONFLICT` y `version` no se incrementa dos veces

#### Scenario: Reintento con categoría desactivada
- **GIVEN** un primer intento que leyó la categoría activa y una baja que se confirma antes del reintento
- **WHEN** se reintenta una activación de producto
- **THEN** la relectura ve `isActive: false`, responde `409 CONFLICT` y no queda producto activo en categoría inactiva

#### Scenario: Reintento que confirma una sola vez
- **GIVEN** un primer intento transitorio sin cambios externos
- **WHEN** el reintento confirma
- **THEN** `version` aumenta exactamente una vez y `updatedAt` se actualiza una sola vez

#### Scenario: Validación fallida sin escrituras parciales
- **GIVEN** una transacción que ya escribió control sobre Category y luego detecta un proveedor inválido
- **WHEN** se aborta
- **THEN** ni `guardRevision` ni Product resultan modificados y la respuesta es `400 VALIDATION_ERROR`

#### Scenario: Colisión de barcode sin escrituras parciales
- **GIVEN** un alta activa cuyo `barcodeNormalized` ya existe
- **WHEN** MongoDB rechaza el índice único dentro de la transacción
- **THEN** responde `409 CONFLICT` con detalle para `barcode` y la escritura de control se revierte

### Requirement: Traducción acotada de WriteConflict al agotar reintentos (ADR-032)
El sistema SHALL traducir a `409 CONFLICT` únicamente un `WriteConflict` identificado con certeza cuando se agotan los reintentos, usando el sobre de ADR-008. SHALL conservar `500 INTERNAL_ERROR` del manejo global para cualquier otro error transitorio o de infraestructura y SHALL NO convertirlos indiscriminadamente en conflictos de negocio.

#### Scenario: WriteConflict identificado al agotar reintentos
- **GIVEN** todos los reintentos agotados por un `WriteConflict` sobre Category
- **WHEN** se inspecciona la respuesta
- **THEN** es `409 CONFLICT` con sobre de ADR-008 y sin detalles internos

#### Scenario: Transitorio distinto de WriteConflict
- **GIVEN** todos los reintentos agotados por un error de selección de réplica u otro fallo de infraestructura no clasificable como WriteConflict
- **WHEN** se inspecciona la respuesta
- **THEN** es `500 INTERNAL_ERROR` con el sobre de ADR-008 del manejo global, sin detalles internos y sin presentarse como conflicto de negocio

#### Scenario: Semántica de transacciones previas conservada
- **GIVEN** una transacción de revocación de sesiones que agota reintentos transitorios
- **WHEN** se compara con el comportamiento anterior a ADR-032
- **THEN** conserva su semántica original sin la traducción nueva de WriteConflict

#### Scenario: Distinción explícita entre WriteConflict e infraestructura
- **GIVEN** dos operaciones con reintentos agotados: una por WriteConflict confirmado y otra por error de infraestructura no clasificado
- **WHEN** se comparan las respuestas
- **THEN** la primera es `409 CONFLICT` y la segunda `500 INTERNAL_ERROR`, ambas con el sobre de ADR-008, sin `422` y sin mezclar sus códigos

### Requirement: Carreras concurrentes con reasignación (ADR-032)
El sistema SHALL garantizar, bajo escrituras concurrentes, que ninguna asignación nueva de categoría —incluso en productos inactivos— se confirme con la categoría inactiva y que ningún producto activo quede en categoría inactiva. La operación perdedora SHALL revalidar en el reintento y SHALL responder `409 CONFLICT` cuando la categoría ya esté inactiva; si la asignación inactiva confirma primero, la baja SHALL poder confirmar tras reintentar.

#### Scenario: Reasignación concurrente con baja de la categoría destino
- **GIVEN** un producto activo en A y una categoría B activa
- **WHEN** se envían simultáneamente la reasignación a B y la desactivación de B
- **THEN** solo una confirma; si gana la baja, el producto sigue en A o la reasignación responde `409` y nunca queda activo en B inactiva

#### Scenario: Baja gana una carrera de activación
- **GIVEN** un producto inactivo y una categoría activa
- **WHEN** compiten su activación y la desactivación de la categoría y gana la baja
- **THEN** la desactivación confirma, el reintento de activación responde `409 CONFLICT` y el producto permanece inactivo

#### Scenario: Alta gana una carrera de baja
- **GIVEN** una categoría activa
- **WHEN** compiten un alta activa y la desactivación y gana el alta
- **THEN** el alta confirma, el reintento de la baja consulta productos activos y responde `409 CONFLICT`, dejando la categoría activa

#### Scenario: Carrera entre alta de producto inactivo y baja — gana la baja
- **GIVEN** una categoría activa
- **WHEN** compiten su desactivación y un alta con `isActive: false` y gana la baja
- **THEN** el alta reintenta, vuelve a leer `isActive: false`, responde `409 CONFLICT` con detalle para `categoryId` y no crea el producto

#### Scenario: Carrera entre alta de producto inactivo y baja — gana el alta
- **GIVEN** una categoría activa
- **WHEN** compiten un alta con `isActive: false` y la desactivación y gana el alta
- **THEN** el alta confirma con la categoría activa; el reintento de la baja consulta solo productos activos, confirma y el producto inactivo conserva la referencia

#### Scenario: Carrera entre reasignación de producto inactivo y baja destino — gana la baja
- **GIVEN** un producto inactivo en A y una categoría B activa
- **WHEN** compiten la reasignación a B y la desactivación de B y gana la baja
- **THEN** la reasignación reintenta, ve B inactiva, responde `409 CONFLICT` y el producto conserva A

#### Scenario: Carrera entre reasignación de producto inactivo y baja destino — gana la reasignación
- **GIVEN** un producto inactivo en A y una categoría B activa
- **WHEN** compiten la reasignación a B y la desactivación de B y gana la reasignación
- **THEN** el producto queda inactivo en B con B activa al momento de la asignación y el reintento de la baja puede confirmar conservando la referencia

#### Scenario: Invariante final tras carreras concurrentes
- **GIVEN** ejecutadas las carreras de alta, activación y reasignación, con productos activos e inactivos, frente a bajas
- **WHEN** se consulta el estado final
- **THEN** no existe producto activo en categoría inactiva ni asignación nueva confirmada cuando la categoría estaba inactiva

### Requirement: Compatibilidad de inyección y de operaciones de categoría (ADR-032)
El sistema SHALL aceptar `hasActiveProducts(categoryId, { session })` con el segundo argumento opcional para conservar los dobles existentes. SHALL construir el adaptador real y `productService` en `createServices` sin dependencias circulares, con prioridad adaptador explícito > `ProductModel` > `unavailable`, y SHALL conservar las operaciones de categoría y su contrato público.

#### Scenario: Doble existente sin segundo argumento
- **GIVEN** un doble que acepta solo `categoryId`
- **WHEN** se desactiva una categoría
- **THEN** se invoca con normalidad y su resultado `true` o `false` decide la respuesta sin exigir `session`

#### Scenario: Sin adaptador ni ProductModel
- **GIVEN** un contenedor sin adaptador explícito y sin `ProductModel`
- **WHEN** se intenta desactivar una categoría
- **THEN** se usa el adaptador `unavailable` de ADR-027 y responde `409 CONFLICT`

#### Scenario: Prioridad del adaptador inyectado
- **GIVEN** un adaptador explícito y un `ProductModel` disponibles
- **WHEN** se construyen los servicios
- **THEN** `categoryService` recibe el adaptador explícito y no el derivado del modelo

#### Scenario: Ausencia de dependencias circulares
- **GIVEN** `createServices` construyendo `categoryService` y `productService`
- **WHEN** se inspeccionan las importaciones de ambos servicios
- **THEN** ninguno importa al otro y todos los modelos y funciones se inyectan desde el contenedor

#### Scenario: Activación de categoría existente
- **GIVEN** una categoría inactiva
- **WHEN** se reactiva mediante `/api/categories/:id/status`
- **THEN** responde `200` sin invocar al adaptador de productos activos

#### Scenario: Contrato público de categorías inalterado
- **GIVEN** una categoría con escritura de control reciente
- **WHEN** se consulta mediante la API
- **THEN** la respuesta conserva exactamente las claves públicas anteriores, sin `guardRevision` y sin cambios en `updatedAt` por la escritura técnica

### Requirement: Separación de rutas de listado, búsqueda y barcode (ADR-034)
El sistema SHALL exponer `GET /api/products` como listado con filtros opcionales y paginación sin `q`, y `GET /api/products/search` como búsqueda que exige `q` y comparte filtros y paginación. SHALL conservar `GET /api/products/barcode/:code` y `GET /api/products/:id` y SHALL registrar las rutas estáticas antes de `/:id`.

#### Scenario: Listado sin parámetro q
- **GIVEN** un `GET /api/products` sin `q`
- **WHEN** se envía con filtros opcionales
- **THEN** responde el listado paginado y cualquier `q` informado en esa ruta se rechaza con `400 VALIDATION_ERROR`

#### Scenario: Ruta search registrada antes de /:id
- **GIVEN** el registro de rutas Express del módulo
- **WHEN** se solicita `GET /api/products/search?q=abc`
- **THEN** se resuelve la búsqueda parcial y `search` no se interpreta como un `id` de producto

#### Scenario: Ruta barcode registrada antes de /:id
- **GIVEN** el registro de rutas Express del módulo
- **WHEN** se solicita `GET /api/products/barcode/ABC-123`
- **THEN** se resuelve la búsqueda exacta de ADR-030 y el segmento `barcode` no se interpreta como un `id`

### Requirement: Parámetros y filtros de listados de productos (ADR-034)
El sistema SHALL aceptar `page` entero positivo default `1`, `limit` entero `1..100` default `20`, `categoryId` y `supplierId` ObjectId válidos, `isActive` solo `"true"` o `"false"`, y `q` solo en `/search` con `trim` y `1..100` caracteres. SHALL combinar filtros con AND y SHALL NO admitir filtros de precio, stock ni orden arbitrario.

#### Scenario: Listado sin parámetros usa defaults
- **GIVEN** un `GET /api/products` sin parámetros
- **WHEN** se procesa
- **THEN** responde `200` con `page` `1` y `limit` `20`

#### Scenario: Página y límite personalizados válidos
- **GIVEN** un `GET /api/products?page=2&limit=10`
- **WHEN** se procesa
- **THEN** responde `200` con `page` `2`, `limit` `10` y los elementos de esa página

#### Scenario: Límite 100 aceptado
- **GIVEN** un `GET /api/products?limit=100`
- **WHEN** se procesa
- **THEN** responde `200` con `limit` `100`

#### Scenario: Límite mayor que 100 rechazado
- **GIVEN** un `GET /api/products?limit=101`
- **WHEN** se valida
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `limit`

#### Scenario: Page inválido rechazado
- **GIVEN** un `page` igual a `0`, negativo, decimal o no numérico
- **WHEN** se valida el listado
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `page` y no se aplica un default

#### Scenario: Límite inválido rechazado
- **GIVEN** un `limit` igual a `0`, decimal o no numérico
- **WHEN** se valida el listado
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `limit`

#### Scenario: Límite negativo rechazado
- **GIVEN** un `GET /api/products?limit=-1`
- **WHEN** se valida el listado
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `limit`, sin aplicar el default

#### Scenario: Page y limit fuera del rango de enteros seguros rechazados
- **GIVEN** un `page` o `limit` mayor que `Number.MAX_SAFE_INTEGER`, menor que `-Number.MAX_SAFE_INTEGER` o con precisión no segura
- **WHEN** se validan los parámetros
- **THEN** responde `400 VALIDATION_ERROR` con detalle para el campo correspondiente, sin conversión ni default

#### Scenario: Notación exponencial rechazada
- **GIVEN** un `page` o `limit` en notación exponencial
- **WHEN** se validan los parámetros
- **THEN** responde `400 VALIDATION_ERROR` con detalle del campo, sin convertirlo a entero

#### Scenario: Filtro por categoría
- **GIVEN** productos en varias categorías y un `categoryId` válido
- **WHEN** se lista con ese filtro
- **THEN** devuelve solo los productos de esa categoría por coincidencia exacta

#### Scenario: Filtro por proveedor principal
- **GIVEN** un proveedor asignado como `primarySupplier`
- **WHEN** se lista con ese `supplierId`
- **THEN** devuelve los productos que lo tienen como principal

#### Scenario: Filtro por proveedor secundario
- **GIVEN** un proveedor presente solo en `suppliers`
- **WHEN** se lista con ese `supplierId`
- **THEN** devuelve esos productos por pertenencia a la lista, no solo por principal

#### Scenario: Filtro por proveedor inactivo asociado
- **GIVEN** un proveedor inactivo cuya referencia se conservó en `suppliers`
- **WHEN** se lista con ese `supplierId`
- **THEN** devuelve los productos que conservan la referencia, sin cascadas ni reemplazo

#### Scenario: Filtro isActive true
- **GIVEN** productos activos e inactivos
- **WHEN** se lista con `isActive=true`
- **THEN** devuelve solo los activos

#### Scenario: Filtro isActive false
- **GIVEN** productos activos e inactivos
- **WHEN** se lista con `isActive=false`
- **THEN** devuelve solo los inactivos

#### Scenario: Omisión de isActive incluye ambos estados
- **GIVEN** productos activos e inactivos
- **WHEN** se lista sin `isActive`
- **THEN** devuelve ambos estados

#### Scenario: Combinación de filtros con AND
- **GIVEN** filtros de categoría, proveedor, estado y `q`
- **WHEN** se listan productos con todos ellos
- **THEN** devuelve solo los documentos que cumplen simultáneamente cada filtro

#### Scenario: ObjectId mal formado rechazado
- **GIVEN** un `categoryId` o `supplierId` con formato inválido
- **WHEN** se valida el listado
- **THEN** responde `400 VALIDATION_ERROR` con detalle para el campo

#### Scenario: ObjectId válido sin coincidencias
- **GIVEN** un ObjectId bien formado no asociado a ningún producto
- **WHEN** se lista con ese filtro
- **THEN** responde `200` con `items: []` y `totalPages` `0`, sin `404`

#### Scenario: Parámetro desconocido rechazado
- **GIVEN** un parámetro de consulta fuera del contrato, como un rango de precio o stock
- **WHEN** se valida el listado
- **THEN** responde `400 VALIDATION_ERROR` con detalle para ese parámetro

#### Scenario: Parámetro repetido rechazado
- **GIVEN** un parámetro admitido informado dos veces
- **WHEN** se valida la consulta
- **THEN** responde `400 VALIDATION_ERROR` con detalle para el parámetro repetido

#### Scenario: q rechazado en el listado general
- **GIVEN** un `GET /api/products?q=algo`
- **WHEN** se valida la solicitud
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `q`

#### Scenario: Sin 422 en validaciones de listado
- **GIVEN** cualquiera de las validaciones rechazadas de `page`, `limit`, filtros o `q`
- **WHEN** se inspecciona la respuesta
- **THEN** usa `400 VALIDATION_ERROR` con el sobre de ADR-008 y nunca `422`

### Requirement: Búsqueda parcial por nombre (ADR-034)
El sistema SHALL aplicar `q` solo sobre `Product.name` con coincidencia parcial insensible a mayúsculas, escapando metacaracteres de expresión regular y tratándolos como texto literal. SHALL rechazar `q` ausente, vacío tras `trim()` o mayor que `100` caracteres en `/search` y SHALL NO buscar en barcode, descripción, categoría ni proveedores.

#### Scenario: Búsqueda parcial por nombre
- **GIVEN** productos cuyos nombres contienen el término buscado
- **WHEN** se solicita `GET /api/products/search?q=lact`
- **THEN** devuelve los productos con coincidencia parcial en `name`

#### Scenario: Búsqueda insensible a mayúsculas
- **GIVEN** un producto con nombre en mayúsculas y `q` en minúsculas
- **WHEN** se busca
- **THEN** el producto aparece en los resultados

#### Scenario: Trim de q
- **GIVEN** un `q` con espacios alrededor del término
- **WHEN** se normaliza y busca
- **THEN** se usa el valor recortado y se devuelven las coincidencias

#### Scenario: q de un carácter aceptado
- **GIVEN** un `GET /api/products/search?q=A` y un producto cuyo `name` contiene `A`
- **WHEN** se valida y ejecuta la búsqueda
- **THEN** responde `200` con la coincidencia y `q` conserva su longitud mínima de un carácter

#### Scenario: q de 100 caracteres aceptado
- **GIVEN** un `q` de exactamente 100 caracteres tras `trim()`
- **WHEN** se valida y ejecuta la búsqueda
- **THEN** responde `200` y el límite superior se acepta sin recorte

#### Scenario: q ausente en la búsqueda
- **GIVEN** un `GET /api/products/search` sin `q`
- **WHEN** se valida
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `q`

#### Scenario: q vacío tras trim
- **GIVEN** un `q` compuesto solo por espacios
- **WHEN** se valida
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `q`

#### Scenario: q de 101 caracteres rechazado
- **GIVEN** un `q` de 101 caracteres tras `trim()`
- **WHEN** se valida
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `q` y sin ejecutar la búsqueda

#### Scenario: Metacaracteres de regex tratados como texto literal
- **GIVEN** un `q` que contiene puntos, asteriscos u otros metacaracteres
- **WHEN** se construye la expresión de búsqueda
- **THEN** los caracteres se escapan y solo coinciden como texto literal en `name`

#### Scenario: q no busca barcode ni otros campos
- **GIVEN** un producto cuyo barcode, descripción, categoría o proveedor contiene el término y cuyo `name` no lo contiene
- **WHEN** se busca con ese `q`
- **THEN** el producto no aparece en los resultados

### Requirement: Envelope, orden y totales de listados de productos (ADR-034)
El sistema SHALL devolver `{ items, page, limit, total, totalPages }` en ambos endpoints, con `totalPages = ceil(total / limit)` y `0` sin coincidencias, ordenados por `createdAt DESC, _id DESC`. SHALL responder `200` con `items: []` ante consultas sin coincidencias y páginas posteriores a la última, sin prometer paginación congelada frente a inserciones concurrentes.

#### Scenario: Orden por createdAt descendente
- **GIVEN** productos con fechas de creación distintas
- **WHEN** se lista
- **THEN** `items` aparece con `createdAt` descendente

#### Scenario: Desempate por _id descendente
- **GIVEN** productos con el mismo `createdAt`
- **WHEN** se lista
- **THEN** el orden se desempata por `_id` descendente y es repetible

#### Scenario: Total y totalPages correctos
- **GIVEN** un filtro que coincide con 45 productos y `limit` `20`
- **WHEN** se consulta la página `2`
- **THEN** `total` es `45`, `totalPages` es `3` y `items` contiene la página solicitada

#### Scenario: Resultados vacíos responden 200
- **GIVEN** un filtro válido sin coincidencias
- **WHEN** se consulta
- **THEN** responde `200` con `items: []`, `total` `0` y `totalPages` `0`

#### Scenario: Página posterior a la última responde 200 vacío
- **GIVEN** una última página calculada menor que la solicitada
- **WHEN** se pide esa página posterior
- **THEN** responde `200` con `items: []` y los valores de paginación solicitados

#### Scenario: Inserción concurrente sin promesa de paginación congelada
- **GIVEN** una consulta paginada y una inserción concurrente de productos
- **WHEN** se repite la consulta
- **THEN** el contrato no promete que las páginas permanezcan congeladas frente a esa inserción

### Requirement: Seguridad y ausencia de efectos colaterales en consultas de productos (ADR-034)
El sistema SHALL aplicar autenticación y roles de productos a ambos endpoints, con `GET` exento de CSRF, y SHALL responder `401`/`403` según ADR-008. Las consultas SHALL NO modificar `version`, `updatedAt`, `Category.guardRevision`, `Product.pendingOrderGuardRevision` ni datos comerciales, y SHALL NO exponer campos técnicos.

#### Scenario: GET de listados exento de CSRF
- **GIVEN** un usuario autenticado sin cabecera CSRF
- **WHEN** consulta `/api/products` o `/api/products/search`
- **THEN** la solicitud se procesa normalmente

#### Scenario: Listado sin autenticación
- **GIVEN** una solicitud de listado o búsqueda sin sesión
- **WHEN** se envía el `GET`
- **THEN** responde `401 UNAUTHORIZED` con el sobre de ADR-008

#### Scenario: Listado sin autorización
- **GIVEN** una sesión autenticada sin el rol requerido para productos
- **WHEN** solicita el listado
- **THEN** responde `403 FORBIDDEN` con el sobre de ADR-008

#### Scenario: Campos técnicos ausentes en respuestas de listado
- **GIVEN** productos con claves derivadas y contadores técnicos persistidos
- **WHEN** se inspeccionan `items` de ambos endpoints y sus esquemas OpenAPI
- **THEN** no aparecen `barcodeNormalized`, `pendingOrderGuardRevision` ni otros campos internos

#### Scenario: Consultas sin escrituras ni incrementos
- **GIVEN** productos y categorías con valores conocidos de `version`, `updatedAt` y contadores técnicos
- **WHEN** se ejecutan listados y búsquedas
- **THEN** ninguno de esos valores cambia y no se modifica ningún dato comercial

### Requirement: Representación JSON y validación decimal de `profitPercentage` (ADR-035)
El sistema SHALL representar `profitPercentage` como número JSON (`number`) en solicitudes y respuestas y SHALL rechazar cadenas decimales. SHALL aceptar solo valores entre `0` y `1000` inclusive con hasta dos decimales significativos, SHALL permitir el cero y SHALL NO redondear automáticamente un porcentaje inválido. `20.5` y `20.50` SHALL representar el mismo valor y la salida JSON SHALL conservar un número aunque no preserve ceros decimales finales.

#### Scenario: Tipo numérico en solicitud y respuesta
- **GIVEN** un alta `CALCULATED` con `profitPercentage: 20.5` como número JSON
- **WHEN** se crea el producto y se consulta su detalle
- **THEN** la respuesta devuelve `profitPercentage` como número, no como cadena

#### Scenario: Cadena decimal rechazada
- **GIVEN** un cuerpo con `profitPercentage: "20.50"`
- **WHEN** se envía la creación o edición
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage` y no se crea ni modifica el producto

#### Scenario: Porcentaje cero aceptado
- **GIVEN** `profitPercentage: 0` con un costo válido en `CALCULATED`
- **WHEN** se crea el producto
- **THEN** se acepta y `salePriceCents` equivale al costo

#### Scenario: Límite 1000 aceptado
- **GIVEN** `profitPercentage: 1000`
- **WHEN** se valida el porcentaje con un costo válido
- **THEN** se acepta como límite superior inclusive

#### Scenario: 1000.01 rechazado
- **GIVEN** `profitPercentage: 1000.01`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`, sin ajustarlo a `1000`

#### Scenario: Dos decimales significativos aceptados
- **GIVEN** `profitPercentage: 0.29` o `profitPercentage: 999.99`
- **WHEN** se validan
- **THEN** se aceptan como valores con dos decimales dentro del rango

#### Scenario: Un decimal aceptado
- **GIVEN** `profitPercentage: 0.1` o `profitPercentage: 20.5`
- **WHEN** se validan
- **THEN** se aceptan como valores con un decimal dentro del rango

#### Scenario: Tres decimales rechazados sin redondeo
- **GIVEN** `profitPercentage: 20.555` o `profitPercentage: 0.001`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage`, sin redondear a dos decimales

#### Scenario: Equivalencia entre 20.5 y 20.50
- **GIVEN** dos solicitudes con `profitPercentage: 20.5` y `profitPercentage: 20.50`
- **WHEN** se crean productos `CALCULATED` con el mismo costo
- **THEN** ambas se aceptan, producen el mismo `salePriceCents` y el mismo valor numérico

#### Scenario: Notación exponencial por valor decimal canónico
- **GIVEN** porcentajes en notación exponencial como `1e1` y `1e-3`
- **WHEN** se validan por su representación decimal canónica
- **THEN** `1e1` se acepta como `10` y `1e-3` se rechaza por equivaler a `0.001` con tres decimales

#### Scenario: Serialización sin ceros finales
- **GIVEN** un producto con `profitPercentage` enviado como `20.50`
- **WHEN** se serializa en una respuesta
- **THEN** el campo se devuelve como el número `20.5`, sin exponer representación escalada ni ceros finales

#### Scenario: Esquema OpenAPI del porcentaje
- **GIVEN** el documento OpenAPI del módulo
- **WHEN** se inspecciona el esquema de `profitPercentage`
- **THEN** declara `type: 'number'`, `minimum: 0`, `maximum: 1000`, `multipleOf: 0.01` y `nullable: true` solo para la modalidad `MANUAL`

#### Scenario: Error uniforme por porcentaje inválido
- **GIVEN** un `profitPercentage` inválido por tipo, rango o decimales
- **WHEN** se inspecciona la respuesta
- **THEN** usa `400 VALIDATION_ERROR` con el sobre `{ error: { code, message, details: [] } }` de ADR-008 y nunca `422`

#### Scenario: Rechazo sin modificar producto ni versión
- **GIVEN** un producto persistido con valores y versión conocidos
- **WHEN** se envía un `PATCH` con un `profitPercentage` inválido y `expectedVersion` vigente
- **THEN** responde `400 VALIDATION_ERROR` y el producto conserva su porcentaje, `version` y `updatedAt`

### Requirement: Conversión exacta a centésimas y entero escalado oculto (ADR-035)
El sistema SHALL derivar `P = profitPercentage × 100` a partir de la representación decimal canónica del número recibido, mediante manipulación decimal de dígitos o aritmética entera escalada, sin depender de multiplicación binaria de punto flotante y sin tolerancias arbitrarias. SHALL conservar sin cambios la fórmula de ADR-004 y el redondeo half-up único sobre el precio calculado. SHALL permitir persistir internamente un entero escalado, que SHALL NO exponerse en JSON ni en OpenAPI.

#### Scenario: Centésimas exactas para 0.29
- **GIVEN** `profitPercentage: 0.29` cuya representación binaria aproximada no es exacta
- **WHEN** se convierte a centésimas desde su representación decimal canónica
- **THEN** `P` es exactamente `29`

#### Scenario: Centésimas exactas para 0.1
- **GIVEN** `profitPercentage: 0.1`
- **WHEN** se convierte a centésimas
- **THEN** `P` es exactamente `10`, sin residuo de punto flotante

#### Scenario: Mismo entero para 20.5 y 20.50
- **GIVEN** los valores equivalentes `20.5` y `20.50`
- **WHEN** se convierten a centésimas
- **THEN** ambos producen `P = 2050`

#### Scenario: Centésimas en 999.99 y 1000
- **GIVEN** `profitPercentage: 999.99` y `profitPercentage: 1000`
- **WHEN** se convierten a centésimas
- **THEN** producen `P = 99999` y `P = 100000` respectivamente

#### Scenario: Sin multiplicación binaria ni tolerancias
- **GIVEN** un porcentaje con dos decimales o un valor con más de dos decimales cercano a uno válido
- **WHEN** se valida y convierte
- **THEN** la conversión no depende de `Math.round(valor * 100)` ni de tolerancias, y el valor con exceso de decimales se rechaza

#### Scenario: Fórmula de ADR-004 aplicada con P entero
- **GIVEN** `costPriceCents: 100` y `profitPercentage: 0.5`
- **WHEN** se calcula el precio con `P = 50` mediante la fórmula aprobada
- **THEN** `salePriceCents` es `101` y la fórmula `floor((cost × (10000 + P) + 5000) / 10000)` no se modifica

#### Scenario: Half-up único sobre el precio calculado
- **GIVEN** un cálculo con resultado fraccionario en centavos
- **WHEN** se aplica el redondeo comercial previsto en ADR-004
- **THEN** half-up se aplica una sola vez al precio final, sin redondeos intermedios del porcentaje

#### Scenario: Entero escalado no expuesto
- **GIVEN** un producto persistido con un entero escalado interno para el porcentaje
- **WHEN** se consulta por detalle o listado y se revisa el esquema OpenAPI
- **THEN** ese entero no aparece en la respuesta ni en la documentación; solo se expone `profitPercentage` como número

### Requirement: Modalidades y persistencia de `profitPercentage` (ADR-035)
El sistema SHALL exigir un número en `CALCULATED` y SHALL exigir `null` en `MANUAL`, conservando las transiciones atómicas de ADR-004. Todo recálculo SHALL usar la conversión exacta a centésimas y SHALL persistir junto con la modalidad y el precio en una sola operación, sin modificar el producto ante una validación fallida.

#### Scenario: CALCULATED exige porcentaje numérico
- **GIVEN** un alta o edición `CALCULATED` con `profitPercentage: 20.5`
- **WHEN** se valida la modalidad
- **THEN** se acepta el número y se calcula el precio en el servidor

#### Scenario: CALCULATED con porcentaje nulo rechazado
- **GIVEN** un producto `CALCULATED` con `profitPercentage: null`
- **WHEN** se envía un `PATCH` con `expectedVersion` vigente
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage` y no se modifica el producto

#### Scenario: MANUAL exige porcentaje nulo
- **GIVEN** un alta `MANUAL` con `salePriceCents` explícito
- **WHEN** se crea el producto sin porcentaje
- **THEN** responde `201` con `profitPercentage: null`

#### Scenario: MANUAL con porcentaje numérico rechazado
- **GIVEN** un alta o edición `MANUAL` con `profitPercentage: 20.5`
- **WHEN** se valida la modalidad
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `profitPercentage` y no se crea ni modifica el producto

#### Scenario: Transición a MANUAL fija porcentaje nulo
- **GIVEN** un producto `CALCULATED` con porcentaje numérico
- **WHEN** se transiciona a `MANUAL` con `salePriceCents` explícito
- **THEN** la transición es atómica y `profitPercentage` pasa a `null` conservando el costo informativo

#### Scenario: Transición a CALCULATED exige porcentaje numérico
- **GIVEN** un producto `MANUAL` con `profitPercentage: null`
- **WHEN** se transiciona a `CALCULATED` con `profitPercentage: 20.50` y costo válido
- **THEN** se acepta el número como equivalente a `20.5`, se recalcula el precio y se persiste en una sola operación

#### Scenario: Recálculo exacto por cambio de porcentaje
- **GIVEN** un producto `CALCULATED` con costo `1500` y porcentaje `20.5`
- **WHEN** se cambia el porcentaje a `30.29` con `expectedVersion` vigente
- **THEN** `P` se deriva de forma exacta como `3029`, `salePriceCents` se recalcula con la fórmula de ADR-004 y `version` incrementa una sola vez

### Requirement: Campos base del producto — `name` (ADR-036)
El sistema SHALL exigir `name` como string obligatorio en POST, aplicar `trim()` y aceptar 1..150 puntos de código Unicode; SHALL permitir letras, números, espacios internos, acentos y símbolos comerciales sin exigir unicidad ni aplicar ADR-030; SHALL rechazar `null`, no string y nombres vacíos con `400 VALIDATION_ERROR`; SHALL permitir su edición en PATCH con incremento único de `version` y no-op tras `trim` equivalente, conforme a ADR-004; la búsqueda parcial SHALL regirse por ADR-034.

#### Scenario: Nombre válido aceptado
- **GIVEN** un cuerpo de alta con `name: "  Pan Lactal  "` y los demás campos obligatorios válidos
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `name: "Pan Lactal"` y `version: 1`

#### Scenario: Nombre omitido rechazado
- **GIVEN** un cuerpo de alta sin `name`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `name` y no se crea el producto

#### Scenario: Nombre null rechazado
- **GIVEN** un cuerpo de alta con `name: null`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `name`

#### Scenario: Nombre no string rechazado
- **GIVEN** un cuerpo de alta con `name: 123`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `name`

#### Scenario: Nombre vacío tras trim rechazado
- **GIVEN** un cuerpo de alta con `name: "   "`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `name`

#### Scenario: Nombre de un carácter aceptado
- **GIVEN** un cuerpo de alta con `name: "A"`
- **WHEN** se envía la creación
- **THEN** responde `201` y `name` se persiste como `"A"`

#### Scenario: Nombre de 150 puntos de código aceptado
- **GIVEN** un cuerpo de alta con `name` de exactamente 150 puntos de código Unicode
- **WHEN** se envía la creación
- **THEN** responde `201` y `name` se conserva íntegro tras `trim()`

#### Scenario: Nombre de 151 puntos de código rechazado
- **GIVEN** un cuerpo de alta con `name` de 151 puntos de código Unicode
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `name`

#### Scenario: Caracteres Unicode permitidos
- **GIVEN** un cuerpo de alta con `name: "Café 100% — Ñandú ✅"`
- **WHEN** se envía la creación
- **THEN** responde `201` y el nombre se persiste sin normalizarse ni perder acentos ni símbolos

#### Scenario: Nombre comercial duplicado permitido
- **GIVEN** un producto existente con `name: "Leche entera"`
- **WHEN** se crea otro producto válido con el mismo `name` y barcode distinto
- **THEN** responde `201`, sin conflicto por unicidad de nombre

#### Scenario: PATCH efectivo de nombre incrementa versión
- **GIVEN** un producto con `name: "Viejo"`, `version: 3` y `updatedAt` conocido
- **WHEN** se envía `PATCH /api/products/:id` con `name: "Nuevo"` y `expectedVersion: 3`
- **THEN** responde `200` con `name: "Nuevo"`, `version: 4` y `updatedAt` actualizado una sola vez

#### Scenario: PATCH equivalente de name tras trim es no-op
- **GIVEN** un producto con `name: "Pan"`, `version: 4` y `updatedAt` conocido
- **WHEN** se envía un PATCH con `name: "  Pan  "` y `expectedVersion: 4`
- **THEN** responde `200` y `version` y `updatedAt` conservan sus valores

### Requirement: Campos base del producto — `description` (ADR-036)
El sistema SHALL aceptar `description` como string opcional con `trim()` y 0..500 puntos de código Unicode, con default `""` en POST; SHALL rechazar `null`, no string y longitudes fuera de rango con `400 VALIDATION_ERROR`; en PATCH SHALL conservar el valor omitido, limpiarlo con `""` y tratar la entrada equivalente tras `trim` como no-op sin cambiar `version` ni `updatedAt`, conforme a ADR-004.

#### Scenario: Descripción omitida usa cadena vacía
- **GIVEN** un cuerpo de alta válido sin `description`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `description: ""`

#### Scenario: Descripción vacía aceptada
- **GIVEN** un cuerpo de alta con `description: ""`
- **WHEN** se envía la creación
- **THEN** responde `201` con `description: ""`

#### Scenario: Descripción de 500 puntos de código aceptada
- **GIVEN** un cuerpo de alta con `description` de exactamente 500 puntos de código Unicode
- **WHEN** se envía la creación
- **THEN** responde `201` y la descripción se conserva íntegra tras `trim()`

#### Scenario: Descripción de 501 puntos de código rechazada
- **GIVEN** un cuerpo de alta con `description` de 501 puntos de código Unicode
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `description`

#### Scenario: Descripción null rechazada
- **GIVEN** un cuerpo de alta con `description: null`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `description`

#### Scenario: Descripción de tipo inválido rechazada
- **GIVEN** un cuerpo de alta con `description: 42` o `description: {}`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `description`

#### Scenario: PATCH sin descripción conserva valor
- **GIVEN** un producto con `description: "Sin lactosa"`, `version: 2` y `updatedAt` conocido
- **WHEN** se envía un PATCH con `name: "Leche light"` y `expectedVersion: 2`
- **THEN** responde `200` y `description` permanece `"Sin lactosa"`

#### Scenario: PATCH con cadena vacía limpia descripción
- **GIVEN** un producto con `description: "Sin lactosa"` y `expectedVersion: 2` vigente
- **WHEN** se envía un PATCH con `description: ""`
- **THEN** responde `200` con `description: ""`, `version: 3` y `updatedAt` actualizado

#### Scenario: PATCH equivalente de description tras trim es no-op
- **GIVEN** un producto con `description: "Sin lactosa"`, `version: 3` y `updatedAt` conocido
- **WHEN** se envía un PATCH con `description: "  Sin lactosa  "` y `expectedVersion: 3`
- **THEN** responde `200` y `version` y `updatedAt` conservan sus valores

### Requirement: Stock inicial y prohibición de edición de stock (ADR-036)
El sistema SHALL aceptar `stock` solo en POST como entero opcional seguro, default `0` y rango `0..999999999`, como saldo inicial sin movimientos de 05; SHALL rechazar valores inválidos con `400 VALIDATION_ERROR`. Todo `stock` en PATCH comercial o de estado SHALL ser rechazado con `400` aun si coincide con el saldo. El modelo persistido SHALL NO fijar mínimo cero; 05 SHALL gestionar los cambios posteriores.

#### Scenario: Stock omitido usa cero
- **GIVEN** un cuerpo de alta válido sin `stock`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `stock: 0`

#### Scenario: Stock inicial cero aceptado
- **GIVEN** un cuerpo de alta con `stock: 0`
- **WHEN** se envía la creación
- **THEN** responde `201` con `stock: 0`

#### Scenario: Stock inicial positivo aceptado
- **GIVEN** un cuerpo de alta con `stock: 7`
- **WHEN** se envía la creación
- **THEN** responde `201` con `stock: 7` como saldo inicial

#### Scenario: Stock inicial máximo aceptado
- **GIVEN** un cuerpo de alta con `stock: 999999999`
- **WHEN** se envía la creación
- **THEN** responde `201` y el saldo se persiste sin cambios

#### Scenario: Stock inicial negativo rechazado
- **GIVEN** un cuerpo de alta con `stock: -1`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock` y no se crea el producto

#### Scenario: Stock fraccionario rechazado
- **GIVEN** un cuerpo de alta con `stock: 1.5`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock`

#### Scenario: Stock como cadena rechazado
- **GIVEN** un cuerpo de alta con `stock: "10"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock`

#### Scenario: Stock null rechazado
- **GIVEN** un cuerpo de alta con `stock: null`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock`

#### Scenario: Stock fuera de rango rechazado
- **GIVEN** un cuerpo de alta con `stock: 1000000000` o un valor no seguro
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock`

#### Scenario: Stock en PATCH comercial rechazado
- **GIVEN** un producto con `version: 2` y `expectedVersion: 2` vigente
- **WHEN** se envía `PATCH /api/products/:id` con `stock: 10`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock` y no se modifica el producto

#### Scenario: Stock en PATCH de estado rechazado
- **GIVEN** un producto activo con `expectedVersion` vigente
- **WHEN** se envía `PATCH /api/products/:id/status` con `isActive: false` y `stock: 10`
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock` y no se consulta el puerto de pedidos

#### Scenario: Stock igual al persistido en PATCH rechazado
- **GIVEN** un producto con `stock: 0` y `expectedVersion` vigente
- **WHEN** se envía un PATCH con `stock: 0` junto con un campo válido
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `stock`, sin escrituras parciales

#### Scenario: Alta con saldo inicial no crea movimiento de 05
- **GIVEN** un cuerpo de alta con `stock: 5`
- **WHEN** se confirma la creación y se revisa el origen de movimientos de inventario
- **THEN** se persiste `stock: 5` y no se genera ningún `StockMovement` ni operación de 05

#### Scenario: Modificaciones posteriores de stock delegadas a 05
- **GIVEN** un producto con saldo inicial persistido
- **WHEN** se revisan los endpoints aprobados de 04 y el contrato futuro de 05
- **THEN** 04 no expone operación que modifique stock y 05 es el único módulo que lo cambia mediante movimientos autorizados; la integración queda pendiente, no ejecutada

### Requirement: Umbral mínimo `minStock` (ADR-036)
El sistema SHALL aceptar `minStock` como entero opcional seguro en POST y PATCH comercial, con default `0` y rango `0..999999999`; SHALL rechazar valores inválidos con `400 VALIDATION_ERROR` y SHALL NO exigir `minStock <= stock`. En PATCH SHALL exigir `expectedVersion` según ADR-004, con `409 CONFLICT`, incremento único y `updatedAt` ante cambio efectivo, no-op sin cambios y rechazo en `/status`.

#### Scenario: MinStock omitido usa cero
- **GIVEN** un cuerpo de alta válido sin `minStock`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `201` con `minStock: 0`

#### Scenario: MinStock cero aceptado
- **GIVEN** un cuerpo de alta con `minStock: 0`
- **WHEN** se envía la creación
- **THEN** responde `201` con `minStock: 0`

#### Scenario: MinStock positivo aceptado
- **GIVEN** un cuerpo de alta con `minStock: 3`
- **WHEN** se envía la creación
- **THEN** responde `201` con `minStock: 3`

#### Scenario: MinStock máximo aceptado
- **GIVEN** un cuerpo de alta con `minStock: 999999999`
- **WHEN** se envía la creación
- **THEN** responde `201` y el umbral se persiste sin cambios

#### Scenario: MinStock negativo rechazado
- **GIVEN** un cuerpo de alta con `minStock: -1`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `minStock`

#### Scenario: MinStock decimal rechazado
- **GIVEN** un cuerpo de alta con `minStock: 2.5`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `minStock`

#### Scenario: MinStock como cadena rechazado
- **GIVEN** un cuerpo de alta con `minStock: "3"`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `minStock`

#### Scenario: MinStock null rechazado
- **GIVEN** un cuerpo de alta con `minStock: null`
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `minStock`

#### Scenario: MinStock fuera de rango rechazado
- **GIVEN** un cuerpo de alta con `minStock: 1000000000` o un valor no seguro
- **WHEN** se envía la creación
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `minStock`

#### Scenario: MinStock mayor que stock aceptado
- **GIVEN** un cuerpo de alta con `stock: 2` y `minStock: 10`
- **WHEN** se envía la creación
- **THEN** responde `201` con ambos valores, sin exigir `minStock <= stock`

#### Scenario: PATCH de minStock con versión vigente
- **GIVEN** un producto con `minStock: 3`, `version: 2` y `expectedVersion: 2`
- **WHEN** se envía `PATCH /api/products/:id` con `minStock: 5`
- **THEN** responde `200` con `minStock: 5`, `version: 3` y `updatedAt` actualizado

#### Scenario: PATCH de minStock con versión obsoleta
- **GIVEN** un producto con `version: 4` y un PATCH con `expectedVersion: 3`
- **WHEN** se envía `minStock: 5`
- **THEN** responde `409 CONFLICT` y `minStock`, `version` y `updatedAt` permanecen sin cambios

#### Scenario: PATCH equivalente de minStock sin cambios
- **GIVEN** un producto con `minStock: 5`, `version: 3` y `updatedAt` conocido
- **WHEN** se envía un PATCH con `minStock: 5` y `expectedVersion: 3`
- **THEN** responde `200` y `version` y `updatedAt` conservan sus valores

### Requirement: Validación, errores e integridad de campos base (ADR-036)
El sistema SHALL rechazar campos desconocidos o prohibidos y validaciones fallidas con `400 VALIDATION_ERROR`, `details` por campo y sobre de ADR-008, sin `422` ni escrituras parciales; SHALL devolver `409 CONFLICT` por versión obsoleta; SHALL documentar tipos, límites, defaults y ausencia de `stock` en PATCH; SHALL conservar ADR-004, ADR-030 a ADR-035, ADR-032 y ADR-033, sin movimientos ni resolver ADR-002.

#### Scenario: Validación fallida de campos base sin escrituras parciales
- **GIVEN** un producto con `name: "Viejo"`, `version: 2` y `updatedAt` conocido
- **WHEN** se envía un PATCH con `name: "Nuevo"` y `minStock: -1` y `expectedVersion: 2`
- **THEN** responde `400 VALIDATION_ERROR` y `name`, `version` y `updatedAt` permanecen intactos

#### Scenario: Varios campos inválidos con detalles por campo
- **GIVEN** un cuerpo de alta con `name: ""`, `description` de 501 puntos de código, `stock: -1` y `minStock: "3"`
- **WHEN** se envía `POST /api/products`
- **THEN** responde `400 VALIDATION_ERROR` con un detalle para cada uno de los cuatro campos

#### Scenario: Sobre uniforme y ausencia de 422
- **GIVEN** cualquiera de las validaciones de campos base rechazadas
- **WHEN** se inspecciona la respuesta
- **THEN** usa `{ error: { code: "VALIDATION_ERROR", message, details: [] } }` con HTTP `400` y nunca `422`

#### Scenario: OpenAPI refleja tipos límites obligatoriedad y defaults
- **GIVEN** la documentación OpenAPI del change
- **WHEN** se inspeccionan los esquemas de alta y edición de productos
- **THEN** `name` figura como string obligatorio de 1..150 puntos de código tras trim, `description` como string opcional con default `""` y 0..500, `stock` y `minStock` como enteros `0..999999999` con default `0`, y no aparece `422`

#### Scenario: Stock prohibido en esquemas de PATCH
- **GIVEN** los esquemas OpenAPI de `PATCH /api/products/:id` y `PATCH /api/products/:id/status`
- **WHEN** se revisan sus propiedades permitidas
- **THEN** `stock` no figura en ninguno de los dos esquemas

#### Scenario: Alta con categoría activa y coordinación ADR-032
- **GIVEN** un alta válida con `name`, `description`, `stock` y `minStock` y una categoría activa
- **WHEN** se confirma la transacción
- **THEN** se persiste el producto y la escritura de control sobre Category ocurre antes que la de Product en la misma transacción; con categoría inactiva responde `409 CONFLICT` sin escribir

#### Scenario: Preservación de barcode proveedores y precios
- **GIVEN** un producto con barcode, proveedores, `pricingMode` y precios vigentes
- **WHEN** se edita solo `name`, `description` o `minStock` con `expectedVersion` vigente
- **THEN** barcode, `suppliers`, `primarySupplier`, `pricingMode` y los importes permanecen sin cambios y los snapshots históricos no se alteran
