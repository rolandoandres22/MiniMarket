# Diseño: Productos y cálculo de precios

## Arquitectura y límites
- Node.js + JavaScript ESM + Express + Mongoose; arquitectura rutas/controladores/servicios/modelos/middlewares.
- Consultar `reference/02-arquitectura.md` y `reference/03-contratos-api.md` antes de editar.
- Permisos y estados aprobados en `reference/01-requisitos.md`; no agregar endpoints ni roles ajenos al contrato.
- ADR-004 fija el contrato de precios, ADR-030 el de barcode, ADR-031 el de relaciones con categorías y proveedores, ADR-032 la coordinación transaccional con categorías, ADR-033 el bloqueo de desactivación por pedidos pendientes, ADR-034 los listados, la búsqueda por nombre y la paginación, ADR-035 la representación JSON y la precisión de `profitPercentage` y ADR-036 los campos base del producto y la política de stock inicial. Este cambio no implementa inventario, ventas, pedidos ni módulos futuros; las integraciones con 05, 06 y 08 quedaron verificadas donde existe evidencia, dentro de las limitaciones registradas en D12.
- Manejo de errores coherente, validación, respuestas JSON y documentación Swagger.

## Modelo Product — campos de precio (ADR-004), barcode (ADR-030) y relaciones (ADR-031)

| Campo | Tipo y restricción | Regla |
|---|---|---|
| `name` | string, `trim()`, 1..150 puntos de código Unicode | Obligatorio en POST; editable en PATCH comercial; sin unicidad ni normalización de barcode |
| `description` | string, `trim()`, 0..500 puntos de código Unicode | Opcional en POST con default `""`; en PATCH, omitido conserva y `""` limpia |
| `stock` | entero seguro `0..999999999` solo en POST | Default `0`; saldo inicial sin movimiento de 05; prohibido en ambos PATCH; el modelo persistido no fija mínimo cero |
| `minStock` | entero seguro `0..999999999` | Default `0`; editable en PATCH con `expectedVersion`; sin relación con `stock`; prohibido en `/status` |
| `barcode` | string `^[A-Z0-9_-]{1,64}$` | Obligatorio, público y almacenado normalizado |
| `barcodeNormalized` | string derivado | Clave interna para unicidad y búsqueda; excluida de JSON |
| `categoryId` | ObjectId referenciado | Obligatorio; debe existir; nueva asignación exige categoría activa |
| `suppliers` | arreglo de ObjectId | Puede estar vacío; sin duplicados; referencias existentes; nuevas asociaciones exigen proveedor activo |
| `primarySupplier` | ObjectId o `null` | `null` si `suppliers` está vacío; si hay lista, debe pertenecer a ella; nueva selección exige activo |
| `pricingMode` | enum `CALCULATED` \| `MANUAL` | Obligatorio en alta y en cualquier cambio de modalidad |
| `costPriceCents` | entero `0..999999999` | Obligatorio en `CALCULATED`; opcional/`null` en `MANUAL` |
| `profitPercentage` | número JSON `0..1000`, máximo dos decimales significativos, `null` en `MANUAL` | Obligatorio en `CALCULATED`; recargo sobre el costo; entero escalado interno oculto (ADR-035) |
| `salePriceCents` | entero `0..999999999` | Obligatorio en ambos modos; calculado por el servidor solo en `CALCULATED` |
| `isActive` | booleano | Solo se modifica en `PATCH /api/products/:id/status` |
| `version` | entero | Inicia en `1`; una sola incrementación por modificación efectiva |
| `createdAt` / `updatedAt` | timestamps ISO UTC | Gestionados por el modelo |

Los campos comerciales aprobados (`name`, `description`, `stock`, `minStock`) se rigen por ADR-036 y `reference/04-datos-y-reglas.md:9`. La representación wire de `profitPercentage` quedó resuelta en ADR-035: número JSON, sin cadenas decimales, con conversión exacta y entero escalado opcional solo en persistencia. El barcode se rige por ADR-030, con normalización definida y clave derivada oculta; `categoryId`, `suppliers`, `primarySupplier` e `isActive` se rigen por ADR-031. ADR-032 incorpora `guardRevision` en `Category` como campo técnico oculto: no cambia el contrato público de categorías.

## Campos base y política de stock inicial (ADR-036)

