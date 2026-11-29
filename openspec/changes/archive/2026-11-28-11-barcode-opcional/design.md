# Diseño: Código de barras opcional

## Decisión general

Mantener ADR-030 para **toda cadena informada** (normalización, formato, unicidad, colisión 409 y búsqueda exacta) y registrar ADR-037 para el caso "sin código": ausencia equivalente a `null`, índice único parcial y snapshots/reportes anulables. No se inventa un código centinela ni se usa el `ObjectId` como barcode.

## Modelo e índice

- `barcode`: `String`, `default: null`, sin `required`, con el mismo `set: normalizeBarcode` y validador que permite `null` o string válida. Cadena vacía tras normalizar sigue siendo inválida.
- `barcodeNormalized`: `String`, `default: null`; hook `pre('validate')` deriva el valor normalizado solo si `barcode` es string y fija `null` en caso contrario. Se mantiene oculto en `toJSON`.
- Índice: reemplazar `productSchema.index({ barcodeNormalized: 1 }, { unique: true })` por un índice único parcial con `partialFilterExpression: { barcodeNormalized: { $type: 'string' } }` y nombre explícito. Así, la unicidad alcanza a activos e inactivos con código, y cualquier cantidad de documentos con `barcodeNormalized: null` o campo ausente queda fuera del índice.
- MongoDB no reemplaza un índice por cambiar la definición del esquema: en bases existentes el índice global viejo debe migrarse con el script explícito. `autoIndex` de la aplicación puede crear el índice nuevo, pero **no** elimina el viejo; por eso la migración es obligatoria antes de crear varios productos sin código en una base que ya tenga el índice global.

## Validadores y servicios

- `validateBarcode(value, details)`: `undefined` o `null` devuelven `null` sin detalle; string se normaliza y valida con `BARCODE_PATTERN`; otros tipos y cadena vacía producen detalle `barcode`.
- `validateCreateProduct`: `barcode` deja de estar en la lista implícita de obligatorios; si falta, se persiste `null`. El resto de altas y la coordinación transaccional Category → Product quedan intactas.
- `validateCommercialPatch`: PATCH omitido conserva el valor persistido; `barcode: null` limpia y fija `barcodeNormalized: null`; `barcode: '  abc  '` agrega o actualiza con el valor canónico. El servicio compara contra el estado persistido para no-op y mantiene `expectedVersion`, `version`, `updatedAt` y control de colisiones E11000 → 409.
- `getByBarcode` mantiene validación estricta del parámetro: no se puede buscar "sin código" por barcode; esos productos se encuentran por `/search` o listado.

## Compatibilidad con ventas, tickets y reportes

Los cambios son de lectura/formato, no de reglas comerciales:

- `salePreviewService` y `saleConfirmationService` aceptan `barcode: null` o campo ausente en el producto y escriben `barcode: null` en el snapshot; siguen rechazando tipos inesperados con el sobre de ADR-008.
- `Sale.items.barcode` pasa a anulable por defecto, sin `required`, conservando la validate de formato para los strings históricos. Los tickets ya imprimen nombre, cantidades e importes; el barcode no es parte de la geometría ni de la facturación.
- `reportLowStockService` y `reportTopProductsService` aceptan `null`/ausente y lo devuelven como `null`; no cambian filtros, orden, fórmula `shortage` ni agregaciones de importes.
- OpenAPI declara `nullable: true` en barcode de entrada, respuesta de Producto, item de venta, preview, sugerencias de pedido y reportes; retira `barcode` de los `required` de altas. Se conserva `pattern` y `minLength` cuando el valor es string.

## Frontend

- `frontend/js/pages/products.js`: el campo deja de ser obligatorio; el payload envía `null` cuando está vacío. En edición, vaciar el campo elimina el código. No se tocan los selects de modalidad ni ningún otro campo.
- `frontend/js/pages/pos.js`: la búsqueda por nombre/listado ya funciona sin barcode; se ajusta solo el texto de resultados y del carrito para mostrar "Sin código" en vez de `null`/vacío. `addProduct` sigue usando `product.id` (ObjectId), por lo que no depende del código.

## Migración explícita de índice

Script nuevo `scripts/migrateBarcodeIndex.js` con estas garantías:

1. Lee la URI solo de entorno, exige nombre de base único en la ruta y confirmación exacta del nombre de base; rechaza `minimarket_entrega_test`, bases `test`/`entrega`/`historico`/`backup` y cualquier destino no confirmado.
2. Conecta con `autoIndex: false`; nunca usa `syncIndexes`, `dropDatabase` ni `dropIndex('*')`.
3. Dry-run por omisión; solo escribe con confirmación explícita de apply.
4. Comprobaciones previas: índice global actual, índice parcial objetivo, duplicados de `barcodeNormalized` string, cadenas vacías, y coherencia entre `barcode` y `barcodeNormalized`. Ante cualquier anomalía se detiene sin escribir.
5. Si procede: crea el índice parcial, lo verifica, y solo entonces elimina el índice global viejo por nombre exacto; vuelve a verificar el estado final. No modifica documentos: los documentos sin código siguen sin código y la API los serializa como `null`.
6. La reversión es manual y documentada: puede recrearse el índice global solo si hay como máximo un documento sin código. No se automatiza para evitar una migración destructiva involuntaria.

## Errores y seguridad

- Sin `422`; `400 VALIDATION_ERROR` con `details`, `401`/`403` por sesión/rol, `404` en búsqueda inexistente y `409` por versión obsoleta o colisión, con el sobre de ADR-008.
- No se registran tokens, cookies ni credenciales en logs; la salida del script de migración nunca imprime la URI.
- No se altera autenticación, CSRF, rate limit, Helmet ni configuración de Vercel.

## Verificación

- Pruebas nuevas: alta sin código, varias altas sin código, alta con código válido, duplicado rechazado, agregar código, quitar código, búsqueda por nombre, venta desde POS, búsqueda exacta y conservación de otras validaciones.
- Regresión: suites de productos (modelo, validadores, servicios y rutas), `productOpenApi`, preview/confirmación de ventas, reportes, POS frontend y `npm test` completo.
- No se ejecuta la migración sobre ninguna base real en este cambio: queda como paso operativo documentado y pendiente.
