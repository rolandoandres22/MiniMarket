# Mapa de funciones del backend

Guía para estudiar y explicar **MiniMarket API** durante la defensa del proyecto.
Muestra cómo se organizan las capas, qué hace cada función con nombre y cómo se
encadenan los flujos principales. Está escrita en español y surge de leer el
código real, los contratos de `reference/` y los documentos de entrega.

**Alcance:** 111 archivos JavaScript de `src/` y `api/index.js`, con 698
funciones con nombre, todas documentadas con JSDoc inmediato. Los callbacks
anónimos no figuran en el índice porque no tienen nombre que pueda citarse.
Este archivo es documentación pura: no cambia comportamiento ni contratos.

## Cómo leer el código: flujo de capas

| Capa | Ubicación | Responsabilidad |
| --- | --- | --- |
| Configuración y utilidades | `src/config/`, `src/utils/` | Validar el entorno y ofrecer helpers de dinero, huellas, transacciones y apagado. |
| Modelos y validadores | `src/models/`, `src/validators/` | Definir esquemas/índices y rechazar datos inválidos antes de la lógica comercial. |
| Middlewares | `src/middlewares/` | Autenticar, autorizar, defender CSRF, limitar intentos y uniformar errores. |
| Servicios | `src/services/` | Contener las reglas de negocio y las transacciones de MongoDB. |
| Controladores | `src/controllers/` | Traducir la petición HTTP y devolver la respuesta; no deciden la regla. |
| Rutas | `src/routes/` | Publicar endpoints y aplicar los middlewares en orden. |
| Arranque y adaptadores | `src/app.js`, `src/server.js`, `src/vercelHandler.js`, `api/index.js` | Armar la app, abrir/cerrar el proceso y servirla también como función serverless. |

El recorrido habitual de una petición es:

`ruta → middlewares → controlador → validador → servicio → modelo`

Si un middleware falla, la cadena se corta antes del controlador. La regla de
negocio vive en el servicio; la persistencia, en los modelos. Las lecturas no
necesitan CSRF; las mutaciones sí, porque la autenticación viaja en una cookie.

## Índice rápido por capa

| Sección | Archivos | Funciones documentadas |
| --- | ---: | ---: |
| Aplicación y arranque (`src/`) | 3 | 17 |
| Configuración (`src/config/`) | 3 | 12 |
| Utilidades (`src/utils/`) | 20 | 130 |
| Validadores (`src/validators/`) | 13 | 132 |
| Modelos (`src/models/`) | 12 | 34 |
| Middlewares (`src/middlewares/`) | 8 | 16 |
| Servicios (`src/services/`) | 26 | 264 |
| Documentación OpenAPI (`src/docs/`) | 2 | 9 |
| Controladores (`src/controllers/`) | 12 | 73 |
| Rutas (`src/routes/`) | 11 | 10 |
| Arranque y adaptadores (`api/`) | 1 | 1 |
| **Total** | **111** | **698** |

## Flujos principales paso a paso

Los flujos siguen siempre la misma forma: **ruta → middleware → controlador → validador → servicio → modelo**. El controlador solo traduce HTTP; la regla de negocio vive en el servicio; la persistencia, en los modelos. Los middlewares se ejecutan antes del controlador y pueden cortar la cadena con un error.

### 1. Autenticación y defensa de las rutas

1. `POST /api/auth/login` entra por `src/routes/auth.routes.js`, donde `loginLimiter` limita los intentos antes de llegar al controlador.
2. `auth.controller.js` valida el cuerpo con `validateLogin` y llama a `authService.login`.
3. `auth.service.js` busca el usuario con `passwordHash`, compara la contraseña con `passwordService.comparePassword` (siempre se ejecuta una comparación) y rechaza usuarios inexistentes, inactivos o con contraseña incorrecta.
4. Si pasa, `tokenService.issueToken` arma el JWT con `jti` y vencimiento de 8 horas; `sessionService.create` persiste esa sesión; `csrfService.issue` genera el token CSRF ligado al `jti`.
5. El controlador devuelve el usuario público y escribe dos cookies: `minimarket_session` (HTTPOnly) y `XSRF-TOKEN` (legible por el frontend).
6. En cada request posterior, `createAuthenticate` verifica el token, que la sesión exista y no esté revocada, y coloca `req.user`/`req.auth`. `authorize` comprueba el rol. En mutaciones, `createCsrfMiddleware` exige que la cookie `XSRF-TOKEN` coincida con la cabecera `X-CSRF-Token` y con el `jti` de la sesión.
7. `logout` revoca el `jti` en `Session` y limpia ambas cookies. El cambio de contraseña propio y las acciones de administrador sobre usuarios (rol, estado, reseteo) revocan todas las sesiones del usuario.

### 2. Creación de un producto

1. `POST /api/products` pasa por `authenticate`, `authorize('admin', 'seller')` y `csrf`.
2. `product.controller.js` valida el cuerpo con `validateCreateProduct` y llama a `productService.create`.
3. `productService.create` abre una transacción con `withTransaction` y verifica que la categoría y los proveedores estén activos.
4. Escribe primero la guarda de categoría (`writeCategoryGuard`, orden fijo ADR-032) y después guarda el `Product` en la misma sesión.
5. Si el código de barras ya existe, `translateBarcodeDuplicate` convierte el error de índice único en un error de validación; si no hay código, se persiste `null` y el índice parcial permite varios productos sin código (ADR-037).
6. La respuesta devuelve el producto público, sin `passwordHash` ni campos internos. El precio calculado por porcentaje sobre el costo ya viene resuelto por el validador (ADR-004/ADR-035).

### 3. Movimientos de stock (entradas y ajustes)

1. `POST /api/inventory/entries` o `/adjustments` exigen autenticación, rol y CSRF. El controlador lee `Idempotency-Key` y valida cuerpo y clave.
2. `inventoryService.registerEntry` o `registerAdjustment` construye el fingerprint de la operación con `buildInventoryFingerprint` y delega en `executeMutation`.
3. `executeMutation` ejecuta en transacción: verifica o crea el `IdempotencyRecord`, actualiza el stock del producto y agrega un `StockMovement` con `previousStock`, `newStock`, `quantityChange`, `userId`, `reason` y `originRef`.
4. Los movimientos son append-only: un error se corrige con otro movimiento compensatorio, nunca borrando el anterior. El stock es entero y puede quedar negativo.
5. El ajuste exige motivo; la entrada no. Reintentar con la misma clave y la misma carga devuelve el resultado original; con la misma clave pero otra carga, responde 409.
6. `GET /api/inventory/stock` y `/movements` solo consultan: no modifican registros.

### 4. Confirmación de una venta

1. `POST /api/sales/preview` valida los ítems y llama a `salePreviewService.preview`: busca los productos, verifica que existan y estén activos, calcula totales con `calculateSaleTotalsOrThrow`, arma los snapshots de nombre/precio/barcode y devuelve un `revisionToken` con las revisiones de stock y precio. El preview **no persiste nada**.
2. `POST /api/sales` exige `Idempotency-Key` y `revisionToken`. `saleConfirmationService.confirm` valida el fingerprint, relee los productos en una transacción y compara revisiones y valores.
3. Si cambió el stock o el precio entre preview y confirmación, responde 409 y pide un nuevo preview. Si ya existía faltante y el cliente lo aceptó explícitamente, se permite vender a negativo.
4. Dentro de la misma transacción se obtiene el número de venta con el contador atómico (`ensureCounter`), se guarda la `Sale` con sus snapshots y se descuenta el stock mediante `inventoryService.applyStockVariations`, que registra los `StockMovement`.
5. La confirmación se considera una sola operación: si algo falla, se aborta todo junto para no dejar venta sin stock descontado ni stock descontado sin venta. La misma clave con la misma carga devuelve la venta ya creada; la misma clave con otra carga es un conflicto.
6. `GET /api/sales` lista ventas con paginación; para `seller` se acota a las propias (ADR-038). `GET /api/sales/:id` aplica la misma proyección de propiedad.

### 5. Cancelación de una venta

1. `PATCH /api/sales/:id/cancel` valida el motivo y llama a `saleCancellationService.cancel`.
2. El servicio relee la venta dentro de la transacción, verifica permisos (admin puede cancelar cualquiera; seller solo las propias) y que el estado sea `confirmed`.
3. Toma las cantidades de `Sale.items` (snapshots históricos), nunca el catálogo vigente ni `previousStock`, y cambia el estado a `cancelled` con `findOneAndUpdate` condicional: si otro request canceló primero, la condición no coincide y se devuelve 409.
4. Repone exactamente esas cantidades con `inventoryService.applyStockVariations` en la misma transacción y deja auditoría del motivo, usuario, fecha y deltas en `Sale.cancellation`.
5. No se reejecuta la cancelación ante un commit ambiguo: el resultado puede estar confirmado aunque no sea observable, y la reconciliación se hace con `GET`, nunca repitiendo la mutación.

### 6. Pedidos de reposición

1. `GET /api/purchase-orders/suggestions` (solo admin) toma productos, proveedores y pedidos pendientes; `prepareSuggestionData` calcula el faltante con `max(0, minStock - stock)`, incluyendo stock negativo, y agrupa por proveedor principal. Los pendientes de recibir se muestran aparte, nunca como stock disponible.
2. `POST /api/purchase-orders` crea un borrador. `PATCH /:id` lo edita; el borrador es libre y `pending` solo se edita antes de cualquier recepción.
3. `PATCH /:id/confirm` pasa a `pending` y aplica la guarda ADR-033: un producto con pedido pendiente no puede desactivarse.
4. `POST /:id/receipts` registra recepciones parciales, sucesivas o con excedentes. Es idempotente por clave y transaccional: actualiza `received`/`pending` del pedido y aumenta el stock con su movimiento.
5. `PATCH /:id/close` cierra manualmente con motivo obligatorio; `closureOutcome` distingue `none`, `short` y `complete`. El estado `received` es administrativo terminal: la autoridad es `closureOutcome` y las cantidades, no el nombre del estado.
6. `PATCH /:id/cancel` solo se permite si no hubo recepciones.

### 7. Reportes

1. `GET /api/reports/sales`, `/top-products` y `/low-stock` pasan por `authenticate` y `authorize('admin')`; un `seller` no puede consultarlos.
2. El controlador valida los filtros de fecha y paginación con los validadores de reportes y llama al servicio correspondiente.
3. `reportSalesService`, `reportTopProductsService` y `reportLowStockService` hacen agregaciones y consultas de solo lectura: no escriben en las colecciones.
4. El reporte de stock bajo suma los pendientes de recibir como información separada y calcula el faltante con stock negativo; por eso un producto con stock -5 y mínimo 10 muestra 15 faltantes.
5. `sellerDashboardService.mine` es un flujo distinto: alimenta `GET /api/sales/mine` con las ventas propias del vendedor, sin exponer los reportes de administrador.

## Índice de módulos y funciones

Cada archivo enlaza con su fuente y debajo se listan sus funciones con una
descripción breve tomada del JSDoc.

### Aplicación y arranque (`src/`)

#### [`src/app.js`](../src/app.js)

- `resolveTrustedProxies` — Normaliza la configuración de proxy antes de entregársela a Express.
- `createApp` — Fábrica pura de la aplicación: no escucha puertos ni conecta a MongoDB.
- `origin` — Decide si el origen de la solicitud tiene permiso CORS.
- `skip` — Exime al preflight CORS del conteo para que no agote el cupo del cliente.
- `handler` — Devuelve el error 429 usando el formato de respuesta del proyecto.

#### [`src/server.js`](../src/server.js)

- `start` — Pone en marcha el proceso HTTP: valida el entorno, conecta a MongoDB, crea la app, abre el puerto registrado y prepara el apagado ordenado ante SIGINT y SIGTERM.

#### [`src/vercelHandler.js`](../src/vercelHandler.js)

- `safeLog` — Escribe en stderr solo el nombre del evento, sin valores de configuración.
- `redactSecrets` — Sustituye en un texto todas las apariciones de los secretos indicados.
- `buildRuntime` — Construye la app una sola vez por instancia de función.
- `getVercelApp` — Devuelve la app cacheada y la construye solo en la primera invocación.
- `resetVercelAppCache` — Descarta la app cacheada sin desconectar Mongoose; se usa solo en pruebas.
- `toNodeHeaders` — Convierte las cabeceras Web en un objeto plano apto para `IncomingMessage`.
- `createFakeSocket` — Crea un socket simulado para que Express escriba su respuesta en memoria.
- `decodeChunked` — Decodifica chunked por si alguna respuesta Express no fija Content-Length.
- `toWebResponse` — `ServerResponse` escribe la respuesta HTTP completa en el socket simulado: línea de estado, cabeceras y cuerpo. Se reconstruye una Web Response desde esos bytes para conservar el status real y las Set-Cookie múltiples.
- `handleWebRequest` — Ejecuta una app Express con una Web Request de Vercel.
- `sendBody` — Empuja el cuerpo de la Web Request al stream de Express, si el método lo admite.

### Configuración (`src/config/`)

#### [`src/config/database.js`](../src/config/database.js)