### Validación de entrada frente a modelo persistido
- `name`: string obligatorio en POST y editable en PATCH comercial. Se aplica `trim()` y se exigen 1..150 puntos de código Unicode después del trim; el recuento usa puntos de código (`[...value].length`), no `String.prototype.length`, que cuenta unidades UTF-16. Se permiten letras, números, espacios internos, acentos y símbolos comerciales; no se exige unicidad ni se aplica la normalización de ADR-030. `null`, valores no string y nombres vacíos tras `trim()` dan `400 VALIDATION_ERROR`. En PATCH, el cambio efectivo incrementa `version` una vez según ADR-004 y una entrada equivalente tras `trim()` es no-op sin `updatedAt`. La búsqueda parcial sigue rigiéndose por ADR-034.
- `description`: string opcional con `trim()` y 0..500 puntos de código Unicode; default `""` en POST y cadena vacía permitida. Se rechazan `null` y valores no string. En PATCH, un campo omitido conserva el valor, `description: ""` lo limpia y una entrada equivalente tras `trim()` es no-op sin `updatedAt`.
- `stock`: entero JSON opcional solo en POST, `Number.isSafeInteger`, rango `0..999999999` y default `0`. Se interpreta como saldo inicial de apertura: no crea movimientos de 05 ni operaciones de inventario. Se rechazan negativos, decimales, strings, `null`, valores no seguros y fuera de rango. En `PATCH /api/products/:id` y en `PATCH /api/products/:id/status` se rechaza con `400 VALIDATION_ERROR` aunque el valor enviado coincida con el persistido. La restricción de no negatividad pertenece al DTO de alta: el esquema persistido NO debe declarar `min: 0` para `stock`, de modo que 05 pueda registrar saldos negativos autorizados mediante movimientos.
- `minStock`: entero JSON opcional en POST y editable en PATCH comercial con `Number.isSafeInteger`, rango `0..999999999` y default `0`. No se impone `minStock <= stock`. Exige `expectedVersion` conforme a ADR-004: cambio efectivo incrementa `version` y actualiza `updatedAt` una sola vez, no-op los conserva y versión obsoleta da `409 CONFLICT`. Queda prohibido en `/status`.
- No reutilizar `src/validators/category.validator.js` tal cual: usa `String.prototype.length` y límites propios de categorías; los productos cuentan puntos de código Unicode y deben usar validadores propios.

### Errores, atomicidad e integración
- Campos desconocidos o prohibidos y cualquier validación fallida dan `400 VALIDATION_ERROR` con `details` por campo y el sobre de ADR-008; versión obsoleta da `409 CONFLICT`; no se introduce `422` ni se permiten escrituras parciales.
- El alta conserva la coordinación transaccional Category → Product de ADR-032, el bloqueo de ADR-033 y las reglas de precios, barcode y relaciones de ADR-004, ADR-030, ADR-031 y ADR-035.
- 05-inventario debe partir del saldo inicial persistido y es el único módulo que modifica existencias mediante movimientos auditables. La integración quedó verificada en el Incremento B con `tests/integration/productInventoryIntegration.test.js` sobre base Atlas derivada, sin cambio de contrato ni de reglas de stock. ADR-002 sigue pendiente para 06 y no se resuelve aquí.

## Cálculo de precios
- `P = profitPercentage × 100`, expresado como entero (`20.00` → `2000`).
- `salePriceCents = floor((costPriceCents × (10000 + P) + 5000) / 10000)`.
- Redondeo comercial half-up aplicado **una sola vez** al resultado final; sin redondeos intermedios.
- Aritmética exacta: entera escalada, BigInt o estrategia decimal equivalente. No confiar en `Number` para el porcentaje.
- Validar `0 ≤ salePriceCents ≤ 999999999` antes de persistir.
- Ejemplos de contrato: `(1000, 20.00) → 1200`; `(100, 0.50) → 101`; `(333, 33.33) → 444`; `(0, 20.00) → 0`. Los literales `20.00` y `20.50` son números JSON: el formato no preserva ceros finales (ADR-035).

## Representación y precisión de `profitPercentage` (ADR-035)

### Tipo y esquema público
- `profitPercentage` es `number` en solicitudes y respuestas; se rechazan cadenas como `"20.50"` con `400 VALIDATION_ERROR` y detalle para el campo.
- Rango `0..1000` inclusive, máximo dos decimales significativos y cero permitido. `20.5` y `20.50` son el mismo valor; no se redondean porcentajes inválidos.
- Esquema OpenAPI previsto: `type: 'number'`, `minimum: 0`, `maximum: 1000`, `multipleOf: 0.01`, `nullable: true` solo en `MANUAL`. La validación decimal exacta se aplica en servidor, más allá de lo que el esquema puede expresar.
- La salida JSON devuelve un número y no preserva ceros decimales finales: un valor enviado como `20.50` se devuelve como `20.5`.

