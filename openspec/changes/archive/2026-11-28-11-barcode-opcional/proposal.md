# Propuesta: Código de barras opcional en productos

## Por qué

ADR-030 fijó `barcode` como string obligatorio con índice único global. Ese contrato impide registrar artículos sin código (panadería, frutas, verduras, artesanías). El requisito nuevo es que el código sea opcional, con `null` como representación de ausencia, sin generar códigos ficticios y sin perder la unicidad ni la búsqueda exacta de los códigos que sí existen.

La revisión obligatoria mostró que no es un cambio Solo de formulario:

- `Product.barcode` es `required: true` y `barcodeNormalized` usa un índice único global: MongoDB permite un solo documento sin la clave.
- Los validadores de alta y PATCH rechazan `null`, ausencia y cadena vacía.
- Los snapshots de `Sale.items` y los reportes `/top-products` y `/low-stock` exigen `barcode` string; vender un producto sin código produciría un `500` si no se ajustan esas lecturas.
- El frontend exige el campo en el formulario y muestra `null` literalmente en listing/POS si no se normaliza la presentación.

## Qué cambia

- Alta y edición de productos aceptan `barcode` ausente o `null` como "sin código"; la cadena vacía y los tipos inválidos siguen rechazándose con `400 VALIDATION_ERROR`.
- Se mantiene la normalización `trim → NFKC → mayúsculas`, el formato `^[A-Z0-9_-]{1,64}$` y la colisión `409 CONFLICT` solo cuando se informa código.
- La clave interna `barcodeNormalized` pasa a ser `null` cuando no hay código y su índice único pasa a ser parcial con `partialFilterExpression: { barcodeNormalized: { $type: 'string' } }`.
- La ausencia se representa como `null` en respuestas, snapshots y reportes; el `ObjectId` del producto sigue siendo la única identidad, sin códigos generados.
- PATCH conserva el código si se omite, lo agrega si se informa y lo quita con `null`, con `expectedVersion` vigente y una sola incrementación de `version`.
- El POS sigue encontrando productos sin código por nombre y los agrega al carrito por `id`; `GET /api/products/barcode/:code` continúa siendo exacto para los productos con código.
- Se documenta el cambio de contrato en OpenAPI, README, base de datos y registro de decisiones, y se propone el ADR-037 que supera parcialmente ADR-030.
- Se entrega un script de migración de índice **explícito, no destructivo y con dry-run por omisión**; no modifica documentos ni se ejecuta automáticamente.

## Fuera de alcance

- No cambian modalidades de precio, cálculos, nombre, categoría, descripción, stock, mínimo, proveedor principal, reglas de inventario, pagos, tickets, Vercel ni el diseño general del frontend.
- No se crean códigos automáticos, no se reasignan referencias históricas y no se modifican bases históricas ni `minimarket_entrega_test`.
- No se ejecuta `syncIndexes`, `dropIndex` automático ni borrado de colecciones desde la aplicación.

## Impacto

- Capacidades OpenSpec afectadas: `productos-precios` (contrato de barcode) y, por compatibilidad de lectura, `ventas-cancelaciones` y `reportes`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y ADR-030 de `reference/07-registro-de-decisiones.md`.
- Dependencia previa: módulo `04-productos` implementado y verificado; `07-tickets` conserva su estado y no se cierra con este cambio.
- Estado: **pendiente de implementar**. No archivar ni actualizar `openspec/specs/` hasta aplicar y verificar.
