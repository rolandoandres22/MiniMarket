# Tasks

## 1. Contrato HTTP aditivo de búsqueda por código

- [x] 1.1 Agregar `validateProductBarcodeSearch` en `src/validators/productListing.validator.js`: reutiliza filtros base, exige `barcode` normalizado `trim → NFKC → toUpperCase` de 1..64 caracteres `^[A-Z0-9_-]{1,64}$`, rechaza `q`, parámetros repetidos y desconocidos con `400 VALIDATION_ERROR`; verificar con nuevas aserciones en `tests/unit/productListingValidation.test.js` (o la suite equivalente) que `barcode= ab-1 ` se normaliza y que `q`, vacío, acento y 65 caracteres fallan sin consultar.
- [x] 1.2 Extender `buildProductFilter` y agregar `searchByBarcode` en `src/services/productService.js`, usando `barcodeNormalized: { $regex: '^' + escapeRegex(barcode) }` y reutilizando `queryProducts`; verificar con `tests/unit/productQuery.test.js` que el prefijo se escapa, se ancla, se respeta `isActive`, se devuelve el envelope completo y no hay escrituras ni `limit` oculto de 100.
- [x] 1.3 Agregar `searchByBarcode` al controlador y registrar `GET /api/products/search/barcode` en `src/routes/product.routes.js` antes de `/barcode/:code` y `/:id`; verificar con `tests/unit/productRoutes.test.js` que la ruta nueva no es capturada por `/:id` y que `/search?q=`, `/barcode/ABC` y `/:id` siguen resolviendo igual.
- [x] 1.4 Cubrir seguridad y paginación con `supertest`: sesión de seller sin CSRF responde `200`, anónimo `401`, rol ajeno `403`, 250 coincidencias con `page=2&limit=100` dan `total: 250`/`totalPages: 3` y sin campos técnicos; registrar el comando focal y el resultado real.

## 2. OpenAPI y documentación del contrato

- [x] 2.1 Publicar `/api/products/search/barcode` en `src/docs/openapi.js` con `operationId: searchProductsByBarcode`, parámetro `barcode` requerido, filtros repetidos del listado, respuestas `200/400/401/403/429/500` y descripción de prefijo normalizado; verificar con `tests/unit/openapiContracts.test.js` que pasa a 55 operaciones y 42 paths, sin `operationId` repetido y conservando el tag `Inventario`.
- [x] 2.2 Actualizar `README.md` y `reference/07-registro-de-decisiones.md` con la ruta aditiva, la relación con ADR-030/034/037 y el motivo del prefijo anclado; verificar con lectura dirigida y `git diff --check` que no se renombraron `/api/products/search`, `/barcode/:code`, `#/inventory` ni el tag Swagger.

## 3. Búsqueda y selección en la pantalla de Stock

- [x] 3.1 Crear un componente de búsqueda de productos reutilizable desde `frontend/js/pages/inventory.js`, con un solo input, debounce de 300 ms, contador de solicitud, estados carga/sin resultados/error, ejecución paralela de nombre, código exacto y código parcial, y «Cargar más» para páginas posteriores; verificar con una suite DOM falsa nueva que no se consulte con término vacío, que se usan las tres rutas existentes/aditivas sin `isActive: 'true'` y que «Cargar más» pide la página siguiente hasta agotar `totalPages`.
- [x] 3.2 Reemplazar `productSelect` y el `productService.list({ limit: 100 })` inicial en `frontend/js/pages/inventory.js`; mostrar nombre, «Sin código» o barcode y stock; conservar la guarda de `mutate()` y enviar `productId` con el `id` interno del objeto seleccionado; verificar que la carga inicial ya no llama a `/products` y que entrada/ajuste no envían solicitud sin selección.
- [x] 3.3 Limpiar la selección al escribir, deshabilitar ambos botones, vaciar stock/movimientos y recargarlos recién al elegir un resultado; verificar con pruebas DOM que un cambio de selección usa el segundo `id` y que una respuesta tardía de una búsqueda anterior no sobrescribe la más reciente.
- [x] 3.4 Cubrir `Lácteos` con `lact`, código exacto `AB-100`, producto con `barcode: null` encontrado por nombre, producto inactivo, 250 coincidencias accedidas con «Cargar más» sin escaneo local ni tope de 20/100, sin resultados y error de red; verificar que cada caso produce el estado y los datos esperados en la suite frontend.
- [x] 3.5 Cambiar solo el label de `NAV_ITEMS` en `frontend/js/components/layout.js` y el título de `section()` a «Stock»; verificar que `path: '/inventory'` y los cuatro endpoints `/api/inventory` permanecen intactos.
- [x] 3.6 Agregar estilos mínimos en `frontend/css/pages.css` para la lista/resultados seleccionables sin alterar el diseño general; verificar que las clases nuevas se usan en el componente y que no se modifican reglas del POS.

## 4. Regresión, evidencia y cierre del change

- [x] 4.1 Ejecutar juntas las suites focales de validación/consulta/rutas de productos, contratos OpenAPI y frontend de Stock con `node --test --test-concurrency=1 ...`; registrar comando exacto, totales y código de salida antes de marcar la casilla.
- [x] 4.2 Ejecutar `npm test` completo y registrar pruebas, aprobadas, fallidas, omitidas, suites, duración y código de salida en un log temporal; corregir cualquier regresión antes de marcar esta casilla.
- [x] 4.3 Ejecutar `openspec validate 13-stock-busqueda-productos --strict` y `openspec validate --specs --strict`, además de `git diff --check`; registrar salida real y confirmar que no hay avisos nuevos distintos de los LF→CRLF preexistentes.
- [x] 4.4 Actualizar `modules/05-inventario.md` con dependencias, comandos, resultados y limitaciones reales (índice ADR-037 pendiente; búsqueda por prefijo, no substring); marcar las casillas solo cuando cada verificación se haya ejecutado.
- [x] 4.5 Revisar `git status --short` y confirmar que `12-dashboard-seller` sigue activo, `07-tickets` no se tocó y no hay cambios en POS, ventas, tickets, reportes, precios, Vercel, bases de datos ni `.env.example`.

## Workflow follow-up

- Si el revisor aprueba el resultado, archivar el change con el workflow de OpenSpec y verificar el archived spec.
- No archivar antes de la aprobación final; este change es independiente de `12-dashboard-seller`.