### Conversión exacta a centésimas
- Orden previsto: exigir `typeof value === 'number'` y `Number.isFinite`; validar `0 ≤ value ≤ 1000`; obtener la representación decimal canónica con `String(value)` y expandir notación exponencial a decimal plano para contar cifras fraccionarias; rechazar sin redondear si hay más de dos decimales; derivar `P` desplazando el punto decimal dos posiciones con manipulación de dígitos o BigInt escalado, nunca con `Math.round(value * 100)`; usar `P` entero en la fórmula de ADR-004 y validar el precio resultante.
- No se admiten tolerancias arbitrarias: un valor con más de dos decimales se rechaza aunque esté muy cerca de uno válido.
- Casos previstos: `0.1 → P=10`; `0.29 → P=29`; `20.5` y `20.50 → P=2050`; `999.99 → P=99999`; `1000 → P=100000`. Se rechazan `20.555`, `0.001` y `1000.01`. Notación exponencial: `1e-3` equivale a `0.001` y se rechaza; `1e1` equivale a `10` y se acepta.

### Persistencia, modalidades y errores
- El entero escalado es un detalle interno opcional; no se expone en JSON ni en OpenAPI. La fórmula de ADR-004 y el half-up único sobre el precio calculado no se modifican.
- En `CALCULATED` el porcentaje es obligatorio y numérico; en `MANUAL` es `null`. Las transiciones en ambos sentidos conservan las reglas de ADR-004, recalculan con `P` exacto y persisten de forma atómica.
- Rechazo con `400 VALIDATION_ERROR` y detalle `profitPercentage` usando el sobre de ADR-008, sin `422`. Una operación inválida no modifica producto, `version` ni `updatedAt`.
- Pruebas previstas: unitarias de tipo, rangos, decimales y conversión sin artefactos de punto flotante; integración de recálculo y transiciones; contrato del esquema OpenAPI y de la serialización numérica. No se declaran aprobadas sin ejecutarlas.

## Modalidades y transiciones

| Modalidad | Quién fija el precio | Costo | Porcentaje | Cambio de costo |
|---|---|---|---|---|
| `CALCULATED` | Servidor, siempre | Obligatorio | Obligatorio | Recalcula el precio |
| `MANUAL` | Usuario | `null` o entero válido | `null` | No recalcula |

- `CALCULATED → MANUAL`: exige `pricingMode: "MANUAL"` y `salePriceCents` explícito; conserva `costPriceCents` como dato informativo y fija `profitPercentage: null`.
- `MANUAL → CALCULATED`: exige modo, costo y porcentaje explícitos; recalcula el precio y rechaza `salePriceCents` del cliente.
- Toda transición y todo recálculo se persisten en una sola operación atómica; una validación fallida no modifica el producto ni su versión.

## Atomicidad, concurrencia y errores
- Actualización condicional con filtro `{ _id, version: expectedVersion }` e incremento atómico de `version`; reintento de transacciones completas ante `TransientTransactionError` según ADR-017, releyendo la versión antes de reintentar.
- `expectedVersion` es obligatorio tanto en `PATCH /api/products/:id` como en `PATCH /api/products/:id/status`; sin él, `400 VALIDATION_ERROR` con detalle para `expectedVersion`.
- Detectar no-op comparando valores efectivos: sin cambios efectivos no hay incremento de `version` ni actualización de `updatedAt`; los errores tampoco los modifican.
- Sobre de error de ADR-008: `400 VALIDATION_ERROR` con `details` por campo, `404 NOT_FOUND` para referencias inexistentes y `409 CONFLICT` para duplicados, estados inactivos y discrepancia de versión. No se introduce `422`.
- `PATCH /api/products/:id` no escribe `stock` ni `isActive`; las operaciones de inventario se diseñan en 05. Los snapshots de ventas y pedidos no se reescriben.

## Seguridad e integridad
- Roles `admin` y `seller` en las rutas de productos; CSRF de ADR-001 en mutaciones autenticadas por cookie, con `GET` exento.
- No loguear tokens, cookies, contraseñas ni secretos; nunca incrustar claves.
- La baja es lógica; se conservan referencias e históricos. El guarda de categoría con productos activos sigue fail-closed según ADR-027 y ADR-031 no lo relaja; ADR-032 define su ejecución dentro de la transacción compartida con el adaptador real.