- `getDatabaseState` — Traduce el estado numérico de la conexión de Mongoose a un nombre legible.
- `connectDatabase` — Abre la conexión a MongoDB con un plazo máximo de selección de servidor y, si se entregó un logger, registra el evento con el estado ya resuelto.
- `disconnectDatabase` — Cierra la conexión a MongoDB solo cuando todavía existe una conexión activa.

#### [`src/config/env.js`](../src/config/env.js)

- `constructor` — Guarda la lista de mensajes de validación y fija un nombre estable para el error. Llama a `Error` con un texto genérico para no exponer valores.
- `parsePort` — Convierte el puerto recibido a entero y valida que esté entre 1 y 65535.
- `parsePositiveInteger` — Interpreta un entero positivo y recurre al valor por defecto cuando falta o no es válido. El nombre se usa para construir el mensaje de error.
- `parseTrustProxy` — Acepta solo `false` o una lista explícita de IP/CIDR del proxy inverso.
- `parseOptionalText` — Recorta y valida un texto opcional aplicando el límite de longitud y el patrón recibidos. Los valores ausentes o vacíos se normalizan a `''`.
- `parseSeedPassword` — Valida la contraseña del administrador inicial midiendo su tamaño en bytes UTF-8, porque bcryptjs admite entre 8 y 72 bytes y no entre 8 y 72 caracteres.
- `parseCorsOrigins` — Convierte la lista separada por comas en orígenes absolutos http(s), sin comodines ni barras finales, y elimina repetidos. Cada problema se acumula en `errors` sin descartar los orígenes válidos restantes.
- `loadEnv` — Valida y normaliza la configuración a partir de un objeto de entorno.

#### [`src/config/logger.js`](../src/config/logger.js)

- `createLogger` — Crea el logger estructurado en JSON.

### Utilidades (`src/utils/`)

#### [`src/utils/httpError.js`](../src/utils/httpError.js)

- `constructor` — Guarda el estado HTTP, el código del contrato, el mensaje y los detalles de campo que luego serializa el middleware global de errores.
- `validationError` — Crea un error 400 que transporta todos los problemas de validación juntos.
- `unauthorized` — Crea un error 401 para credenciales rechazadas o ausentes.
- `forbidden` — Crea un error 403 cuando el usuario está autenticado pero no tiene permiso.
- `notFound` — Crea un error 404 cuando el recurso solicitado no existe.
- `conflict` — Crea un error 409 para conflictos de estado o de concurrencia.
- `fieldError` — Arma un detalle de validación asociado a un campo concreto.

#### [`src/utils/inventoryIdempotency.js`](../src/utils/inventoryIdempotency.js)

- `entry` — Compone el ámbito de idempotencia de una entrada de stock por operador.
- `adjustment` — Compone el ámbito de idempotencia de un ajuste de stock por operador.
- `canonicalizeJsonValue` — Canonicaliza un valor JSON-compatible con orden estable de propiedades.
- `sha256Hex` — Calcula el resumen SHA-256 de un texto y lo devuelve en hexadecimal.
- `buildInventoryFingerprint` — Construye el payload canónico y la huella para una operación de inventario.
- `buildEntryFingerprintPayload` — Campos que forman la huella de POST /api/inventory/entries: - fingerprintVersion - operation: "inventory.entry"
- `buildAdjustmentFingerprintPayload` — Campos que forman la huella de POST /api/inventory/adjustments: - fingerprintVersion - operation: "inventory.adjustment"

#### [`src/utils/normalize.js`](../src/utils/normalize.js)

- `normalizeCategoryName` — Recorta bordes, normaliza a NFKC, pasa a minúsculas y unifica espacios.
- `normalizeCuit` — CUIT ausente (no enviado, null o cadena vacía) se representa siempre como `undefined`, de modo que no compita en el índice parcial (ADR-025).
- `isValidCuit` — Valida los dos dígitos verificadores del CUIT con la ponderación 5..2.
- `escapeRegex` — Escapa los metacaracteres de una cadena para buscarla literalmente en RegExp.

#### [`src/utils/productNormalize.js`](../src/utils/productNormalize.js)

- `countCodePoints` — Cuenta puntos de código Unicode, no unidades UTF-16 (ADR-036).
- `normalizeProductText` — Recorta espacios extremos sin alterar acentos ni caracteres internos.
- `normalizeBarcode` — Orden exacto de ADR-030: trim → NFKC → mayúsculas.
- `isValidBarcode` — Comprueba que el código tenga entre 1 y 64 caracteres permitidos.

#### [`src/utils/productPercentage.js`](../src/utils/productPercentage.js)

- `expandDecimalExponential` — Expande `1e1` → `10` y `1e-3` → `0.001` sin alterar otros literales.
- `parseProfitPercentage` — Devuelve `P` como entero o `undefined` y agrega un detalle por campo.
- `profitPercentageToCentiseconds` — Igual que `parseProfitPercentage`, pero lanza el sobre de ADR-008.
- `isValidProfitPercentage` — Indica si un porcentaje puede convertirse a centésimas sin generar errores.

#### [`src/utils/productPricing.js`](../src/utils/productPricing.js)

- `isMoneyCents` — Comprueba que un importe sea un entero seguro dentro del rango monetario.
- `calculateSalePriceCents` — Calcula `floor((cost * (10000 + P) + 5000) / 10000)` con `P` entero.
- `calculatePriceFromPercentage` — Convierte el porcentaje y calcula el precio, acumulando detalles por campo.
- `calculateSalePriceOrThrow` — Variante lanzadora, útil para pruebas directas del motor.

#### [`src/utils/purchaseOrderNumber.js`](../src/utils/purchaseOrderNumber.js)

- `ensurePurchaseOrderNumberCounter` — Equivalente a `ensureCounter(CounterModel)` pero con la clave de pedidos.
- `buildPurchaseOrderNumberIncrement` — Proyección pura del número asignado por un `$inc` atómico.
- `readPurchaseOrderNumber` — El número expuesto es el valor incremental, no el `_id` ni un hash.

#### [`src/utils/purchaseOrderSuggestions.js`](../src/utils/purchaseOrderSuggestions.js)

- `constructor` — Crea el error con el mensaje recibido y un código estable para la capa HTTP.
- `invalid` — Interrumpe el cálculo con un error de datos internos y el mensaje indicado.
- `safeInteger` — Comprueba que un valor sea un entero seguro dentro de los límites dados.
- `addSafe` — Suma dos cantidades y verifica que el resultado siga siendo seguro y no negativo.
- `calculateShortage` — Faltante canónico: `max(0, minStock - stock)`, sin acotar `stock` a cero.
- `idOf` — Normaliza un identificador interno a cadena y descarta los que están vacíos.
- `keyOf` — Convierte un identificador a minúsculas para usarlo como clave de agrupación.
- `listOf` — Verifica que el valor sea un arreglo y devuelve una copia superficial.
- `pendingMap` — Reúne las unidades ya pedidas por producto en un Map de claves normalizadas.
- `add` — Acumula una cantidad pendiente bajo la clave en minúsculas del producto.
- `supplierIndex` — Indexa los proveedores recibidos por identificador en minúsculas.
- `associatedIds` — Lista sin repetir las claves de los proveedores asociados a un producto.
- `resolvePrimary` — Determina el proveedor principal a partir de la declaración del producto.
- `warningFor` — Elige el aviso a mostrar cuando la asignación principal no es usable.
- `compareById` — Compara dos filas por identificador para ordenarlas de forma determinista.
- `buildReplenishmentSuggestions` — Construye grupos por proveedor principal.

#### [`src/utils/revisionToken.js`](../src/utils/revisionToken.js)

- `requireSecret` — Exige que JWT_SECRET esté configurado antes de derivar claves de firma.
- `derivePreviewKey` — Misma disciplina derivada de ADR-001: rotar JWT_SECRET invalida los previews.
- `sign` — Firma un texto con HMAC-SHA256 y entrega el resumen en hexadecimal.
- `isSafeInteger` — Indica si un valor es un entero representable sin pérdida de precisión.
- `normalizeItem` — Valida un renglón del payload y devuelve únicamente sus campos canónicos.
- `buildPayload` — Valida los datos del preview y arma las claims canónicas que se firmarán.
- `issueRevisionToken` — Emite el token de preview firmando el payload canónico y su expiración.
- `verifyRevisionToken` — Verifica forma, canonicidad, firma en tiempo constante, expiración, versión, operación y usuario. Devuelve el payload firmado o `null` si algo falla; nunca lanza detalles que puedan filtrar el token o la clave.
- `tokenRevisionsMatch` — Comparación pura de revisiones: detecta A→B→A aunque el precio actual vuelva a su valor original. La monotonía de `priceRevision` no se redefine aquí.

#### [`src/utils/salesFingerprint.js`](../src/utils/salesFingerprint.js)

- `sortSaleItems` — Orden canónico por productId; no depende del orden recibido en el payload.
- `canonicalItems` — Reduce cada renglón a productId y quantity y los deja en orden canónico.
- `buildSalesFingerprint` — Canonicalización reutilizable con envelope explícito. No incluye secretos, cookies, cabeceras ni Idempotency-Key; el token de confirmación entra como valor opaco para detectar cualquier alteración del mismo.
- `buildSalesRequestFingerprint` — Huella de la confirmación, con `items` en orden canónico (diseño §5).
- `buildSalesPreviewFingerprint` — Huella del DTO de preview validado; se firma como `previewFingerprint`.

#### [`src/utils/salesMoney.js`](../src/utils/salesMoney.js)

- `isSafeBetween` — Comprueba que un valor sea un entero seguro dentro de un rango cerrado.
- `parseSalesDiscountPercentage` — Convierte un porcentaje de descuento 0..100 con hasta dos decimales a centésimas de punto porcentual (`P = value × 100`) sin punto flotante.
- `calculateSaleTotals` — Calcula subtotales, descuento y total. Valida cada importe intermedio antes de convertirlo a Number: un descuento grande no puede ocultar un subtotal fuera de rango (R06-S03).
- `calculateSaleTotalsOrThrow` — Variante lanzadora, con el sobre uniforme de ADR-008.

#### [`src/utils/salesStock.js`](../src/utils/salesStock.js)

- `toBigInt` — Convierte un valor a BigInt después de verificar que es un entero seguro.
- `toSafeNumber` — Convierte un BigInt a Number verificando rango y exactitud de la conversión.
- `calculateStockDeficit` — Calcula las cinco magnitudes aprobadas para un renglón.

#### [`src/utils/shutdown.js`](../src/utils/shutdown.js)

- `createShutdownHandler` — Construye un manejador de cierre idempotente con dependencias inyectables para poder probarlo sin abrir puertos ni conectar a MongoDB.
- `shutdown` — Cierra el servidor y la base una sola vez para la señal recibida.

#### [`src/utils/ticketContent.js`](../src/utils/ticketContent.js)

- `requireObject` — Comprueba que el valor sea un objeto y registra un error cuando no lo es.
- `requireText` — Reutiliza el validador de texto del ticket con las opciones recibidas.
- `requireFiniteNumber` — Acepta solo números finitos y anota el error correspondiente si no lo son.
- `requireDate` — Interpreta una fecha persistida mediante el parser común del ticket.
- `line` — Arma una línea declarativa del ticket con tipo, texto y datos adicionales.
- `readDiscount` — Lee el descuento persistido y conserva solo tipo, valor y monto en centavos.
- `describeDiscount` — Prepara la etiqueta legible del descuento según sea fijo o porcentual.
- `buildTicketContent` — Convierte la proyección pública de una venta en contenido determinista del ticket.

#### [`src/utils/ticketGeometry.js`](../src/utils/ticketGeometry.js)

- `mmToPt` — Convierte milímetros a puntos y rechaza medidas no finitas o negativas.
- `createTicketGeometry` — Construye y valida una geometría; los overrides permiten ajustes futuros.

#### [`src/utils/ticketIntegrity.js`](../src/utils/ticketIntegrity.js)

- `constructor` — Configura un error 500 con código propio y los detalles de integridad hallados.
- `isMoney` — Indica si un importe es un entero seguro dentro del rango monetario permitido.
- `isQuantity` — Indica si una cantidad es un entero seguro dentro del rango de venta permitido.
- `checkTicketMoneyIntegrity` — Verifica la coherencia de los importes ya persistidos en una venta.
- `add` — Agrega un problema de integridad al listado de detalles.

#### [`src/utils/ticketLayout.js`](../src/utils/ticketLayout.js)

