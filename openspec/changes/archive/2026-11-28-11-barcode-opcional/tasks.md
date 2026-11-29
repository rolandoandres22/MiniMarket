# Tareas: Código de barras opcional

## Análisis y decisiones

- [x] Confirmar fuente de verdad ADR-030 y redactar ADR-037 en `reference/07-registro-de-decisiones.md`, indicando que solo se supera la obligatoriedad y la unicidad global.
- [x] Actualizar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md` con la representación `null` y la unicidad condicional, sin alterar otras reglas.
- [x] Revisar que no exista trabajo ajeno sobrescrito: conservar los cambios ya presentes en `src/services/productService.js` y en la rama `feat/frontend-vercel`.

## Implementación de código

- [x] `src/models/product.model.js`: `barcode` anulable con `default: null`, `barcodeNormalized` anulable, hook de derivación e índice único parcial con nombre explícito.
- [x] `src/validators/product.validator.js`: ausencia/`null` válidos, cadena vacía y tipos inválidos rechazados; conservar formato y normalización para códigos informados.
- [x] `src/services/productService.js`: alta sin código, PATCH agregar/quitar/conservar, no-op por equivalencia, comparación de `barcodeNormalized` y colisiones 409 sin tocar otras validaciones.
- [x] `src/services/salePreviewService.js` y `src/services/saleConfirmationService.js`: aceptar ausencia/`null` en el snapshot sin relajar otros campos.
- [x] `src/models/sale.model.js`: `Sale.items.barcode` anulable con formato conservado para strings históricos.
- [x] `src/services/reportLowStockService.js` y `src/services/reportTopProductsService.js`: devolver `null` en lugar de rechazar el producto.

## Contrato y frontend

- [x] `src/docs/openapi.js`: códigos anulables y no requeridos en altas; conservar `pattern`/`minLength` cuando sea string; actualizar ejemplos, snapshots, sugerencias y reportes.
- [x] `frontend/js/pages/products.js`: campo opcional, envío de `null` cuando esté vacío y conservación al editar; no modificar otros campos ni el select de modalidad.
- [x] `frontend/js/pages/pos.js`: mostrar "Sin código" cuando corresponda; mantener búsqueda por nombre y alta al carrito por `id`.

## Migración documentada (sin ejecutar sobre bases reales)

- [x] Crear `scripts/migrateBarcodeIndex.js` con dry-run por omisión, URI y confirmación explícitas, rechazo de bases de prueba/históricas, `autoIndex: false` y comprobaciones de índices/duplicados/coherencia.
- [x] Aplicar solo de forma explícita: crear índice parcial, verificarlo y luego eliminar el índice global por nombre exacto; sin escritura de documentos ni `syncIndexes`. (Ruta implementada y no ejecutada sobre bases reales.)
- [x] Documentar en la guía de base de datos los comandos, comprobaciones previas, estado pendiente y reversión manual.
- [x] Actualizar README con el nuevo contrato, el estado de la migración y la nota de que no se ejecutó sobre bases reales.

## Pruebas automatizadas

- [x] Alta sin código y con `null`, con respuesta `barcode: null`.
- [x] Múltiples productos sin código conviven con el índice parcial.
- [x] Alta con código válido conserva normalización y formato.
- [x] Código duplicado responde `409` sin escrituras.
- [x] PATCH agrega código y PATCH quita código con `expectedVersion`.
- [x] Búsqueda por nombre incluye productos sin código y búsqueda exacta por código sigue funcionando.
- [x] Venta/POS de producto sin código con snapshot `barcode: null`.
- [x] Todas las demás validaciones de producto permanecen (nombre, categoría, precios, stock, proveedores, versión).

## Evidencia y cierre

- [x] Ejecutar suites focales de producto, OpenAPI, ventas, reportes y frontend; registrar comandos y resultados reales.
- [x] Ejecutar `npm test` completo; no afirmar aprobación sin resultado real.
- [x] Verificar que el diff no toca precios, inventario, tickets, Vercel ni bases históricas.
- [x] Solo después de verificar: marcar tareas, ejecutar el flujo de verificación disponible y archivar el change para sincronizar `openspec/specs/`.