## Normalización y consulta de barcode (ADR-030)
- Normalización obligatoria en orden: `trim()`, Unicode NFKC y `toUpperCase()`. El valor resultante debe coincidir con `^[A-Z0-9_-]{1,64}$`.
- Se rechazan espacios internos y caracteres fuera de `A-Z`, `0-9`, `-` y `_` con `400 VALIDATION_ERROR` y detalle `{ field: 'barcode', message }`. No se valida EAN/UPC.
- Los ceros iniciales son significativos: `"000123"` y `"123"` son códigos distintos.
- Se persiste el valor público normalizado en `barcode` y la clave `barcodeNormalized` para unicidad y búsqueda; el campo derivado no se devuelve en respuestas JSON.
- Índice único global sobre `barcodeNormalized`, incluidos productos activos e inactivos. Un error de índice se traduce a `409 CONFLICT` con detalle para `barcode`, sin modificar el producto existente.
- `GET /api/products/barcode/:code` normaliza el parámetro y busca coincidencia exacta en activos e inactivos; `404 NOT_FOUND` si no existe, `400 VALIDATION_ERROR` si el formato es inválido.
- La edición es solo `PATCH /api/products/:id` con `expectedVersion` y actualización atómica: cambio efectivo incrementa `version` una vez y actualiza `updatedAt`; una entrada equivalente al código vigente con versión vigente no modifica ninguno de los dos; error, colisión o conflicto de versión no escriben cambios parciales.
- No se expone `DELETE`: el producto no se elimina físicamente para liberar un código. Cambiar el código no reasigna referencias ni snapshots históricos.
- Consecuencia: un cambio en el algoritmo de normalización exigiría reconstruir el índice; se fija antes de implementar.

## Relaciones con categorías y proveedores (ADR-031)

### Categorías
- `categoryId` es obligatorio y debe referenciar una categoría existente; si no existe, `404 NOT_FOUND` con detalle para `categoryId`.
- Toda asignación nueva, incluso en un producto inactivo, exige categoría activa; de lo contrario `409 CONFLICT`. Mantener la categoría actual en una edición comercial de un producto inactivo no es reasignación y se permite aunque la categoría esté inactiva.
- No se permite activar ni reactivar un producto cuya categoría resultante esté inactiva; `/status` responde `409 CONFLICT` con detalle para `categoryId`.
- ADR-027 permanece: no desactivar categorías con productos activos. ADR-032 define la coordinación transaccional y la conexión del adaptador real.

### Proveedores
- `suppliers` puede estar vacío; en ese caso `primarySupplier` debe ser `null`.
- Si `suppliers` no está vacío, `primarySupplier` debe pertenecer exactamente a la lista, sin duplicados y con identificadores existentes; las infracciones dan `400 VALIDATION_ERROR` o `404 NOT_FOUND` según el campo.
- Toda nueva asociación y toda nueva selección de principal exigen proveedor activo (`409 CONFLICT`). No se valida el estado de referencias preexistentes.
- Las desactivaciones posteriores conservan la referencia y el principal, sin eliminar asociaciones ni reemplazar automáticamente al principal. Se permite reactivar un producto con principal inactivo; la futura advertencia de proveedor no apto en pedidos se delega a 08.

### Edición, estado y atomicidad
- Las modificaciones comerciales, incluidas `categoryId`, `suppliers`, `primarySupplier` y `barcode`, van en `PATCH /api/products/:id`. El estado `isActive` va solo en `PATCH /api/products/:id/status` con cuerpo `{ "isActive": boolean, "expectedVersion": number }`.
- `isActive` en el PATCH comercial se rechaza con `400 VALIDATION_ERROR` y detalle para `isActive`.
- Las relaciones se validan contra el estado final del producto y se persisten en una sola operación atómica. El cambio efectivo incrementa `version` una vez; la operación sin cambios efectivos conserva `version` y `updatedAt`; las rechazadas no escriben parcialmente.
- No hay bajas físicas ni cascadas. Cambiar relaciones no altera snapshots de ventas ni pedidos.

