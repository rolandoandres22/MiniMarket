# Tasks

## 1. Diagnóstico y artefactos

- [x] 1.1 Confirmar por lectura dirigida que `frontend/js/pages/products.js` crea los selects vacíos y que solo `openForm()` carga opciones; verificar que los servicios usan `/categories`, `/suppliers`, `/products` y `/products/search` y que `toQuery()` omite valores vacíos.
- [x] 1.2 Confirmar que el backend filtra `categoryId` y `supplierId` en AND con `isActive`/`q`, que `supplierId` usa `Product.suppliers` y que todos los envelopes son `{ items, page, limit, total, totalPages }` con `limit` máximo 100.
- [x] 1.3 Crear proposal, design, spec delta y tasks del change, sin modificar `openspec/specs/` ni changes activos.

## 2. Carga de opciones en la pantalla

- [x] 2.1 Agregar en `products.js` un helper local que recorra todas las páginas de un listado de catálogo con `limit: 100`, leyendo `items` y `totalPages` del envelope y sin filtrar por `isActive` en los filtros.
- [x] 2.2 Poblar `filters.categoryId` y `filters.supplierId` durante `render()` con `Promise.allSettled()`, preservando la primera opción vacía y la selección actual. Un fallo de uno NO SHALL impedir cargar el otro ni el listado de productos; cada fallo SHALL notificarse con `notifyError()`.
- [x] 2.3 Verificar que el modal de alta/edición conserva su carga independiente con `isActive: true, limit: 100` y que no se modifican `categoryService`, `supplierService` ni `selectInput()`.

## 3. Consulta, paginación y estados

- [x] 3.1 Confirmar que `currentParams()` envía `categoryId`, `supplierId`, `isActive` y `q` juntos y que `toQuery()` elimina solo el parámetro vacío al elegir «Todas las categorías» o «Todos los proveedores».
- [x] 3.2 Confirmar que los listeners de filtro vuelven a la página 1 y que `state`, `paging` y el estado vacío continúan gobernados por la respuesta del backend, sin filtrado local de la página actual.
- [x] 3.3 No modificar endpoints, validadores, controladores, servicios, modelos, OpenAPI ni `.env.example`; verificar con lectura dirigida y `git diff --name-only`.

## 4. Pruebas

- [x] 4.1 Crear `tests/unit/frontendProductFilters.test.js` con DOM falso y stub de `fetch` que sirva categorías y proveedores paginados, productos filtrados y respuestas de error.
- [x] 4.2 Cubrir carga de categorías y proveedores, páginas múltiples de opciones, selección individual, selección combinada y combinación con `q` e `isActive`, comprobando las URLs enviadas al backend.
- [x] 4.3 Cubrir eliminación individual de cada filtro conservando los demás, reinicio a página 1, contadores `total`/`totalPages` del conjunto filtrado y estado vacío sin coincidencias.
- [x] 4.4 Cubrir error al cargar cada tipo de opción, verificando notificación y que el listado de productos sigue renderizándose.
- [x] 4.5 Cubrir regresión de alta, edición y desactivación de productos con los mismos payloads y control de versión vigentes.
- [x] 4.6 Ejecutar la nueva suite y las suites existentes de formulario de productos, frontend y contratos OpenAPI; registrar conteos y códigos de salida reales.

## 5. Documentación y verificación final

- [x] 5.1 Actualizar `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md` con causa raíz, decisión de incluir referencias inactivas, archivos, comandos, resultados y limitaciones.
- [x] 5.2 Ejecutar `node --check` sobre los archivos JS modificados, `openspec validate 18-productos-filtros-categoria-proveedor --strict`, `openspec validate --specs --strict` y `git diff --check`.
- [x] 5.3 Ejecutar `npm test` completo con timeout suficiente y registrar conteo, duración y código de salida reales, sin corregir fallos ajenos a este change.
- [x] 5.4 Confirmar con `openspec instructions apply --change 18-productos-filtros-categoria-proveedor --json` que todas las casillas quedan marcadas; no archivar changes, no hacer commit, push ni deploy.

## Workflow follow-up

- Archivar solo después de la verificación visual y autorización expresa del usuario.