- `constructor` — Crea un fallo interno de maquetación con su mensaje y detalles opcionales.
- `internalFail` — Lanza un fallo interno de maquetación, opcionalmente asociado a un campo.
- `graphemes` — Divide un texto en grafemos para no partir combinaciones de caracteres.
- `fontFor` — Selecciona la fuente base correspondiente al peso solicitado.
- `textWidth` — Mide el ancho de un texto con la fuente y el tamaño indicados.
- `assertEncodable` — Rechaza explícitamente cualquier glifo no cubierto por WinAnsi.
- `wrapTextByWidth` — Envuelve por ancho real de fuente, primero por palabras y, si una palabra excede el área útil, por grafemas. Conserva los caracteres: al unir las líneas se obtiene el texto original.
- `fits` — Indica si un fragmento cabe en el ancho útil con una tolerancia mínima.
- `flush` — Cierra la línea acumulada y la agrega al resultado si tiene contenido.
- `baseLine` — Crea una línea base con valores por defecto y aplica encima los cambios recibidos.
- `textLines` — Parte un texto en líneas maquetadas al ancho útil de la geometría.
- `splitLines` — Línea con descripción a la izquierda e importe a la derecha. Si la descripción se envuelve, el importe queda en la última línea.
- `ruleLine` — Convierte un separador del contenido en una línea de regla con grosor configurado.
- `labelAndAmount` — Separa una línea con forma "Etiqueta: importe" en texto izquierdo y derecho.
- `buildBodyLines` — Convierte las líneas del cuerpo en líneas maquetadas según su `kind`.
- `buildFooterLines` — Maqueta el pie del ticket con fuente menor y texto centrado.
- `buildContinuationLines` — Arma el encabezado de las páginas de continuación con el número de venta.
- `sumHeights` — Suma la altura de las líneas para conocer el espacio que ocupan.
- `positionLines` — Asigna a cada línea su posición vertical y horizontal dentro de la página.
- `pageWidthSafe` — Calcula la coordenada X derecha disponible para una línea de texto.
- `paginate` — Reparte el cuerpo en páginas y coloca el pie y la continuación donde corresponden.
- `capacityFor` — Calcula cuánto cuerpo cabe según la posición de la página.
- `buildTicketLayout` — Maqueta el contenido del ticket en páginas inmutables listas para imprimir.

#### [`src/utils/ticketPdf.js`](../src/utils/ticketPdf.js)

- `resolvePolicy` — Fusiona la política recibida con la predeterminada y valida que sea un objeto.
- `assertPageGeometry` — Comprueba que el layout tenga páginas con dimensiones y líneas utilizables.
- `horizontalX` — Calcula la X inicial de un texto, centrándolo respecto del ancho de página.
- `drawLine` — Dibuja en la página una regla o el texto de una línea del layout.
- `renderPdf` — Genera el PDF en memoria a partir del layout, sin disco, red ni USB.

#### [`src/utils/ticketText.js`](../src/utils/ticketText.js)

- `invalidDetail` — Arma el detalle de error de campo que comparten los validadores del módulo.
- `codePointLength` — Cuenta caracteres como puntos de código, no unidades UTF-16.
- `validateTicketText` — Valida texto humano sin reemplazar caracteres ni truncarlo.
- `validateTicketMoneyCents` — Valida un importe entero de centavos dentro del rango aprobado en 06.
- `formatArsMoney` — Formato ARS con separadores de es-AR (miles `.` y decimal `,`) construido desde centavos enteros con BigInt. No usa Intl ni punto flotante.
- `formatTicketPercentage` — Formatea el valor porcentual ya validado por 06. No calcula el descuento: solo produce una etiqueta legible desde el valor persistido.
- `parseTicketDate` — Convierte un valor persistido de fecha a Date sin consultar el reloj actual.
- `formatTicketDate` — Presenta un instante como fecha y hora de Argentina con formato fijo.
- `splitTicketTextIntoLines` — Envuelve texto por palabras y, si una palabra excede el límite, por puntos de código. Conserva todos los caracteres: `lines.join('') === text`.
- `flush` — Cierra la línea acumulada y la agrega al resultado si tiene contenido.
- `appendChunk` — Agrega un fragmento a la línea actual, cortando antes si supera el límite.

#### [`src/utils/transaction.js`](../src/utils/transaction.js)

- `isTransientError` — Detecta errores transitorios de MongoDB por etiqueta o por mensaje.
- `isWriteConflictError` — Solo los códigos exactos de WriteConflict habilitan la traducción a 409.
- `sleep` — Espera el tiempo indicado antes de iniciar el siguiente intento.
- `withTransaction` — `translateWriteConflict` es opcional y está desactivado por defecto para no alterar la semántica de 02-auth. Solo se activa en 04-productos (ADR-032/033).

### Validadores (`src/validators/`)

#### [`src/validators/businessSettings.validator.js`](../src/validators/businessSettings.validator.js)

- `checkString` — Verifica que un campo de texto sea una cadena, esté recortado y respete el rango de puntos de código definido para ese campo.
- `validateBusinessSettingsPatch` — `PATCH` es una actualización completa del documento único: exige los tres campos obligatorios y acepta `footer` opcional. No hay defaults comerciales ni se permite conservar un valor anterior no enviado (D13).

#### [`src/validators/category.validator.js`](../src/validators/category.validator.js)

- `fail` — Detiene la validación lanzando el sobre de error con todos los detalles acumulados hasta ese momento.
- `checkName` — Comprueba que el nombre sea texto no vacío y no exceda el límite de longitud; conserva el valor original sin recortar.
- `checkDescription` — Verifica que la descripción sea una cadena y no supere el máximo permitido.
- `checkBoolean` — Exige que el valor sea un booleano JSON (`true` o `false`), sin conversiones.
- `rejectUnknown` — Recorre las claves recibidas y registra un error por cada una que no esté permitida; `isActive` tiene un mensaje propio porque su cambio va por otra ruta.
- `validateCreateCategory` — Valida el alta de categoría: solo acepta nombre, descripción y estado, deriva `nameNormalized` y aplica defaults para los campos omitidos.
- `validateUpdateCategory` — Valida la edición parcial de una categoría: solo admite nombre y descripción, recalcula `nameNormalized` cuando llega el nombre y exige al menos un campo.
- `validateCategoryStatus` — Valida el cuerpo del cambio de estado: exige únicamente `isActive` booleano y rechaza cualquier otro campo.

#### [`src/validators/inventory.validator.js`](../src/validators/inventory.validator.js)

- `asObject` — Exige que el cuerpo sea un objeto JSON (no arreglo ni `null`) antes de validar sus campos.
- `hasOwn` — Indica si la clave pertenece al objeto y no solo a su cadena de prototipos.
- `push` — Agrega un error por campo a la lista de detalles.
- `rejectUnknownFields` — Detecta claves no admitidas en el cuerpo y las acumula como errores; `allowBody` permite tolerar el envoltorio `body` usado por algunas rutas.
- `validateInventoryQuantity` — Verifica que la cantidad de entrada sea un entero seguro positivo dentro del tope de inventario.
- `validateInventoryQuantityChange` — Verifica que el ajuste sea un entero seguro con signo, distinto de cero y cuya magnitud no supere el tope; conserva el signo recibido.
- `validateReason` — Valida el motivo textual del ajuste: recorta espacios y mide su longitud en puntos de código.
- `validateIdempotencyKey` — Valida la cabecera `Idempotency-Key`: debe venir una sola vez y ser una cadena de 1..255 caracteres del alfabeto permitido.
- `validateInventoryEntry` — Valida una entrada manual de stock: solo admite `productId` y `quantity` y devuelve el DTO resultante.
- `validateInventoryAdjustment` — Valida un ajuste manual de stock: admite producto, variación con signo y motivo obligatorio.
- `parseIntegerParam` — Interpreta `page`/`limit` desde el query: acepta decimal canónico o número, aplica el default cuando falta y rechaza valores repetidos o no seguros.
- `parseProductIdParam` — Exige `productId` en el query, rechaza valores repetidos y verifica el formato de ObjectId.
- `validateInventoryStockQuery` — Valida la consulta de stock por producto: solo permite `productId`, que es obligatorio.
- `validateInventoryMovementsQuery` — Valida los filtros del historial de movimientos: `productId` obligatorio y paginación con defaults `page=1`, `limit=20` y tope de 100.

#### [`src/validators/listing.validator.js`](../src/validators/listing.validator.js)

- `parsePositiveInteger` — Convierte un parámetro textual o numérico en entero positivo y, si se indica, lo acota con un máximo; registra un error en vez de lanzar si no cumple.
- `fail` — Lanza el error de validación con los detalles reunidos al validar el listado.
- `validateCatalogListing` — Parámetros compartidos por los dos listados de catálogos (ADR-028).

#### [`src/validators/product.validator.js`](../src/validators/product.validator.js)

- `push` — Acumula un error por campo en la lista de detalles de validación.
- `hasOwn` — Comprueba que la clave exista como propiedad propia y no provenga del prototipo; distingue "no enviada" de "enviada con valor nulo".
- `validateProductName` — Normaliza y valida el nombre comercial: exige texto, lo recorta y mide su longitud en puntos de código Unicode.
- `validateProductDescription` — Normaliza y valida la descripción: admite cadena vacía, recorta espacios y limita la longitud en puntos de código.
- `validateSafeCount` — Verifica que un número sea un entero seguro dentro del rango indicado; se reutiliza para cantidades, importes y números de versión.
- `validateStock` — Valida el saldo inicial de stock del alta, con mínimo cero; las variaciones posteriores corresponden a los movimientos de inventario.
- `validateMinStock` — Valida el umbral de reposición como entero seguro no negativo, sin exigir que sea menor o igual al stock.
- `validateCents` — Valida un importe monetario como entero seguro dentro del rango permitido, sin convertir decimales ni cadenas.
- `validatePricingMode` — Comprueba que la modalidad de precio sea una de las dos admitidas por el catálogo.
- `validateProfitPercentage` — Exige un porcentaje numérico en `CALCULATED` y delega en el conversor exacto el rango y los dos decimales como máximo.
- `validateNullProfitPercentage` — Comprueba que el porcentaje sea `null` o esté ausente, como exige la modalidad manual.
- `validateRequiredCost` — Exige costo en `CALCULATED` y lo valida como importe en centavos.
- `validateOptionalCost` — Acepta costo ausente o `null` en `MANUAL` y, si se informa, lo valida como importe en centavos.
- `calculatedPricing` — Compone el DTO de precios calculados a partir del costo y el porcentaje ya validados, obteniendo el precio de venta en el servidor.
- `createCalculated` — Valida el alta en modalidad calculada: prohíbe `salePriceCents` del cliente y exige costo y porcentaje.
- `createManual` — Valida el alta en modalidad manual: exige precio fijado por el cliente, porcentaje `null` y costo opcional.
- `validatePricingForCreate` — Valida el bloque de precios del alta y elige la rama según `pricingMode`.
- `recalculateCalculated` — Recalcula el precio de un producto ya calculado, tomando del estado actual los campos que el parche no envía; rechaza `salePriceCents` del cliente.
- `applyManual` — Aplica un parche sobre un producto manual conservando costo y precio actuales cuando no se envían, y exigiendo que el porcentaje siga siendo `null`.
- `toManual` — Valida la transición a modalidad manual: exige `salePriceCents` explícito y deja el porcentaje en `null`.
- `toCalculated` — Valida la transición a modalidad calculada: exige costo y porcentaje explícitos y prohíbe que el cliente fije el precio.
- `validatePricingForUpdate` — Valida un parche de precios contra la modalidad vigente y resuelve si se recalcula, se mantiene manual o se cambia de modalidad.
- `validateBarcode` — Acepta `null`/ausencia como "sin código" y, si se informa, normaliza y verifica el formato del barcode antes de devolverlo.
- `validateExpectedVersion` — Valida la versión esperada del parche como entero seguro mayor o igual a uno.
- `rejectProductFields` — Rechaza las claves no permitidas, con mensajes específicos para campos protegidos como `stock`, `isActive` y los campos técnicos.
- `validateCreateProductBase` — DTO base de alta de ADR-036. Devuelve los cuatro campos comerciales con sus defaults; no valida precios, barcode ni relaciones, que se componen en el validador integral del siguiente incremento.
- `asObject` — Devuelve el cuerpo como objeto cuando es un JSON objeto no arreglo; si no, entrega un objeto vacío para que fallen los campos obligatorios.
- `validateObjectId` — Verifica que el identificador sea una cadena hexadecimal de 24 caracteres, sin comprobar que exista en la base de datos.
- `validateBoolean` — Exige un booleano JSON y registra un error si el valor es de otro tipo.
- `validateSupplierIds` — Valida la lista de proveedores como arreglo de ObjectId, descarta duplicados y devuelve los identificadores válidos en el orden recibido.
- `normalizePrimarySupplier` — Valora el principal contra la lista final de proveedores: lo exige cuando hay proveedores, lo fuerza a `null` cuando no los hay y comprueba que pertenezca a la lista.
- `collectPricingIssues` — Reúne los errores de precios del alta en los detalles generales; los errores que no traen detalles de validación se propagan sin alterarlos.
- `validateCreateProduct` — Valida el alta integral del producto: campos comerciales, barcode opcional, categoría, proveedores, estado y precios, y fija `version` en uno.
- `validateCommercialPatch` — Valida el parche comercial: exige `expectedVersion`, acepta solo campos editables y copia los campos de precios sin validarlos en esta función.
- `validateStatusPatch` — Valida el cambio de estado: solo admite `expectedVersion` e `isActive`.

#### [`src/validators/productListing.validator.js`](../src/validators/productListing.validator.js)