### Concurrencia
- Toda alta, activación o reasignación de categoría, con producto activo o inactivo, se coordina contra la desactivación de la categoría implicada. Si la baja confirma primero, la operación de producto reintenta y responde `409 CONFLICT` por ADR-031. Si la asignación confirma primero con la categoría activa, el reintento de la baja solo puede confirmar cuando el producto resultante es inactivo; para productos activos, solo una de las dos operaciones confirma.
- La estrategia aprobada es la escritura de control transaccional sobre `Category` de ADR-032, detallada en la sección siguiente.

## Coordinación transaccional con categorías (ADR-032)

### Escritura de control y orden
- `Category.guardRevision` es un campo técnico entero, excluido de respuestas JSON y de OpenAPI. La escritura usa `$inc` con `timestamps: false` para no modificar `updatedAt` comercial.
- Escriben control sobre Category, dentro de la misma transacción y **antes** de escribir Product: toda alta, con `isActive: true` o `false`, toda activación o reactivación, y toda reasignación efectiva de `categoryId`, con producto activo o inactivo. Ese conjunto es exactamente toda asignación nueva de ADR-031; mantener el `categoryId` vigente no es asignación nueva y no escribe control.
- NO escriben control: operaciones sin cambios efectivos, ediciones comerciales que mantienen la categoría, desactivación de producto y activación o desactivación de categoría. La baja de categoría ya escribe `Category.isActive`.
- Orden fijo Category → Product. Así la carrera se convierte en conflicto de escritura sobre el mismo documento: la transacción perdedora recibe `TransientTransactionError` y se reintenta completa.
- Invariantes finales: después de cualquier combinación de operaciones concurrentes, no existe producto activo cuya categoría resultante esté inactiva y ninguna asignación nueva —incluso en producto inactivo— se confirmó con la categoría inactiva.

### Adaptador y transacción compartida
- Firma `hasActiveProducts(categoryId, { session })`. El segundo argumento es opcional para conservar los dobles existentes de 03. Nunca se devuelve `false` ante un error: `true`, `unavailable` o excepción producen `409 CONFLICT` con detalle `{ field: 'isActive', message }`, sin escritura.
- La consulta al adaptador y la mutación de `Category.isActive` ocurren en la misma transacción, con `readConcern: snapshot` y `writeConcern: majority` de `withTransaction`.
- `createServices` construye el adaptador real desde `ProductModel` y lo inyecta en `categoryService`; `productService` recibe `CategoryModel` pero nunca `categoryService`. No hay dependencias circulares. Prioridad: adaptador explícito inyectado > adaptador construido con `ProductModel` > `unavailable` de ADR-027.

### Reintentos, versiones y errores
- Cada reintento de `withTransaction` vuelve a leer `isActive` de Category y `version` de Product, y revalida `expectedVersion` antes de escribir. El incremento de `version` solo ocurre en el commit que confirma; rechazos y no-op no escriben ni actualizan `updatedAt`.
- Agotados los reintentos, un WriteConflict identificado con certeza se traduce a `409 CONFLICT` con el sobre de ADR-008. Otros errores transitorios o de infraestructura conservan `500 INTERNAL_ERROR` del manejo global. No se introducen respuestas `422`.
- Validaciones, comprobación de versión y traducción de `11000` de barcode se ejecutan dentro del callback: una excepción de negocio aborta y no se reintenta.

### Dependencias técnicas sobre 03-catalogos
- Cambios mínimos indispensables **cuando se implemente 04**: `src/models/category.model.js` (campo `guardRevision` oculto), `src/services/category.service.js` (inyectar `connection`, envolver `setStatus` en `withTransaction`, propagar `session`), `src/services/activeProductQuery.js` (contexto opcional con `session`), `src/services/index.js` (`ProductModel`, adaptador real y `productService`) y `src/server.js` (pasar `models.ProductModel`). No se modifica código en este turno.
- No se tocan `openspec/specs/**` ni archivos del change archivado de 03; la dependencia solo se documenta aquí.

### Pruebas previstas
- Carreras reales en base Atlas aislada para alta, activación y reasignación, con productos activos e inactivos, frente a baja de categoría; se comprueban los invariantes de ADR-031 y ADR-032 y los dos órdenes de confirmación. Si no hay `MONGODB_URI` transaccional se omiten y se informa.
- Regresión: activación y desactivación de categorías, fail-closed con `unavailable` y con error del adaptador, dobles sin `session`, ausencia de `guardRevision` en JSON, `updatedAt` de Category inalterado, reintento con relectura de versión y estado, y distinción entre WriteConflict agotado y otros transitorios.

## Bloqueo de desactivación por pedidos pendientes (ADR-033)

