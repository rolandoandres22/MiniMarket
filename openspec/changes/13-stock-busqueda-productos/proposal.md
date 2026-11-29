# Proposal: Stock con búsqueda de productos

## Why

La pantalla de Inventario obliga al usuario a elegir un producto de un `select` cargado con `productService.list({ limit: 100 })`, por lo que el catálogo queda truncado silenciosamente en 100 artículos y no hay búsqueda por nombre ni por código. El POS ya tiene debounce y búsqueda por nombre/código exacto, pero su coincidencia parcial de código escanea 100 productos activos en el navegador: no es reutilizable para Stock porque ocultaría productos más allá del tope y excluiría inactivos, que sí pueden recibir movimientos de inventario.

La ficha `modules/05-inventario.md` fija que las existencias solo se modifican con movimientos auditables e idempotentes; este cambio no altera esa regla ni sus cantidades, motivos, permisos ni historial. Depende de las decisiones ya aprobadas en `reference/01-requisitos.md` (movimientos de inventario) y `reference/07-registro-de-decisiones.md` ADR-030/034/037 (barcode y búsqueda), y respeta los contratos de `productos-precios` e `inventario-movimientos`.

## What Changes

- Renombrar solo las cadenas visibles «Inventario» → «Stock» en el menú lateral y en el título de la página. **No** se renombran `#/inventory`, `/api/inventory`, archivos, modelos, servicios ni el tag OpenAPI `Inventario`.
- Reemplazar el `select` de productos de los formularios de entrada y ajuste por un único input de búsqueda con debounce de ~300 ms, resultados seleccionables, estados de carga/sin resultados/error, protección contra respuestas obsoletas y un control «Cargar más» para alcanzar páginas posteriores sin tope silencioso de 20 ni 100 productos.
- Mostrar en cada resultado `name`, `barcode` o «Sin código», y `stock`; la selección usa el `id` interno (`ObjectId`) del producto, se puede cambiar y se limpia al escribir una consulta nueva.
- Impedir registrar entradas o ajustes mientras no haya un producto válido seleccionado; conservar cantidad, motivo, `Idempotency-Key` y reglas de stock actuales.
- Agregar una operación HTTP **aditiva** `GET /api/products/search/barcode?barcode=...` para búsqueda parcial por código en servidor, con normalización ADR-030, regex escapada, paginación ADR-034 y sin escanear el catálogo en el cliente. No se modifica `/api/products/search?q=` ni `/api/products/barcode/:code`.
- Publicar la nueva operación en OpenAPI, README y el registro de decisiones; agregar pruebas unitarias/focales y de regresión. No es un **BREAKING CHANGE**.

## Capabilities

### New Capabilities

- Ninguna. Se reutilizan las capacidades existentes para no duplicar contratos.

### Modified Capabilities

- `productos-precios`: se agrega la búsqueda parcial por `barcodeNormalized` como operación nueva y aditiva; `q` sigue siendo exclusivamente por nombre y la búsqueda exacta por código no cambia.
- `inventario-movimientos`: se agrega el requisito observable de selección explícita del producto en la pantalla de Stock antes de registrar un movimiento, sin modificar reglas de stock, idempotencia ni permisos.

## Impact

- **Frontend:** `frontend/js/components/layout.js`, `frontend/js/pages/inventory.js`, un componente nuevo de búsqueda y estilos mínimos en `frontend/css/pages.css`. El POS no se modifica.
- **Backend:** `src/validators/productListing.validator.js`, `src/controllers/product.controller.js`, `src/services/productService.js`, `src/routes/product.routes.js` y `src/docs/openapi.js` (+1 path, +1 operación; el tag `Inventario` se conserva). Sin migrations ni escrituras nuevas.
- **Pruebas:** nuevas suites de UI con DOM falso y de validación/filtro del endpoint; actualización de conteos de OpenAPI y regresión completa.
- **Dependencias:** ninguna nueva. No se cambia `.env.example`, Vercel, ventas, tickets, reportes, precios ni bases de datos.
