# Proposal: filtrar el reporte de stock bajo antes de paginar

## Why

En `Reportes → Stock bajo` se listan productos con `stock > minStock` y `shortage = 0`, por ejemplo Listerine 5/2, Gillette 6/3 y Pasta de dientes 9/3. `frontend/js/pages/reports.js` muestra tal cual la respuesta de `GET /api/reports/low-stock`; el Dashboard aplica localmente `stock <= minStock` y por eso no reproduce el defecto. Esta corrección alinea el contrato del reporte con la regla de presentación ya aprobada para el Dashboard (`12-dashboard-seller`) y evita filtrar una página ya paginada, lo que dejaría `items`, `total` y `totalPages` incorrectos.

## What Changes

- **BREAKING** `GET /api/reports/low-stock` deja de listar todos los productos activos: ahora incluye únicamente activos con `stock <= minStock`. Se incluyen stock negativo, cero e igual al mínimo; se excluyen los superiores al mínimo y los inactivos.
- La condición se aplica en `src/services/reportLowStockService.js` **antes** de ordenar, calcular `total`/`totalPages` y paginar, sin agregar un parámetro nuevo ni mover el filtro al frontend.
- Se conservan el orden `shortage DESC`, `stock ASC`, `productId ASC`, el campo `shortage = max(0, minStock - stock)`, `pendingInOrder` derivado solo de pedidos `pending`, el envelope ADR-028, la autorización admin-only y `GET` sin CSRF.
- Se ajustan la descripción/example de OpenAPI, el estado vacío de la tabla de Reportes, las pruebas unitarias y la suite opt-in de MongoDB aislada, y la documentación/decisiones afectadas.
- No se modifican productos ni existencias, movimientos de inventario, ventas, compras, pedidos, precios, Dashboard, POS, Vercel ni bases de datos. No se archivan changes activos.

## Capabilities

### New Capabilities

- Ninguna.

### Modified Capabilities

- `reportes`: cambia el criterio de pertenencia del reporte de stock bajo y la semántica de `total`/`totalPages`, que ahora cubren solo productos activos con `stock <= minStock`.

## Impact

Código: `src/services/reportLowStockService.js` y `frontend/js/pages/reports.js`. Contrato: `src/docs/openapi.js`. Pruebas: `tests/unit/reportLowStockService.test.js`, `tests/integration/reportLowStockAtlas.test.js` y suites de regresión de reportes/Dashboard. Documentación: `modules/09-reportes.md`, `reference/07-registro-de-decisiones.md` y artefactos de este change. Depende de `09-reportes` (archivado) y de la decisión de presentación de `12-dashboard-seller`; no toca `07-tickets`.