### Puerto y comportamiento fail-closed
- Firma `hasPendingOrders(productId, { session } = {})`. El identificador es siempre `productId`, nunca barcode ni nombre. El segundo argumento permite reutilizar la sesión de la transacción que desactiva.
- Tri-estado: `true` significa pedido pendiente; `false` significa consulta exitosa sin pedidos; `"unavailable"` significa verificación no disponible.
- Bloquean con `409 CONFLICT` y el sobre de ADR-008: `true`, `"unavailable"`, una excepción del adaptador y cualquier resultado fuera de esos tres valores. Nunca se interpreta una excepción, la ausencia del adaptador ni un fallo de consulta como `false`.
- El adaptador real de 08 (`src/services/pendingOrderAdapter.js`) se construye en `createServices`; se usa el explícito si se inyecta y `"unavailable"` solo si el candidato no es función. Sin él, la desactivación efectiva queda bloqueada preventivamente. No se inventan estados pendientes; los define 08 (`draft`/`pending`/`received`/`cancelled`).

### Transacción de desactivación
- Solo la transición efectiva `isActive: true → false` consulta el puerto. La lectura y validación de Product, la consulta y la actualización de `isActive` ocurren dentro de un mismo `withTransaction`, con la sesión compartida.
- La no-op sobre producto inactivo con `expectedVersion` vigente no consulta el puerto y no modifica `version` ni `updatedAt`. La reactivación tampoco consulta y conserva todas las reglas de ADR-031.
- La desactivación efectiva exige `expectedVersion`, incrementa `version` una sola vez y actualiza `updatedAt`. Todo rechazo aborta sin escrituras parciales.

### Campo técnico y separación de módulos
- `Product.pendingOrderGuardRevision` es un campo técnico entero, oculto en JSON y en OpenAPI, y no modificable desde ningún endpoint. No afecta a `version`, `updatedAt`, stock, precio ni datos comerciales.
- Las operaciones de 08 que creen o incorporen productos a pedidos pendientes validan primero que el producto esté activo y escriben sobre ese campo dentro de su propia transacción, antes de persistir el pedido. Pedidos con múltiples productos se coordinan transaccionalmente, sin escrituras parciales y con identificadores únicos en orden determinista. Contrato verificado en la reconciliación A1 (2026-11-24) con la implementación de `purchaseOrderService.js` y las pruebas P4 de 08; la precisión de `updatedAt` y snapshots quedó verificada en A2 (2026-11-24) con `purchaseOrderDeactivationSnapshots.test.js::S-01/S-02/S-06/S-07`, cerrando T115/T116.
- La desactivación efectiva no incrementa adicionalmente el contador técnico: ya modifica el documento Product.
- Prioridad de resolución: adaptador explícito inyectado > adaptador real de 08 cuando exista > `"unavailable"`. `productService` no importa `orderService`; `createServices` construye e inyecta las dependencias, sin ciclos.
- Cada reintento vuelve a leer Product, su estado y su `expectedVersion` cuando corresponda, y vuelve a consultar el puerto. Agotados, solo un WriteConflict identificado con certeza se traduce a `409`; otros errores conservan el `500` del middleware global.

### Verificación prevista
- Unitarias ya ejecutables con dobles: tri-estado, fail-closed, no-op, reactivación, versión, identificación por `productId`, sesión compartida, campo oculto, rechazo de modificación directa, prioridad del adaptador y reintentos.
- Ejecutadas en 08 y usadas como evidencia en la reconciliación A1 (2026-11-24): escritura técnica de la guarda, carreras desactivación ↔ creación/incorporación de pedido y pedidos multiproducto sin escrituras parciales. Ejecutadas en A2 (2026-11-24) con `PURCHASE_ORDER_SNAPSHOT_TESTS=1` sobre base derivada con replica set: aserción explícita de `updatedAt` y campos comerciales intactos (T115, S-01/S-02/S-03/S-04) y comparación de snapshots históricos de ventas y pedidos dentro de las carreras A y B (T116, S-06/S-07/S-08/S-09). Sin `MONGODB_URI` transaccional o sin replica set la suite se omite y se informa la limitación.

## Índices y consultas
- Índice único global sobre `barcodeNormalized` (ADR-030) e índices de apoyo para `categoryId`, `suppliers` y `isActive` + nombre para búsqueda parcial (ADR-034).
- `GET /api/products/barcode/:code` usa el índice único y conserva la coincidencia exacta; `GET /api/products/search?q` resuelve la búsqueda parcial por nombre con el envelope de ADR-034.

