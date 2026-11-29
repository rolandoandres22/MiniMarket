# Design

## Context

`frontend/js/pages/products.js` construye `filters.q`, `filters.categoryId`, `filters.supplierId` y `filters.isActive`. Los dos selectores de catálogo se inicializan con `selectInput([], '', …)` y no se vuelven a tocar en `render()`. La única carga de opciones está en `openForm()` (`:106-118`), que pide `categoryService.list({ isActive: true, limit: 100 })` y `supplierService.list({ isActive: true, limit: 100 })` para el formulario. `currentParams()` ya serializa los cuatro filtros; `toQuery()` descarta `undefined`, `null` y `''`, por lo que la opción vacía elimina el parámetro sin enviar un ObjectId inválido. Los listeners de `change` ya fijan `state.page = 1` antes de `load()`.

El backend ya resuelve la consulta: `validateProductListing`/`validateProductSearch` aceptan `categoryId`, `supplierId`, `isActive` y `q` con validación estricta; `buildProductFilter()` usa `categoryId` exacto y `supplierId` sobre `Product.suppliers`; `queryProducts()` calcula `total` y `totalPages` sobre ese filtro antes de paginar. Los listados de catálogos devuelven `{ items, page, limit, total, totalPages }` y aceptan `limit` hasta 100 (ADR-028/034).

## Goals / Non-Goals

**Goals:**
- Mostrar todas las categorías y todos los proveedores disponibles en los filtros de la pantalla, sin truncamiento por paginación.
- Enviar la selección al backend en conjunto con búsqueda por nombre y estado.
- Conservar el reinicio de página, los contadores filtrados y el estado vacío.
- Aislar fallos de carga de opciones del fallo de carga del listado.

**Non-Goals:**
- No cambiar endpoints, parámetros, envelopes, validadores, modelos ni OpenAPI.
- No filtrar productos en el navegador ni tocar los productos de la página actual para alterar contadores.
- No modificar el formulario de alta/edición, precios, stock, movimientos, POS, ventas, pedidos ni reportes.
- No archivar changes activos ni ejecutar Git de escritura.

## Decisions

1. **Cargar opciones en `render()`.** La misma pantalla que usa los filtros es responsable de poblarlos. Alternativa descartada: reutilizar la carga de `openForm()`; solo ocurre después de abrir un modal y además pide únicamente registros activos.
2. **Recorrer todas las páginas de opciones.** Un helper local pide `limit: 100` en bucle hasta `page >= totalPages`, usando `data.items` del envelope. No se adivina `data`, arrays planos ni formatos alternativos: el contrato vigente es `{ items, … }`. Alternativa descartada: una sola página de 100, que truncaría catálogos grandes sin aviso.
3. **Los filtros incluyen también referencias inactivas.** ADR-031/034 exigen que `supplierId` encuentre relaciones conservadas con proveedores inactivos y que `categoryId` no exija categoría activa. Por eso las opciones de filtro se piden sin `isActive`. El modal conserva su petición `isActive: true` porque una asignación nueva sí exige activo; son dos necesidades distintas.
4. **Repoblar sin reemplazar el nodo.** Se conserva la referencia a `filters.categoryId`/`filters.supplierId` y su primer `option` vacío; se reemplazan solo las opciones posteriores. Así se mantienen etiquetas, eventos y selección vigente.
5. **No tocar la serialización.** `currentParams()` y `toQuery()` ya hacen lo pedido: «Todas…» envía `''`, que se omite, y los demás filtros siguen presentes. No se agrega un parámetro nuevo ni un valor centinela.
6. **Errores independientes.** `Promise.allSettled()` permite que un fallo de categorías no impida mostrar proveedores ni que un fallo de opciones bloquee el listado de productos. Cada promesa rechazada se reporta con `notifyError()`.
7. **Estado y contadores siguen siendo del backend.** Cada cambio de filtro vuelve a la página 1; `load()` reemplaza `state` con `page`, `limit`, `total` y `totalPages` de la respuesta y muestra `emptyState()` cuando `items` está vacío. No se agrega filtrado local.
8. **Pruebas con DOM falso.** La nueva suite intercepta `fetch`, comprueba las URLs de todas las páginas de opciones y de productos, dispara `change`/`input`, verifica contadores, estado vacío, errores y las acciones de alta, edición y desactivación. Se ejecutan además las suites existentes que protegen esos flujos.

## Risks / Trade-offs

- **Más peticiones GET al abrir Productos** → son solo lectura, dos como mínimo y una adicional por página que exceda 100 opciones; se evita un truncamiento silencioso.
- **Aparecerán categorías/proveedores inactivos en los filtros** → es intencional para poder consultar productos inactivos y relaciones conservadas (ADR-031/034); el modal sigue ofreciendo solo opciones activas para asignaciones nuevas.
- **Una respuesta de opciones puede llegar después de una selección del usuario** → `setSelectOptions()` preserva el valor actual del select; la probabilidad es baja y no altera la consulta ya enviada.
- **Regresión visual** → no se agregan controles ni cambian etiquetas; se ejecutan las suites DOM existentes.

## Migration Plan

Sin migración: es un cambio de frontend sin escrituras, modelos ni índices. Al desplegar, los selects se llenan automáticamente al abrir la pantalla. Para revertir basta restaurar `products.js`; no hay datos que reconciliar.

## Open Questions

Ninguna: la causa, el comportamiento esperado y las restricciones fueron especificadas por el usuario y contrastadas con ADR-028/031/034 y los contratos vigentes.