- `parseIntegerParam` — Convierte un parámetro de paginación o filtro en entero positivo seguro.
- `parseObjectIdParam` — Valida un identificador de objeto recibido como filtro de query.
- `parseIsActive` — Interpreta el filtro `isActive` como booleano estricto desde la query.
- `parseQueryTerm` — Normaliza el término de búsqueda `q` recortando espacios y midiendo puntos de código. Puede ser obligatorio o inexistente, pero nunca se repite ni queda vacío después de `trim()`.
- `parseBarcodeParam` — Exige el parámetro `barcode` y devuelve su forma normalizada.
- `rejectUnexpectedParams` — Rechaza nombres de query no acordados para el tipo de consulta pedido.
- `validate` — Normaliza la query común de los tres listados de productos y elige qué término de búsqueda aplica según las banderas recibidas. Junta todos los errores antes de lanzar una sola respuesta de validación.
- `validateProductListing` — Valida los parámetros de `GET /api/products`: `q` está prohibido (ADR-034).
- `validateProductSearch` — Valida los parámetros de `GET /api/products/search`: `q` es obligatorio (ADR-034). Recorta el término y verifica su longitud antes de devolverlo.
- `validateProductBarcodeSearch` — Valida los parámetros de `GET /api/products/search/barcode`: `barcode` es obligatorio y se devuelve normalizado; `q` no se admite en esta variante.

#### [`src/validators/purchaseOrder.validator.js`](../src/validators/purchaseOrder.validator.js)

- `validatePurchaseOrderIdempotencyHeader` — La clave de idempotencia NO es un campo del cuerpo: se valida aparte, desde la cabecera `Idempotency-Key`, reutilizando el contrato ya aprobado de 05.
- `validatePurchaseOrderStatus` — Utilidad pura para filtros/consultas futuras; no cambia el estado de nada.
- `asObject` — Exige que el cuerpo sea un objeto JSON, ni arreglo ni `null`.
- `hasOwn` — Comprueba si una clave es propia del objeto, sin mirar su prototipo.
- `push` — Agrega un error de campo al arreglo de detalles de validación.
- `rejectUnknown` — Detecta claves no permitidas y campos técnicos vedados al cliente.
- `rejectInternal` — Marca como inválidos los campos calculados o de auditoría del servidor.
- `validateNote` — Normaliza una nota opcional recortando espacios y limitando su longitud.
- `validateItems` — Valida las líneas solicitadas de un pedido y devuelve solo las completas.
- `validatePurchaseOrderCreate` — DTO de creación: `draft` with supplier + productos y cantidades solicitadas.
- `validatePurchaseOrderUpdate` — DTO de edición: misma composición que el alta, con `version` obligatoria para control optimista. La semántica de estados se valida en P4/P5.
- `validatePurchaseOrderReceive` — DTO de recepción: solo líneas con cantidades recibidas y `note` opcional.
- `validateRequiredReason` — Exige un motivo no vacío para el cierre, apoyándose en la nota común.
- `validatePurchaseOrderClose` — DTO de cierre administrativo: solo el motivo. `closureOutcome` es derivado y nunca se acepta del cliente; se calcula en el servicio por producto.
- `validatePurchaseOrderCancel` — DTO de cancelación: motivo opcional (04:22 solo lo exige al cerrar). Se rechazan derivados y caminos técnicos; la auditoría la fija el servidor.
- `validatePurchaseOrderObjectId` — Identificador de ruta: los IDs malformados son 400, no 404.
- `parsePositiveQueryInteger` — Convierte un entero decimal de la query en número seguro dentro de un rango.
- `validatePurchaseOrderListQuery` — Filtros previstos por los índices del diseño y paginación acotada.

#### [`src/validators/report.validator.js`](../src/validators/report.validator.js)