## Listados, búsquedas y paginación (ADR-034)

### Separación de endpoints y enrutamiento
- `GET /api/products`: listado general con filtros opcionales y paginación; no admite `q`.
- `GET /api/products/search`: búsqueda parcial por nombre; exige `q` válido y acepta los mismos filtros y parámetros de paginación.
- `GET /api/products/barcode/:code`: solo búsqueda exacta de ADR-030. `GET /api/products/:id`: consulta individual existente.
- En Express se registran primero las rutas estáticas `search` y `barcode/:code` y después `/:id`, para que esos segmentos no se interpreten como identificadores.

### Parámetros y filtros
- `page`: opcional, entero positivo, default `1`. `limit`: opcional, entero `1..100`, default `20`.
- `categoryId` y `supplierId`: opcionales, ObjectId válidos y coincidencia exacta. `supplierId` busca pertenencia en `Product.suppliers`, no solo en `primarySupplier`, e incluye las relaciones conservadas con proveedores inactivos.
- `isActive`: opcional y exclusivamente `"true"` o `"false"`; omitido incluye ambos estados.
- `q`: obligatorio solo en `/search`, prohibido en el listado. Se aplica `trim()`, se exigen `1..100` caracteres y se busca de forma parcial e insensible a mayúsculas solo sobre `Product.name`. Los metacaracteres de expresión regular se escapan y se tratan como texto literal; no se busca en barcode, descripción, categoría ni proveedores.
- Los filtros se combinan con AND. No hay filtros por rango de precios, stock ni parámetros de ordenamiento arbitrarios.

### Validación estricta y seguridad de la búsqueda
- `400 VALIDATION_ERROR` con detalle por campo ante `page` cero, negativo, decimal o no numérico; `limit` cero, mayor que `100`, decimal o no numérico; notación exponencial y valores numéricos no seguros; ObjectId mal formado; `isActive` distinto de las cadenas admitidas; `q` ausente, vacío tras `trim()` o mayor que `100`; `q` en el listado; parámetros desconocidos o repetidos.
- Sin conversión silenciosa de valores inválidos a defaults y sin `422`. Un ObjectId válido inexistente no da `404`: responde `200` con resultados vacíos.
- Se reutilizan autenticación y roles de productos; `GET` queda exento de CSRF. Las respuestas no incluyen `barcodeNormalized`, `pendingOrderGuardRevision` ni otros campos técnicos.

### Respuesta, orden y efectos colaterales
- Ambos endpoints devuelven `{ items, page, limit, total, totalPages }`; `total` usa el mismo filtro que `items`, `totalPages = ceil(total / limit)` y es `0` sin coincidencias.
- Orden obligatorio `createdAt DESC, _id DESC`: el desempate evita la ambigüedad ante timestamps iguales. No se promete una paginación congelada frente a inserciones concurrentes.
- Consultas válidas sin coincidencias y páginas posteriores a la última responden `200` con `items: []`.
- Las consultas no escriben `version`, `updatedAt`, `Category.guardRevision`, `Product.pendingOrderGuardRevision` ni campo comercial alguno.
- Pruebas previstas: unitarias de validación y escape de regex, integración de filtros y orden con datos sembrados, y contrato de envelope, códigos y esquemas OpenAPI. No se declaran aprobadas hasta ejecutarlas.

## Compatibilidad del versionado ADR-004 y decisiones pendientes
- **Compatible:** `expectedVersion` con actualización condicional e incremento atómico encaja con `reference/02-arquitectura.md:17` (escritura condicional/versión) y con el reintento de transacciones de ADR-017. Ahora cubre también `/status`, las relaciones de ADR-031 y la revalidación de ADR-032 en cada reintento. Los códigos `400`/`404`/`409` y el sobre son los de ADR-008/ADR-021/ADR-029, sin `422`.
- **Pendiente (ADR-002):** usar este único `version` como revisión de preview en 06 contradice `reference/04-datos-y-reglas.md:20`, porque una edición efectiva cualquiera (nombre, categoría, barcode, proveedores, estado) invalidaría un preview aunque precio y stock no cambiaran; el delta de 06 habla además de "versiones de precio/stock" en plural. Tampoco está definido quién incrementa `version` cuando 05/06 modifican stock mediante movimientos. El contrato aprobado NO se cambia: `version` es control de PATCH en 04 y no se declara revisión de preview. Queda pendiente definir revisiones separadas de precio y stock (o hash de campos relevantes) y su responsabilidad.
- **Resuelto por ADR-033:** responsabilidad y mecanismo del bloqueo por pedido pendiente (`reference/06-plan.md:14` frente a `reference/01`, `04`, `05`): corresponde a 04 mediante el puerto inyectable y la escritura técnica en Product; los estados los define 08. Su garantía extremo a extremo quedó integrada y verificada en A1/A2 con el adaptador real de 08 sobre Atlas aislado, dentro de las limitaciones registradas en D12.
- **Resuelto por ADR-034:** contrato de `/products/search`, filtros, paginación y orden de los listados de productos. El desempate `_id DESC` y el rechazo de parámetros desconocidos, repetidos y en notación exponencial son reglas específicas de 04; no modifican ADR-028 ni el código ya archivado de 03.
- **Resuelto por ADR-035:** tipo JSON y precisión de `profitPercentage`. La representación numérica, el máximo de dos decimales, la conversión exacta desde la representación decimal canónica y el entero escalado oculto son reglas de 04 que no cambian la fórmula, el rango, las transiciones ni el versionado de ADR-004.
- **Pendiente:** contradicción `422` de `reference/02-arquitectura.md:20`. La serialización producto-categoría y la integración de `hasActiveProducts` ya están decididas en ADR-032: son trabajo de implementación, no una decisión pendiente. La advertencia futura sobre proveedor principal inactivo se delega a 08.

## Cobertura documental adicional de A2 y M6

Esta sección solo amplía escenarios verificables sobre reglas ya aprobadas; no crea ADR, endpoints, campos ni códigos nuevos.

- **A2:** el alta expone explícitamente `pricingMode`, `version: 1`, `createdAt` y `updatedAt`; la transición `MANUAL → CALCULATED` sin costo o porcentaje se rechaza con `400 VALIDATION_ERROR` y sin escrituras parciales; los snapshots conservan nombre, barcode, importes y no incorporan costo, porcentaje ni modalidad; activación y reactivación con categoría inactiva devuelven `409 CONFLICT` con detalle `categoryId`; las mutaciones de barcode con rol fuera de `admin`/`seller` devuelven `403` con el sobre de ADR-008.
- **A2:** `/status` con `isActive: true` sobre producto activo es no-op con `version` y `updatedAt` intactos; `expectedVersion` ausente, de tipo incorrecto, no entero, no seguro o inválido da `400` con detalle; una versión obsoleta da `409` aunque el valor solicitado sea equivalente al persistido; el puerto de pedidos no se consulta en no-op.
- **M6:** `q` admite 1 y 100 caracteres tras `trim()` y rechaza 101 con `400`; `limit` negativo y `page`/`limit` fuera del rango de enteros seguros se rechazan con detalle por campo; ObjectId mal formado en `categoryId`, `suppliers` o `primarySupplier` se rechaza en `POST` y en `PATCH`, además de en listados.
- **M6:** al agotar reintentos, un `WriteConflict` identificado con certeza se traduce a `409 CONFLICT`; cualquier error de infraestructura no clasificable conserva `500 INTERNAL_ERROR` con el sobre de ADR-008, sin detalles internos ni `422`.
- Compatibilidad: `400`/`403`/`404`/`409`/`500` y el sobre de ADR-008 se reutilizan sin cambiar ADR-004, ADR-008, ADR-017, ADR-030 a ADR-036. Los 55 escenarios de ADR-036 permanecen intactos.

## Dependencias y limitaciones
- Si falta soporte MongoDB transaccional no declarar pruebas de atomicidad aprobadas; ejecutar las suites contra una base aislada y omitirlas informando la limitación. Las pruebas de ADR-032 y las carreras de ADR-033 requieren replica set (Atlas).
- Las pruebas de ADR-033 dependientes del adaptador real de 08 quedaron integradas y ejecutadas en A1/A2 (P4–P7) sobre Atlas aislado; los dobles y el adaptador `"unavailable"` permanecen como cobertura fail-closed complementaria, no como única evidencia, conforme a las limitaciones registradas en D12.
- Para la venta, el snapshot del comercio debe quedar guardado al confirmar: crear la mínima dependencia sobre BusinessSettings o adelantar ese subcomponente sin extender tickets completos.
- Dependencia previa: `03-catalogos` aplicado, probado y archivado. Este cambio está implementado y verificado localmente; T138 y T140 se cierran en D13 y el archivado queda pendiente de autorización separada.