- `fail` — Lanza una única respuesta de validación con todos los detalles reunidos.
- `parseTimestamp` — Analiza un timestamp ISO 8601 con zona explícita sin delegar en Date.parse: valida componentes, calendario, fracción de milisegundos y offset.
- `parseIntegerParam` — Convierte `page` o `limit` en entero positivo seguro dentro del tope dado.
- `normalizeReportQuery` — Núcleo común de los tres reportes. Las reglas de enteros y desplazamiento seguro son idénticas; cambian los parámetros admitidos, la obligatoriedad del par de fechas y el default de `limit` (20 en /sales, 10 en /top-products
- `validateSalesReportQuery` — Parámetros exactos de `GET /api/reports/sales` (P09-02): from/to obligatorios y page/limit opcionales. Sin filtros adicionales ni conversiones silenciosas.
- `validateTopProductsReportQuery` — Parámetros exactos de `GET /api/reports/top-products` (P09-06): from/to opcionales pero indivisibles, page default 1 y limit default 10 (máx 100).
- `validateLowStockReportQuery` — Parámetros exactos de `GET /api/reports/low-stock` (I3): solo `page` y `limit`, con default 20 y máximo 100. `from`/`to` y cualquier otro nombre son desconocidos, no filtros silenciosos.

#### [`src/validators/sale.validator.js`](../src/validators/sale.validator.js)

- `isObject` — Reconoce los objetos simples usados por los DTO de venta.
- `rejectUnknown` — Acumula errores para las claves que no forman parte del DTO permitido.
- `validateSaleItems` — Valida los renglones de una venta y los devuelve ordenados por producto.
- `validateSaleDiscount` — Valida el objeto de descuento sin calcular importes ni aplicarlo al total.
- `validateSaleRequest` — Valida el DTO completo y lanza `400 VALIDATION_ERROR` con todos los detalles.
- `validateSalePreviewRequest` — Validación sintáctica del DTO de preview (I3.1). Reutiliza las mismas reglas de renglones, descuento y pago que la confirmación, pero no admite `revisionToken` porque es justamente lo que el endpoint emite. La coherencia
- `validateSaleCancellationRequest` — I5: motivo obligatorio de cancelación. Reutiliza la disciplina de motivo de 05 (1..500 puntos de código, `trim`) y rechaza cualquier campo técnico.

#### [`src/validators/saleListing.validator.js`](../src/validators/saleListing.validator.js)

- `parseIntegerParam` — Convierte `page` o `limit` en entero positivo seguro y acotado por `max`.
- `validateSaleListing` — D32: parámetros exactos de `GET /api/sales`. Solo `page` y `limit`; cualquier otro nombre se rechaza para no convertir filtros no acordados en búsquedas silenciosas. Defaults y límites reutilizan ADR-028/ADR-034.

#### [`src/validators/sellerDashboard.validator.js`](../src/validators/sellerDashboard.validator.js)

- `validateSellerDashboard` — ADR-038: la lectura individual del seller no acepta ningún parámetro.

#### [`src/validators/supplier.validator.js`](../src/validators/supplier.validator.js)

- `fail` — Lanza una única respuesta de validación con todos los detalles reunidos.
- `checkString` — Verifica que un campo sea texto y que, recortado, respete la longitud mínima y máxima indicadas.
- `checkEmail` — Valida el email del proveedor como texto recortado con formato básico.
- `checkBoolean` — Exige un booleano estricto: ni cadenas "true" ni valores que puedan convertirse implícitamente.
- `rejectUnknown` — Detecta campos no permitidos en el cuerpo y explica que `isActive` solo se cambia mediante su endpoint dedicado de estado.
- `buildResult` — Arma el DTO del proveedor con los campos presentes y ya validados.
- `validateCreateSupplier` — Valida el alta de un proveedor: exige razón social y admite solo los campos de creación, sin permitir el cambio de estado por esta vía.
- `validateUpdateSupplier` — Valida la edición parcial de un proveedor: exige al menos un campo editable y deja el estado `isActive` fuera de este cuerpo.
- `validateSupplierStatus` — Valida el cambio de estado del proveedor: solo `isActive`, obligatorio y booleano, sin aceptar otros datos del catálogo.

#### [`src/validators/user.validator.js`](../src/validators/user.validator.js)

- `normalizeEmail` — Pone el email en forma comparable: recorta espacios y lo pasa a minúsculas.
- `fail` — Lanza una única respuesta de validación con todos los detalles reunidos.
- `checkEmail` — Valida un email como texto no vacío de hasta 254 caracteres con formato básico, devolviendo siempre su forma normalizada.
- `checkPassword` — Valida la contraseña midiendo bytes UTF-8 (8..72) y exigiendo letras y dígitos; la longitud no se cuenta en caracteres.
- `checkName` — Valida un nombre o apellido como cadena recortada de 1..50 caracteres.
- `checkRole` — Comprueba que el rol figure entre los dos perfiles permitidos del sistema.
- `checkBoolean` — Exige un booleano estricto para flags como `isActive`.
- `parsePositiveInteger` — Convierte `page` o `limit` en entero positivo, con un tope opcional.
- `validateLogin` — Valida el login: email con formato y contraseña no vacía, sin aplicar la política de complejidad que sí se exige al crear o cambiar contraseñas.
- `validateCreateUser` — Valida el alta de usuario: nombre, apellido, email y contraseña; el rol default es `seller` y el usuario queda activo si no se indica lo contrario.
- `validateUpdateUser` — Valida la edición administrativa: nombre, apellido, email, rol y estado, con al menos un campo editable; la contraseña se gestiona aparte.
- `validateProfileUpdate` — Valida la edición del perfil propio: únicamente nombre y apellido, sin rol, estado ni contraseña, y con al menos uno de esos dos campos.
- `validateStatusUpdate` — Valida el cambio de estado de un usuario: exige `isActive` booleano.
- `validatePasswordReset` — Valida el restablecimiento de contraseña hecho por un administrador: exige `newPassword` con la política completa, sin contraseña actual.
- `validatePasswordChange` — Valida el cambio de contraseña del propio usuario: la actual debe estar presente y la nueva debe cumplir la política de longitud y caracteres.
- `validatePagination` — Normaliza la paginación de listados de usuarios: `page` default 1, `limit` default 20 y tope 100, con enteros positivos.

### Modelos (`src/models/`)

#### [`src/models/adminIntegrity.model.js`](../src/models/adminIntegrity.model.js)

- `ensureAdminIntegrity` — Crea, si todavía no existe, el documento único de integridad del administrador.

#### [`src/models/businessSettings.model.js`](../src/models/businessSettings.model.js)

- `codePointRange` — Construye una regla de validación de Mongoose que mide la longitud real del texto.
- `validator` — Comprueba que el valor sea texto y que su longitud esté dentro del rango.
- `transform` — Prepara el documento para JSON quitando el `_id` fijo y `__v`.

#### [`src/models/category.model.js`](../src/models/category.model.js)

- `transform` — Convierte el documento en JSON público con `id` en lugar de `_id`.
- `deriveNameNormalized` — Recalcula `nameNormalized` a partir de `name` antes de validar el documento.

#### [`src/models/counter.model.js`](../src/models/counter.model.js)

- Sin funciones con nombre.


#### [`src/models/idempotencyRecord.model.js`](../src/models/idempotencyRecord.model.js)

- `transform` — Expone el registro en JSON con `id` público y sin campos internos.

#### [`src/models/product.model.js`](../src/models/product.model.js)

- `validator` — Acepta enteros seguros y también null o undefined.
- `validator` — Verifica que el nombre tenga entre 1 y 150 puntos de código Unicode.
- `validator` — Comprueba que la descripción sea efectivamente una cadena de texto.
- `validator` — Limita la descripción a 500 puntos de código Unicode.
- `validator` — Acepta un código con formato válido o su ausencia explícita como null.
- `transform` — Arma el JSON del producto sin campos derivados ni de control interno.
- `deriveBarcodeNormalized` — Deriva `barcodeNormalized` desde `barcode` antes de validar el documento.

#### [`src/models/purchaseOrder.model.js`](../src/models/purchaseOrder.model.js)

- `hasDuplicates` — Detecta referencias repetidas dentro de una lista de productos.
- `validator` — Comprueba que la clave de idempotencia use solo caracteres permitidos.
- `set` — Recorta los espacios delante y detrás de la nota de la recepción.
- `validator` — Limita la nota de la recepción a 500 puntos de código Unicode.
- `validator` — Exige que la recepción incluya al menos una línea de producto.
- `validator` — Prohíbe que un mismo producto aparezca dos veces en una recepción.
- `validator` — Exige que el pedido incluya al menos un producto en sus ítems.
- `validator` — Prohíbe repetir un producto dentro del mismo pedido.
- `set` — Recorta los espacios del motivo de cierre antes de persistirlo.
- `set` — Recorta los espacios del motivo de cancelación antes de guardarlo.
- `validator` — Limita el motivo de cancelación a 500 puntos de código Unicode.
- `transform` — Prepara el pedido para JSON con `id` público y sin `_id` ni `__v`.
- `validateClosureFields` — Verifica que motivo y resultado aparezcan solo en el estado que corresponde.

#### [`src/models/sale.model.js`](../src/models/sale.model.js)

- `validator` — Acepta cantidades enteras seguras entre 1 y el máximo admitido por el negocio.
- `moneyCents` — Define un path monetario como entero en centavos dentro del rango permitido.
- `transform` — Genera el JSON de la venta sin `_id`, `__v` ni auditoría de confirmación.

#### [`src/models/session.model.js`](../src/models/session.model.js)

- `transform` — Devuelve la sesión en JSON con `id` público y sin campos técnicos.

#### [`src/models/stockMovement.model.js`](../src/models/stockMovement.model.js)

- `transform` — Serializa el movimiento con `id` público y sin metadatos internos.

#### [`src/models/supplier.model.js`](../src/models/supplier.model.js)

- `transform` — Convierte el proveedor a JSON con `id` público y sin `_id` ni `__v`.

#### [`src/models/user.model.js`](../src/models/user.model.js)

- `transform` — Serializa el usuario con `id` público y sin campos internos.

### Middlewares (`src/middlewares/`)

#### [`src/middlewares/authenticate.js`](../src/middlewares/authenticate.js)

- `createAuthenticate` — Arma el middleware de autenticación con los servicios inyectados. No valida nada por sí misma: devuelve la función que luego se usa en las rutas.
- `authenticate` — Verifica la cookie de sesión, comprueba que su `jti` siga vigente y que el usuario exista, esté activo y conserve el rol firmado. Con éxito expone `req.auth` y `req.user`; cualquier fallo se entrega a `next`.

#### [`src/middlewares/authorize.js`](../src/middlewares/authorize.js)

- `authorize` — Crea un middleware de roles con la lista de roles permitidos recibida como argumentos variables. No decide nada hasta que se ejecuta en la ruta.
- `authorizeRoles` — Comprueba que exista un usuario autenticado y que su rol esté entre los permitidos: responde 401 o 403 según corresponda y solo llama a `next` cuando el acceso está habilitado.

#### [`src/middlewares/csrf.js`](../src/middlewares/csrf.js)

- `createCsrfMiddleware` — Arma el middleware de defensa CSRF con el servicio firmante inyectado, que vincula cada token al `jti` de la sesión autenticada.
- `csrf` — Exige a los métodos que mutan un token de doble envío: la cookie `XSRF-TOKEN` debe coincidir con la cabecera `X-CSRF-Token` y ser válida para la sesión actual. Las lecturas pasan sin verificación.

#### [`src/middlewares/errorHandler.js`](../src/middlewares/errorHandler.js)

- `codeForStatus` — Traduce un código HTTP de error al código de aplicación estable del sobre de respuesta. Para estados sin correspondencia devuelve `REQUEST_ERROR`.
- `createErrorHandler` — Middleware global de errores. Los detalles completos quedan en el log; el cliente recibe un sobre uniforme sin trazas ni mensajes internos.
- `errorHandler` — Convierte el error recibido en una respuesta JSON uniforme, distinguiendo JSON malformado, errores HTTP 4xx y fallos internos. Solo registra el detalle completo cuando el estado es 500 o mayor.

#### [`src/middlewares/loginLimiter.js`](../src/middlewares/loginLimiter.js)

- `createLoginLimiter` — Limitador estricto y adicional al global de /api. Cuenta solo intentos fallidos: una respuesta 2xx descuenta el intento registrado.
- `skip` — Exime del conteo las solicitudes preflight OPTIONS, que no son intentos de inicio de sesión y solo consultan la política de CORS.
- `handler` — Responde 429 con el sobre uniforme de error y la cabecera `Retry-After` cuando se supera el cupo de intentos de inicio de sesión.

#### [`src/middlewares/notFound.js`](../src/middlewares/notFound.js)

- `notFound` — Responde 404 con el sobre uniforme de error cuando ninguna ruta previa coincidió con la solicitud. Actúa como cierre de la cadena de rutas.

#### [`src/middlewares/requestId.js`](../src/middlewares/requestId.js)

- `requestId` — Acepta el `x-request-id` entrante solo si cumple el formato seguro y, si no, genera un UUID. Publica el valor en `req.id` y en la cabecera de respuesta para correlacionar solicitudes, logs y clientes.

#### [`src/middlewares/requestLogger.js`](../src/middlewares/requestLogger.js)

- `createRequestLogger` — Registra cada solicitud al finalizar. Solo incluye campos explícitos: nunca cabeceras, cookies, cuerpos ni credenciales.
- `requestLogger` — Mide el tiempo de la solicitud y, al dispararse el evento `finish`, emite un registro con identificador, método, ruta, estado y duración en milisegundos. No intercepta la respuesta: continúa de inmediato.

### Servicios (`src/services/`)

#### [`src/services/activeProductQuery.js`](../src/services/activeProductQuery.js)

- `unavailableActiveProductQuery` — Crea un consultor que siempre informa que la verificación no está disponible.
- `hasActiveProducts` — Responde una consulta sin acceder a la base de datos.
- `applyQuerySession` — Reutiliza la sesión de la transacción cuando la consulta la admite.
- `createActiveProductQuery` — Adaptador real construido por `createServices` desde `ProductModel`.
- `hasActiveProductsForCategory` — Cuenta los productos activos de una categoría usando la transacción compartida.
- `resolveActiveProductQuery` — Prioridad: adaptador explícito > adaptador con ProductModel > unavailable.

#### [`src/services/auth.service.js`](../src/services/auth.service.js)

- `toPublicUser` — Prepara los datos del usuario que pueden recibir controladores y middlewares.
- `createAuthService` — Compone el servicio de autenticación a partir de sus dependencias.
- `login` — Comprueba los datos de ingreso y abre una sesión para el usuario válido.
- `logout` — Cierra la sesión indicada marcándola como revocada.
- `getProfile` — Obtiene los datos visibles de un usuario a partir de su identificador.
- `updateProfile` — Aplica cambios permitidos al perfil y devuelve el resultado actualizado.
- `changePassword` — Reemplaza la clave del usuario tras confirmar la actual.

#### [`src/services/businessSettingsService.js`](../src/services/businessSettingsService.js)

- `isBusinessSettingsDuplicateError` — Solo se considera carrera de inicialización el E11000 del `_id` fijo.
- `internalError` — Construye un error HTTP 500 para los fallos internos del servicio.
- `buildUpdate` — Prepara el documento de actualización de la configuración.
- `requiredText` — Recorta un texto y descarta los que quedan vacíos.
- `createBusinessSettingsService` — Arma el servicio de configuración del comercio sobre el modelo inyectado.
- `get` — Lee la configuración persistida y la devuelve como objeto plano.
- `update` — Guarda los cambios de configuración, reintentando ante colisiones de inicialización.
- `getSnapshot` — Proveedor de snapshot para I4. Lee con la sesión externa cuando se le pasa, no abre ni confirma transacciones y devuelve un objeto plano nuevo: los cambios posteriores del documento no pueden alterar la copia.

#### [`src/services/category.service.js`](../src/services/category.service.js)

- `assertObjectId` — Comprueba que el identificador tenga formato de ObjectId de 24 caracteres hexadecimales.
- `conflictWithDetails` — Construye un error 409 que informa qué campos originaron el conflicto.
- `translateDuplicate` — Convierte la violación del índice único de nombre en un conflicto por ese campo.
- `createCategoryService` — Crea el servicio de categorías con los modelos y la conexión inyectados.
- `create` — Inserta una categoría nueva y convierte un nombre repetido en conflicto.
- `getById` — Busca una categoría por identificador, validando antes su formato.
- `update` — Modifica los campos de una categoría existente tras validar su identificador.
- `findForUpdate` — Recupera la categoría dentro de la transacción para usarla durante la edición.
- `setStatus` — Guarda fail-closed (ADR-027) ejecutado dentro de la transacción compartida de ADR-032. Cualquier resultado distinto de `false` bloquea la baja.
- `operation` — Ejecuta el cambio de estado dentro de la transacción compartida.
- `list` — Lista categorías paginadas con filtros opcionales por estado y por nombre.

#### [`src/services/counterService.js`](../src/services/counterService.js)

- `isCounterKeyDuplicateError` — Identifica únicamente el E11000 del índice único de `Counter.key`.
- `ensureCounter` — Asegura que exista el documento `Counter` para `key`.

#### [`src/services/csrf.service.js`](../src/services/csrf.service.js)

- `createCsrfService` — Compone el servicio de defensa contra CSRF con la clave y el plazo inyectados.
- `requireSecret` — Comprueba que exista la clave base antes de derivar o firmar.
- `deriveKey` — Deriva una clave concreta para una sesión a partir de la clave base.
- `sign` — Calcula la firma del contenido indicado con la clave derivada de la sesión.
- `issue` — Emite un valor con firma, fecha de caducidad y un número de un solo uso.
- `verify` — Comprueba formato, vigencia y firma del valor recibido para una sesión.

#### [`src/services/index.js`](../src/services/index.js)

- `createServices` — Contenedor explícito de dependencias: resuelve modelos y arma todos los servicios de la API. Los modelos se pueden reemplazar en pruebas.

#### [`src/services/inventoryService.js`](../src/services/inventoryService.js)

- `sleep` — Devuelve una promesa que se resuelve después de `ms` milisegundos. Se usa para espaciar las relecturas de una clave idempotente cuyo resultado todavía no es visible, evitando consultar la base en un bucle cerrado.
- `asId` — Convierte un identificador a texto para usarlo de forma estable en respuestas y huellas; `null` y `undefined` se conservan como `null`, no como «null».
- `readField` — Lee un campo usando `get()` cuando el documento lo ofrece y accediendo por propiedad en caso contrario, para admitir tanto documentos Mongoose como objetos planos o simulaciones en las pruebas.
- `toPublicMovement` — Prepara un movimiento para responder al cliente: usa `toJSON()` si el documento la provee y, si no, copia sus propiedades. Sin documento, devuelve el valor recibido tal cual.
- `assertSafeInteger` — Comprueba que un valor sea un entero seguro de JavaScript y, si no lo es, agrega un error de validación asociado al campo indicado.
- `isIdempotencyDuplicateKeyError` — Reconoce un E11000 provocado por el índice único `(scope, key)` de los registros de idempotencia, inspeccionando `keyPattern`, `keyValue` o el texto del mensaje. Otros índices duplicados no cuentan como colisión de clave.
- `buildReplayResponse` — Arma la respuesta de repetición cuando la operación ya había sido confirmada: devuelve el estado y el cuerpo guardados y marca el resultado como `replayed`.
- `stableResultBody` — Compone el cuerpo estable de la respuesta de una variación de stock: identificador en texto, saldos anterior y nuevo y el movimiento publicado.
- `validateUserId` — Valida que `userId` sea un ObjectId y devuelve el valor normalizado.
- `createInventoryService` — Construye el servicio de inventario con los modelos y la conexión inyectados.
- `findProduct` — Busca un producto por id y, cuando se recibe una sesión, hace que la lectura participe de esa transacción para ver los cambios todavía no confirmados.
- `readIdempotencyRecord` — Busca el registro de idempotencia por `scope` y `key`, adjuntando la sesión cuando se proporciona para leer dentro de la transacción correspondiente.
- `resolveIdempotencyConflict` — Resuelve una colisión de clave idempotente releyendo el registro en sesiones nuevas: si la huella coincide y ya hay resultado, devuelve la respuesta anterior; si la huella difiere, reporta conflicto. Tras agotar los reintentos
- `claimIdempotency` — Intenta reservar la clave de idempotencia creando su registro dentro de la sesión recibida. Si otro proceso ya la creó, convierte el E11000 en un error interno de colisión para que el llamador recupere el resultado ajeno.
- `finalizeIdempotency` — Guarda en el registro ya reclamado el estado y el cuerpo de la respuesta, usando la misma sesión. Si no encuentra el registro, no da por confirmada la operación y avisa de que la idempotencia quedó incompleta.
- `executeMutation` — Aplica una variación de stock de forma idempotente: valida el delta, reclama la clave, ajusta el producto, crea el movimiento y guarda el resultado. Si recibe una sesión externa solo participa en ella; si no, abre su propia
- `runInSession` — Cuerpo de la mutación ejecutado dentro de una sesión: reserva la clave, lee y actualiza el stock con `$inc`, verifica la revisión, crea el movimiento y persiste el resultado para poder repetir la respuesta.
- `registerEntry` — Registra una entrada de stock: valida clave, usuario, producto y cantidad, calcula la huella de la petición y delega en `executeMutation` con un delta positivo y tipo `entry`.
- `registerAdjustment` — Registra un ajuste de stock: valida clave, usuario, producto, variación y motivo, calcula la huella de la petición y delega en `executeMutation` con el delta recibido y tipo `adjustment`.
- `applyStockVariations` — Extensión controlada de I4 (diseño §8). Participa en la sesión que recibe; nunca abre, confirma ni aborta transacciones y no crea IdempotencyRecord.
- `getStock` — Devuelve el stock actual de un producto, validando el id antes de leerlo.
- `listMovements` — Lista los movimientos de un producto del más reciente al más antiguo, aplicando paginación y devolviendo los totales necesarios para la respuesta.

#### [`src/services/password.service.js`](../src/services/password.service.js)

- `assertLength` — Rechaza textos que no sean cadena o que superen el límite de bytes permitido.
- `hashPassword` — Genera una clave derivada de la contraseña usando bcryptjs y sal propia.
- `comparePassword` — Compara una contraseña en texto plano con el valor guardado.
- `compareWithDummy` — Ejecuta una comparación contra una referencia fija para igualar tiempos.

#### [`src/services/pendingOrderAdapter.js`](../src/services/pendingOrderAdapter.js)

- `isQueryLike` — Indica si un valor puede comportarse como una consulta de Mongoose: no es `null` y es objeto o función, por lo que todavía puede ofrecer los métodos `session`, `limit` y `lean` que el adaptador verifica antes de ejecutarla.
- `createPendingOrderQuery` — Crea la consulta real de pedidos pendientes usando el modelo inyectado.
- `hasPendingOrders` — Busca, con la sesión recibida cuando se puede garantizar, un pedido `pending` que contenga el producto. Solo devuelve `false` si la consulta se ejecutó y no encontró ninguno: id inválido, modelo sin `find`, sesión no

#### [`src/services/pendingOrderPort.js`](../src/services/pendingOrderPort.js)

- `unavailablePendingOrderQuery` — Construye un `hasPendingOrders` que no consulta nada y siempre responde `unavailable`; se usa mientras no exista un adaptador real de pedidos.
- `hasPendingOrders` — Devuelve el estado tri-estado «no disponible» sin intentar ninguna lectura.
- `resolvePendingOrderQuery` — Prioridad: adaptador explícito > unavailable (aún no hay adaptador real de 08).

#### [`src/services/productService.js`](../src/services/productService.js)

- `conflictWithDetails` — Construye un error 409 con detalles por campo para conflictos de escritura.
- `notFoundWithDetails` — Construye un error 404 con detalles cuando una referencia no existe.
- `asId` — Normaliza identificadores y referencias a cadena, dejando `null` como ausencia.
- `asPlain` — Convierte un documento de Mongoose en un objeto plano sin métodos.
- `toPublic` — Produce la representación pública de un producto usando `toJSON` si está disponible.
- `applySession` — Vincula una sesión de transacción a una consulta cuando el objeto lo permite.
- `findById` — Busca un documento por identificador usando la sesión de transacción si se da.
- `assertProductId` — Valida el identificador de producto y reúne los errores de formato.
- `assertBarcodeParam` — Normaliza y valida un barcode recibido como parámetro de consulta.
- `buildProductFilter` — Filtro común de listado y búsqueda: todos los criterios se combinan con AND.
- `assertExpectedVersion` — Comprueba que la versión recibida sea la vigente antes de escribir.
- `comparable` — Da un valor comparable según el campo: ordena proveedores y convierte las referencias de categoría y proveedor principal a cadena.
- `hasEffectiveChange` — Detecta si alguno de los campos comparables difiere entre dos estados.
- `assertPrimaryCoherence` — Verifica que el proveedor principal pertenezca a la lista de proveedores.
- `translateBarcodeDuplicate` — Traduce la violación del índice único de barcode a un conflicto por el código.
- `buildVersionedUpdate` — Arma el update que guarda los campos cambiados, fija `updatedAt` y aumenta la versión; la revisión de precio se incrementa solo cuando corresponde.
- `buildVersionedFilter` — Construye el filtro de actualización optimista sobre `_id` y `version`.
- `assertPriceRevisionCanIncrement` — D1: segunda barrera antes de escribir; el $lt del filtro es la atómica.
- `assertUpdateApplied` — Verifica que la escritura haya encontrado y modificado el documento esperado.
- `createProductService` — Crea el servicio de productos con los modelos, la conexión y el puerto de pedidos inyectados. Las mutaciones usan transacciones con control optimista por versión y traducción acotada de WriteConflict.
- `findCategory` — Busca la categoría indicada dentro de la transacción y falla si no existe.
- `assertCategoryActive` — Comprueba que la categoría exista y no esté desactivada antes de usarla.
- `assertSupplierActive` — Verifica que el proveedor exista y esté activo, señalando el campo que lo referencia.
- `writeCategoryGuard` — Incrementa el contador de control de la categoría dentro de la transacción, respetando el orden de escrituras de ADR-032.
- `assertNoPendingOrders` — Bloquea la desactivación si hay pedidos pendientes o no se puede verificar.
- `create` — Da de alta un producto validado, verificando categoría y proveedores antes de escribir. Dentro de la transacción marca primero la categoría y traduce un barcode duplicado a conflicto.
- `update` — Aplica un parche comercial con control de versión y recálculo de precios.
- `setStatus` — Activa o desactiva un producto validando la versión y las reglas de negocio.
- `getById` — Devuelve un producto por su identificador en formato público.
- `getByBarcode` — Coincidencia exacta sobre la clave derivada, activos e inactivos (ADR-030).
- `queryProducts` — Consulta productos con filtros, orden fijo y paginación calculada sobre el total.
- `list` — Expone el listado paginado de productos.
- `search` — Expone la búsqueda de productos usando el mismo recorrido que el listado.
- `searchByBarcode` — Prefijo parcial sobre la clave derivada, activos e inactivos por omisión.

#### [`src/services/purchaseOrderService.js`](../src/services/purchaseOrderService.js)

- `sleep` — Espera el tiempo indicado antes de resolver; se usa para espaciar las relecturas de idempotencia cuando una recepción aún no se ha confirmado.
- `internalInvalid` — Construye el error interno (500) usado cuando el estado persistido del pedido no cumple las expectativas del servicio.
- `read` — Lee un campo de un documento Mongoose o de un objeto plano ya convertido.
- `plainOf` — Convierte un documento Mongoose en objeto plano, sin alterar otros valores.
- `stringId` — Representa un identificador como cadena, preservando ausencia como `null`.
- `keyOf` — Da una clave en minúsculas para comparar identificadores sin depender de su representación (ObjectId, cadena o documento).
- `integer` — Verifica que una cantidad interna sea un entero seguro antes de usarla.
- `applySession` — Asocia una consulta Mongoose a la sesión de la transacción, si hay sesión.
- `associatedSupplierKeys` — Reúne en un conjunto las claves de proveedores asociados a un producto.
- `warningsForSelection` — Genera avisos cuando el proveedor elegido difiere del principal declarado o cuando algún producto no tiene proveedor principal.
- `toPurchaseOrderDto` — DTO público: `pending` es derivado y los campos técnicos no se exponen.
- `sameComposition` — Compara dos listas de ítems por producto y cantidad, sin importar el orden en que vinieron ni si la cantidad se llama `quantity` u `ordered`.
- `normalize` — Proyecta cada ítem a una clave de producto y una cantidad, ordenadas por producto, para poder compararlas como JSON.
- `isIdempotencyDuplicateKeyError` — Reconoce el error de índice único de MongoDB correspondiente a la clave de idempotencia compuesta por `scope` y `key`.
- `hasUnknownCommitResult` — Detecta el etiquetado de MongoDB que deja dudas sobre si el commit se aplicó.
- `buildPurchaseOrderReceiptFingerprint` — Huella v1 de recepciones (ADR-003). El orden de propiedades lo resuelve `canonicalizeJsonValue`; el orden de líneas se fija aquí por `productId` para que el orden del JSON recibido no altere la huella.
- `computeClosureOutcome` — P6: resultado del cierre calculado por producto. Un excedente nunca compensa el faltante de otro producto; `none` exige cero unidades recibidas en todos.
- `projectReceiptForSize` — Proyección de la recepción tal como Mongoose la persistirá. El subdocumento `receiptSchema` no declara `_id: false`, por lo que `$push` agrega un ObjectId.
- `estimateReceiptDocumentBytes` — Tamaño BSON del pedido con la recepción proyectada, antes de escribir stock.
- `createPurchaseOrderService` — Arma el servicio de pedidos con los modelos y servicios inyectados. Exige los modelos indispensables y la conexión para poder abrir transacciones; el registro de idempotencia, el servicio de inventario y BSON son opcionales
- `assertCatalog` — Relectura obligatoria dentro de la sesión de la transacción. En creación y edición de draft los datos inválidos son 400; al confirmar, cualquiera cambio vigente desde el borrador es un conflicto 409. Verifica proveedor
- `catalogIssue` — Informa un problema del catálogo como conflicto al confirmar y como error de validación de campo mientras se crea o edita el pedido.
- `productIdsFrom` — Unión determinista de productos originales y nuevos. `Map` conserva el primer identificador válido por clave y evita duplicar la guarda.
- `assertActiveProducts` — Comprueba dentro de la transacción que todos los productos siguen activos y existen, para no proteger un pedido con referencias caídas.
- `assertCleanForCancellation` — P6/Decisión B: cancelación solo con historial vacío. Se comprueban por separado los acumulados `items[].received` y `receipts[]`; una discrepancia interna se rechaza de forma segura, nunca se interpreta como cancelación.
- `readReceiptRecord` — Prepara la consulta del registro de idempotencia de una recepción, ligada a la sesión indicada cuando se lee dentro de una transacción.
- `claimReceiptIdempotency` — Reserva la clave de idempotencia de una recepción dentro de la transacción; si otra operación ya la tomó, señala el conflicto para que se recupere el resultado original en lugar de ejecutar la recepción otra vez.
- `finalizeReceiptIdempotency` — Guarda la respuesta de una recepción ya ejecutada en su registro de idempotencia, dentro de la misma transacción, para poder replayarla.
- `resolveReceiptIdempotency` — Relee varias veces el registro de idempotencia en sesiones nuevas para recuperar el resultado de una recepción dudosa, sin asumir que una lectura temprana significa que la operación no ocurrió.
- `writePendingGuards` — ADR-033: escritura condicional y orden fija. Si otra transacción desactivó el producto, el filtro deja de coincidir y la transacción se aborta.
- `create` — Crea un pedido en `draft`: valida proveedor y productos, toma un número del contador propio de pedidos y guarda los ítems con cero recibidos.
- `confirm` — Confirmación transaccional: guarda ADR-033 y pedido `pending` juntos.
- `list` — Lista pedidos aplicando filtros opcionales de proveedor y estado, en orden cronológico inverso, y los devuelve como DTO sin campos técnicos.
- `getById` — Obtiene un pedido por su identificador y lo devuelve como DTO público.
- `update` — Edita proveedor e ítems de un pedido `draft` o `pending` sin recepciones.
- `receive` — P5: recepción idempotente y transaccional. `InventoryService` sigue siendo el único propietario de stock y movimientos; aquí solo se coordina el pedido, la huella y el resultado reproducible. Si la clave ya se usó con
- `runInTransaction` — Cuerpo transaccional de la recepción: reutiliza un resultado previo o reserva la clave, valida los ítems, incrementa el stock, actualiza los acumulados del pedido y guarda la respuesta para futuros reintentos.
- `close` — P6: cierre administrativo `pending → received`. No es una recepción física: conserva ordered, received, receipts y el número de pedido.
- `cancel` — P6: cancelación `draft|pending → cancelled` (Decisión B) sin recepciones.

#### [`src/services/purchaseOrderSuggestionService.js`](../src/services/purchaseOrderSuggestionService.js)

- `internalInvalid` — Construye el error interno con el que se informan datos de catálogo inconsistentes.
- `read` — Lee un campo de un documento Mongoose o de un objeto plano ya convertido.
- `idOf` — Convierte un identificador interno a cadena no vacía.
- `idsOf` — Normaliza la lista de proveedores asociados a un producto.
- `integer` — Verifica que una cantidad interna sea un entero seguro antes de usarla.
- `collectPendingByProduct` — Convierte cada pedido `pending` en saldos por producto. Un producto puede aparecer en varios pedidos; se suman sus pendientes derivados sin tratarlos como stock disponible.
- `prepareSuggestionData` — Prepara la entrada de la función pura sin mutar documentos Mongoose: proyecta proveedores y productos, conserva el `barcode` ausente como `null` (ADR-037) y suma los pendientes por producto calculados aparte.
- `createPurchaseOrderSuggestionService` — Arma el servicio de sugerencias con los modelos inyectados y comprueba que estén las tres colecciones que necesita la consulta.
- `getSuggestions` — Lee catálogo activo, proveedores y pedidos `pending`, y delega el cálculo a la función pura; convierte sus errores de datos en fallos internos.

#### [`src/services/reportLowStockService.js`](../src/services/reportLowStockService.js)

- `internal` — Construye el error interno (500) con el que se informan inconsistencias del reporte, nunca una corrección silenciosa de los datos.
- `read` — Lee un campo de un documento Mongoose o de un objeto plano ya convertido.
- `cmp` — Compara dos valores para ordenar filas de menor a mayor.
- `safeInteger` — Valida un entero seguro leído del catálogo o de los pedidos pendientes.
- `safeBarcode` — ADR-037: ausencia/null se informa como null; los strings válidos se conservan.
- `parseQuery` — Verifica los parámetros internos del reporte y rechaza los filtros de fecha, que este reporte no admite.
- `readDocuments` — Lee documentos con el filtro y la proyección dados, en forma plana mediante `lean`. Un fallo de lectura nunca se transforma en una lista vacía.
- `productIdKey` — Extrae y valida el identificador de un producto del catálogo activo.
- `pendingIndex` — Convierte los pedidos pendientes en un índice por producto con su saldo, traduciendo cualquier fallo de la derivación a error interno.
- `createReportLowStockService` — Reporte de stock bajo. Consulta dos colecciones de forma independiente y solo lectura: el catálogo activo y los pedidos `pending`. No hay fotografía transaccional: una escritura concurrente puede hacer que ambas lecturas
- `getLowStockReport` — Filtra los productos con stock menor o igual al mínimo, ordena por faltante y devuelve solo la página pedida junto con el total de filas.

#### [`src/services/reportSalesService.js`](../src/services/reportSalesService.js)

- `internal` — Construye el error interno (500) para resultados de agregación inconsistentes.
- `safeInteger` — Valida que un valor proveniente de una agregación sea un entero no negativo.
- `parseQuery` — Verifica que el rango de fechas y la paginación internos sean utilizables.
- `buildPipeline` — Construye la agregación de ventas confirmadas del rango con cuatro facetas: resumen global, totales diarios, cantidad de días y días paginados.
- `createReportSalesService` — Reporte de ventas de solo lectura. La paginación afecta solo a `items`: `summary` y `total` se calculan sobre todas las ventas confirmadas del rango.
- `getSalesReport` — Ejecuta la agregación, comprueba que el resumen global coincida con la suma de los totales diarios y pagina solo las filas de días.

#### [`src/services/reportTopProductsService.js`](../src/services/reportTopProductsService.js)

- `internal` — Construye el error interno (500) para resultados de agregación inconsistentes.
- `safeInteger` — Valida que un valor proveniente de una agregación sea un entero no negativo.
- `safeBarcode` — ADR-037: los snapshots sin código llegan como null y se devuelven así.
- `parseQuery` — Interpreta los parámetros internos del ranking: exige un rango de fechas completo y acotado o su ausencia total, además de una paginación válida.
- `buildTopProductsPipeline` — Construye la agregación de solo lectura del ranking.
- `createReportTopProductsService` — Ranking histórico de productos vendidos. Solo lectura sobre `Sale`; la paginación afecta a `items`, mientras `total` se calcula sobre el mismo conjunto filtrado y agrupado, sin depender de la página solicitada.
- `getTopProductsReport` — Ejecuta la agregación, valida cada fila del ranking (incluido su código de barras) y devuelve la página pedida junto al total de productos agrupados.

#### [`src/services/saleCancellationService.js`](../src/services/saleCancellationService.js)

- `sessionize` — Vincula una consulta Mongoose a la sesión de la transacción cuando esta existe, para que la lectura vea el estado coherente con la escritura.
- `readField` — Lee un campo de un documento Mongoose mediante `get` o de un objeto plano, para tratar por igual documentos completos y resultados ya serializados.
- `toBody` — Convierte un documento de venta en un objeto JSON plano, sin métodos ni referencias internas del modelo, para usarlo como cuerpo de respuesta.
- `internal` — Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos históricos inválidos o resultados dudosos de la cancelación.
- `hasLabel` — Reconoce una etiqueta de error de MongoDB en `errorLabels` o mediante `hasErrorLabel`, para distinguir fallos dudosos de otros errores.
- `createSaleCancellationService` — Construye el servicio de cancelación con el modelo de ventas, el servicio de inventario y la conexión; valida esas dependencias antes de exponerlo.
- `normalizeIds` — Valida los ObjectId de la venta y del usuario y acumula los errores de campo antes de devolver los identificadores ya normalizados.
- `assertPermission` — Comprueba que el rol `admin` pueda actuar sobre cualquier venta y que un `seller` solo acceda a la suya, comparando ids en minúsculas.
- `readSale` — Busca una venta por id y, si se entrega una sesión, hace la lectura dentro de la transacción para decidir con datos frescos.
- `getById` — Devuelve una venta en formato de respuesta, validando ids y permisos del consultor antes de exponer el documento.
- `cancel` — Valida ids y motivo y ejecuta en una transacción la transición condicional de la venta a `cancelled` junto con la devolución de stock; los reintentos recalculan estado, permisos y deltas desde cero.
- `runInSession` — Relee la venta en la sesión, comprueba permisos y estado, deriva los deltas de los renglones históricos, marca la cancelación con condición optimista y aplica la devolución de inventario en la misma transacción.

#### [`src/services/saleConfirmationService.js`](../src/services/saleConfirmationService.js)

- `salesConfirmScope` — Compone el ámbito de idempotencia de cada vendedor para que la misma clave usada por usuarios distintos no colisione en el registro.
- `sleep` — Espera el tiempo indicado antes de volver a leer un registro de idempotencia cuya escritura concurrente aún no se observa.
- `internal` — Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos persistidos inválidos o fallos internos de la confirmación.
- `readField` — Lee un campo de un documento Mongoose mediante `get` o de un objeto plano, para usar el mismo acceso con modelos y con resultados ya serializados.
- `safeRevision` — Valida una revisión persistida: ausencia equivale a cero y se aceptan solo enteros seguros no negativos antes de compararla con la del token.
- `safePrice` — Comprueba que el precio persistido sea un importe entero en centavos antes de recalcular totales y de guardarlo en el snapshot histórico.
- `safeText` — Exige que un dato copiado al snapshot de la venta sea texto no vacío.
- `safeBarcode` — ADR-037: el snapshot histórico conserva `null` para productos sin código.
- `formatSaleNumber` — Compone el número de venta con prefijo `S-` y la secuencia acolchada a 12 dígitos.
- `hasLabel` — Reconoce una etiqueta de error de MongoDB tanto en `errorLabels` como en `hasErrorLabel`, para decidir si un fallo es transitorio o requiere reconciliación.
- `isIdempotencyDuplicateKeyError` — Determina si un error E11000 proviene del índice único de (scope, key) del registro de idempotencia y no de otro índice de la base.
- `createSaleConfirmationService` — Construye el servicio de confirmación con modelos, servicios y conexión; valida las dependencias indispensables antes de exponer `confirm`.
- `readRecord` — Busca el registro de idempotencia por ámbito y clave; con sesión adjunta la consulta participa en la transacción para ver escrituras de la propia operación o de intentos concurrentes ya confirmados.
- `resolveIdempotencyConflict` — Ante una clave ya insertada por otro intento, relee el registro con esperas crecientes hasta obtener el resultado guardado; exige que la carga sea la misma antes de devolverlo como respuesta repetida.
- `validateRevisionToken` — Solo se invoca en operaciones nuevas; el replay nunca interpreta el token.
- `confirm` — Valida carga y clave, devuelve el resultado previo cuando la operación ya se registró y, si es nueva, confirma dentro de una transacción: reserva la clave, relee productos, comprueba revisiones, asigna número, descuenta
- `runInSession` — Ejecuta dentro de la sesión recibida la reserva de la clave, la relectura y validación de productos contra el token, el cálculo de totales y stock, la numeración, el desstock y el guardado de la venta y su idempotencia.

#### [`src/services/saleListingService.js`](../src/services/saleListingService.js)

- `internal` — Crea un error HTTP 500 con código `INTERNAL_ERROR` para parámetros internos o resultados del listado que no son coherentes.
- `optional` — Prepara un campo opcional de la proyección pública: lo incluye cuando tiene valor (incluso `null`) y lo omite cuando llega como `undefined`.
- `listingFilter` — ADR-038: el listado sigue siendo general para admin; para seller se acota a su propia identidad, que siempre llega desde la sesión validada.
- `toPublicSale` — Reconstruye campo por campo la respuesta pública de una venta a partir del documento proyectado, sin filtrar campos técnicos ni la auditoría de `confirmation`, que solo sirve para uso interno.
- `readPage` — Resuelve la consulta del listado, usando `lean()` cuando el driver lo ofrece, y comprueba que el resultado sea una lista antes de seguir.
- `createSaleListingService` — Construye el servicio de listado de ventas y exige el modelo con el que se contabiliza y se consulta el historial.
- `list` — Cuenta las ventas visibles para el consultor, calcula la paginación y devuelve una página ordenada de más reciente a más antigua con su envelope.

#### [`src/services/salePreviewService.js`](../src/services/salePreviewService.js)

- `internal` — Crea un error HTTP 500 con código `INTERNAL_ERROR` para datos persistidos inválidos o dependencias del servicio no disponibles.
- `fieldOf` — Lee un campo del producto tanto de documentos Mongoose (mediante `get`) como de objetos planos, sin suponer que siempre es una instancia del modelo.
- `safeRevision` — Valida la revisión de precio o stock leída del producto: ausencia se toma como cero y cualquier otro valor debe ser entero seguro y no negativo.
- `safePrice` — Comprueba que el precio persistido sea un importe entero en centavos dentro del rango permitido antes de usarlo en el cálculo del preview.
- `safeStock` — Calcula las magnitudes de déficit del renglón y convierte un fallo del cálculo en error interno, sin exponer problemas de datos persistidos.
- `safeText` — Exige que un dato del producto sea texto no vacío antes de mostrarlo.
- `safeBarcode` — ADR-037: ausencia y null son "sin código"; los strings conservan safeText.
- `createSalePreviewService` — Construye el servicio de preview con sus dependencias; `now` permite inyectar el reloj para emitir el token con una fecha controlada.
- `preview` — Consulta los productos vigentes, recalcula importes y déficit y devuelve el detalle a mostrar con un token firmado de esa revisión; no crea ni modifica ventas, contadores, registros de idempotencia ni inventario.

#### [`src/services/sellerDashboardService.js`](../src/services/sellerDashboardService.js)

- `internal` — Construye el error interno (500) para datos de identidad o agregación inválidos.
- `sellerObjectId` — ADR-038: `find()` castea strings a ObjectId por el esquema, pero una agregación recibe el filtro crudo. Sin esta conversión `$match` compara un string contra BSON ObjectId y no devuelve ninguna venta.
- `localParts` — Descompone un instante en componentes de fecha y hora del formateador del negocio, descartando los separadores literales.
- `startOfBusinessDay` — Calcula el inicio del día local del negocio para un instante dado, usando el desplazamiento horario que se deriva de los componentes de `Intl`.
- `resolveArgentinaDay` — Devuelve `[from, to)` para el día actual del negocio. El offset se deriva de Intl en lugar de fijarse a mano; se usa el mediodía del día siguiente para calcular `to` y no depender de cuánto dure un cambio de horario.
- `nonNegativeInteger` — Verifica que un valor agregado del Dashboard sea un entero no negativo.
- `readSummary` — Interpreta la faceta `summary` del Dashboard: sin ventas devuelve ceros y con una sola fila valida sus importes.
- `createSellerDashboardService` — Arma el servicio del Dashboard con el modelo de ventas inyectado, verificando que pueda ejecutar agregaciones.
- `mine` — Obtiene el resumen del día del negocio para el vendedor autenticado y sus ventas más recientes, devueltas en formato público.

#### [`src/services/session.service.js`](../src/services/session.service.js)

- `createSessionService` — Compone el servicio de sesiones con el modelo inyectado.
- `create` — Guarda una sesión nueva con su identificador y su vencimiento.
- `findByJti` — Busca una sesión utilizable por su identificador, sin ejecutarla todavía.
- `revoke` — Marca como revocada una sesión que todavía siga abierta.
- `revokeAllForUser` — Marca como revocadas todas las sesiones abiertas de un usuario.

#### [`src/services/supplier.service.js`](../src/services/supplier.service.js)

- `assertObjectId` — Comprueba que el identificador tenga formato de ObjectId de 24 caracteres hexadecimales.
- `translateDuplicate` — Convierte la violación del índice único de CUIT en un conflicto por ese campo.
- `toUpdate` — Convierte los cambios validados en un update atómico de un documento.
- `createSupplierService` — Crea el servicio de proveedores sobre el modelo inyectado.
- `create` — Inserta un proveedor nuevo y convierte un CUIT repetido en conflicto.
- `getById` — Busca un proveedor por identificador, validando antes su formato.
- `update` — Modifica los campos de un proveedor existente tras validar su identificador.
- `setStatus` — Activa o desactiva un proveedor existente, comprobando primero que esté presente.
- `list` — Lista proveedores paginados con filtros por estado y por razón social o CUIT.

#### [`src/services/token.service.js`](../src/services/token.service.js)

- `createTokenService` — Compone el servicio de credenciales con la clave de firma inyectada.
- `requireSecret` — Comprueba que la configuración de autenticación esté completa antes de firmar.
- `issueToken` — Genera una credencial de sesión con identificador único y vencimiento.
- `verifyToken` — Comprueba firma, algoritmo y vencimiento de una credencial recibida.

#### [`src/services/user.service.js`](../src/services/user.service.js)

- `isDuplicateKeyError` — Reconoce el error de clave duplicada que devuelve la base de datos.
- `isMissingIdError` — Reconoce el error de identificador con formato inválido.
- `createUserService` — Compone el servicio de usuarios con modelos, sesiones y conexión inyectados.
- `ensureControlDocument` — Asegura que exista el documento de control antes de tocar administradores.
- `writeControl` — Incrementa la revisión de control dentro de la transacción recibida.
- `assertActiveAdminRemains` — Cuenta los administradores activos y rechaza la operación si no queda ninguno.
- `findOr404` — Busca un usuario por identificador y convierte las ausencias en 404.
- `list` — Devuelve una página de usuarios ordenada por creación más reciente.
- `getById` — Devuelve un usuario concreto en su forma pública.
- `create` — Registra un usuario nuevo guardando la clave derivada en lugar del texto plano.
- `update` — Aplica cambios a un usuario y controla las reglas de integridad administrativa.
- `setStatus` — Activa o desactiva un usuario verificando que siga quedando un administrador.
- `resetPassword` — Reemplaza la clave de un usuario y cierra sus sesiones abiertas.

### Documentación OpenAPI (`src/docs/`)

#### [`src/docs/openapi.js`](../src/docs/openapi.js)

- `errorContent` — Arma el contenido de una respuesta de error de OpenAPI con el esquema `ErrorResponse` y un ejemplo con código, mensaje y `details` vacío.
- `responses` — Selecciona las respuestas reutilizables indicadas y las devuelve como un objeto indexado por código HTTP, listo para expandir en una operación.
- `jsonBody` — Construye un cuerpo de solicitud JSON obligatorio que referencia un schema de `components.schemas` y muestra un ejemplo concreto.
- `errorContentDetailed` — Igual que `errorContent`, pero permite incluir un arreglo de `details` en el ejemplo para documentar errores con campos específicos.
- `catalogIdParam` — Genera el parámetro de ruta `id` de un catálogo con su descripción y un ObjectId de ejemplo, para reutilizarlo en distintas operaciones.
- `catalogOk` — Crea una respuesta 200 con descripción libre y un schema referenciado para las operaciones de catálogos.
- `productListOk` — Crea una respuesta 200 de listado paginado de productos, con el schema `ProductList` y ejemplos predefinidos de página vacía.
- `productOk` — Crea una respuesta 200 de un único producto, con el schema `Product` y ejemplos de las modalidades calculada, manual y sin código de barras.

#### [`src/docs/swagger.js`](../src/docs/swagger.js)

- `sendOpenApiJson` — Devuelve la especificación OpenAPI completa como JSON para que la interfaz de Swagger o un cliente externo pueda descargarla.

### Controladores (`src/controllers/`)

#### [`src/controllers/auth.controller.js`](../src/controllers/auth.controller.js)

- `cookieOptions` — Define los atributos de las cookies de sesión y CSRF según el entorno.
- `clearingOptions` — Prepara las opciones para borrar una cookie conservando sus demás atributos.
- `createAuthController` — Construye el controlador de autenticación a partir del servicio y la configuración de cookies.
- `login` — Valida las credenciales del cuerpo, inicia la sesión y responde con el usuario.
- `logout` — Cierra la sesión del JWT recibido y elimina las cookies de autenticación.
- `me` — Devuelve el perfil del usuario autenticado consultado por su identificador.
- `updateMe` — Valida los cambios enviados para el perfil y actualiza al usuario autenticado.
- `changePassword` — Cambia la contraseña del usuario autenticado y descarta sus cookies de acceso.

#### [`src/controllers/businessSettings.controller.js`](../src/controllers/businessSettings.controller.js)

- `createBusinessSettingsController` — Construye el controlador de configuración del negocio usando su servicio.
- `get` — Responde con la configuración vigente del negocio, sin usar parámetros de la request.
- `update` — Valida el parche del cuerpo y lo aplica a la configuración del negocio.

#### [`src/controllers/category.controller.js`](../src/controllers/category.controller.js)

- `createCategoryController` — Construye el controlador de categorías apoyado en el servicio de catálogo.
- `create` — Valida los datos del cuerpo y crea una categoría nueva en el catálogo.
- `list` — Valida los filtros de `req.query` y responde con el listado de categorías.
- `getById` — Consulta una categoría por el identificador de la URL y responde con ella.
- `update` — Valida el parche del cuerpo y lo aplica a la categoría indicada en la URL.
- `setStatus` — Valida el estado del cuerpo y activa o desactiva la categoría indicada en la URL.

#### [`src/controllers/health.controller.js`](../src/controllers/health.controller.js)

- `getHealth` — Informa del estado de la API ante una request de verificación de salud.

#### [`src/controllers/inventory.controller.js`](../src/controllers/inventory.controller.js)

- `createInventoryController` — Arma el controlador de inventario sobre el servicio de movimientos y consultas de stock.
- `registerEntry` — Registra una entrada de stock usando la clave de idempotencia de la cabecera y los datos del cuerpo.
- `registerAdjustment` — Registra un ajuste de stock con la clave de idempotencia de la cabecera y el usuario autenticado.
- `getStock` — Valida los filtros de `req.query` y consulta el stock resultante.
- `listMovements` — Valida los filtros de `req.query` y responde con el historial de movimientos.

#### [`src/controllers/product.controller.js`](../src/controllers/product.controller.js)

- `createProductController` — Construye el controlador de productos a partir del servicio de catálogo.
- `create` — Crea un producto pasando el cuerpo de la request directamente al servicio.
- `list` — Valida los filtros de listado de `req.query` y responde con los productos que cumplen.
- `search` — Valida los parámetros de búsqueda de texto de `req.query` y responde con las coincidencias.
- `searchByBarcode` — Valida el barcode de `req.query` y devuelve los productos que coinciden con ese código.
- `getByBarcode` — Busca un producto por el código de barras indicado en la URL.
- `getById` — Consulta un producto por el identificador indicado en la URL.
- `update` — Aplica al producto de la URL los cambios recibidos en el cuerpo.
- `setStatus` — Cambia el estado del producto indicado en la URL según el cuerpo de la request.

#### [`src/controllers/purchaseOrder.controller.js`](../src/controllers/purchaseOrder.controller.js)

- `createPurchaseOrderController` — Construye los manejadores HTTP de órdenes de compra con los servicios inyectados.
- `getSuggestions` — Traduce una consulta sin parámetros en la lista de sugerencias de compra.
- `create` — Valida el cuerpo de una orden nueva, la crea para el usuario de la sesión y responde con la orden creada y estado 201.
- `list` — Valida los filtros de la query, obtiene las órdenes que coinciden y las devuelve como JSON.
- `getById` — Valida el identificador de la ruta y responde con la orden encontrada.
- `update` — Valida el id de la ruta y el cuerpo de cambios, actualiza la orden en nombre del usuario y responde con el resultado.
- `confirm` — Valida el id de la ruta, confirma la orden indicada y responde con ella.
- `receive` — Valida id, cabecera de idempotencia y cuerpo de recepción; registra la recepción y responde con la orden resultante y estado 201.
- `close` — Valida el id de la ruta y el cuerpo de cierre, cierra la orden y responde con el resultado.
- `cancel` — Valida el id de la ruta y el motivo de cancelación, anula la orden y responde con la orden cancelada.

#### [`src/controllers/report.controller.js`](../src/controllers/report.controller.js)

- `createReportController` — Construye los manejadores HTTP de informes con los servicios inyectados.
- `getSalesReport` — Valida los filtros de la query, calcula el informe de ventas y lo responde como JSON.
- `getTopProductsReport` — Valida los filtros de la query, calcula el ranking de productos y lo responde como JSON.
- `getLowStockReport` — Valida los filtros de la query, calcula el listado de productos con poco stock y lo responde como JSON.

#### [`src/controllers/sale.controller.js`](../src/controllers/sale.controller.js)

- `createSaleController` — Construye los manejadores HTTP de ventas con los servicios inyectados.
- `list` — Valida filtros y paginación de la query, obtiene el listado según la sesión y lo responde con estado 200.
- `mine` — Rechaza cualquier filtro de query y responde con el panel del vendedor identificado por la sesión, con estado 200.
- `preview` — Valida el body de una venta, calcula una simulación sin persistirla y responde con el preview y estado 200.
- `confirm` — Valida la cabecera de idempotencia, el body y el `revisionToken`; confirma la venta y responde con el estado y el cuerpo que indicó el servicio.
- `getById` — Pide al servicio el detalle de la venta de la ruta aplicando permisos de la sesión y responde con la venta y estado 200.
- `cancel` — Valida el motivo del body, cancela la venta de la ruta y responde con la venta cancelada y estado 200.

#### [`src/controllers/supplier.controller.js`](../src/controllers/supplier.controller.js)

- `createSupplierController` — Construye los manejadores HTTP de proveedores con el servicio inyectado.
- `create` — Valida el cuerpo, crea el proveedor y responde con el proveedor creado y estado 201.
- `list` — Valida los filtros de catálogo de la query, obtiene los proveedores y los responde con estado 200.
- `getById` — Obtiene el proveedor indicado en la ruta y lo responde con estado 200.
- `update` — Valida los cambios del body, actualiza el proveedor de la ruta y responde con el resultado y estado 200.
- `setStatus` — Valida el estado del body, aplica la activación o desactivación al proveedor de la ruta y responde con el resultado y estado 200.

#### [`src/controllers/ticket.controller.js`](../src/controllers/ticket.controller.js)

- `error` — Descarta el evento sin escribirlo en ningún destino, como logger por defecto.
- `safeInternalError` — Registra la categoría del fallo sin exponer mensajes ni datos del snapshot y construye el error genérico que verá el middleware global.
- `failureCategory` — Clasifica un fallo de generación en una categoría acotada, sin propagar mensajes de librerías al cliente.
- `toPdfBuffer` — Convierte la salida del renderizador en un Buffer y comprueba que tenga la cabecera de un PDF antes de enviarlo.
- `safeFilename` — Construye el nombre de descarga a partir del número de venta, o usa un nombre seguro por defecto si el valor no es apto para una cabecera HTTP.
- `createTicketController` — Construye el manejador HTTP que devuelve el ticket de una venta como PDF.
- `getTicket` — Valida el id de la ruta, obtiene la venta autorizada y responde con el PDF en línea y estado 200; cualquier fallo posterior se convierte en 500 genérico.

#### [`src/controllers/user.controller.js`](../src/controllers/user.controller.js)

- `createUserController` — Construye los manejadores HTTP de usuarios con el servicio inyectado.
- `create` — Valida el cuerpo, crea el usuario y responde con el usuario creado y estado 201.
- `list` — Valida paginación y filtros de la query, obtiene los usuarios y los responde con estado 200.
- `getById` — Obtiene el usuario indicado en la ruta y lo responde con estado 200.
- `update` — Valida los cambios del body, actualiza el usuario de la ruta y responde con el resultado y estado 200.
- `resetPassword` — Valida la nueva contraseña del body, la aplica al usuario de la ruta y responde con el usuario y estado 200.
- `setStatus` — Valida el estado del body, activa o desactiva al usuario de la ruta y responde con el usuario resultante y estado 200.

### Rutas (`src/routes/`)

#### [`src/routes/auth.routes.js`](../src/routes/auth.routes.js)

- `createAuthRouter` — Arma el router de autenticación con login, cierre de sesión y perfil.

#### [`src/routes/businessSettings.routes.js`](../src/routes/businessSettings.routes.js)

- `createBusinessSettingsRouter` — Configura las rutas del documento único de configuración del negocio.

#### [`src/routes/category.routes.js`](../src/routes/category.routes.js)

- `createCategoryRouter` — Registra los endpoints de categorías para administradores y vendedores.

#### [`src/routes/health.routes.js`](../src/routes/health.routes.js)

- Sin funciones con nombre.


#### [`src/routes/inventory.routes.js`](../src/routes/inventory.routes.js)

- `createInventoryRouter` — Define las rutas de inventario para administradores y vendedores.

#### [`src/routes/product.routes.js`](../src/routes/product.routes.js)

- `createProductRouter` — Expone los endpoints del catálogo para administradores y vendedores.

#### [`src/routes/purchaseOrder.routes.js`](../src/routes/purchaseOrder.routes.js)

- `createPurchaseOrderRouter` — Nueve endpoints HTTP autorizados hasta P6. Las consultas también son admin-only (03:33-36) y no registran CSRF; las mutaciones sí (ADR-001).

#### [`src/routes/report.routes.js`](../src/routes/report.routes.js)

- `createReportRouter` — Los reportes son exclusivos de admin (01:15, 03:40-42). La protección se aplica al router completo para que futuras rutas de 09 la hereden. Los GET están exentos de CSRF (ADR-001); registran `/sales` (I1), `/top-products`

#### [`src/routes/sale.routes.js`](../src/routes/sale.routes.js)

- `createSaleRouter` — I3 expone `POST /api/sales/preview`; I4 agrega `POST /api/sales`.

#### [`src/routes/supplier.routes.js`](../src/routes/supplier.routes.js)

- `createSupplierRouter` — Configura los endpoints de proveedores para administradores y vendedores.

#### [`src/routes/user.routes.js`](../src/routes/user.routes.js)

- `createUserRouter` — Arma los endpoints de gestión de usuarios, restringidos al administrador.

### Arranque y adaptadores

#### [`api/index.js`](../api/index.js)

- `fetch` — Atiende una invocación serverless reutilizando la app de Express cacheada.
