# Design

## Context

`GET /api/reports/low-stock` está implementado con un servicio de solo lectura que consulta `Product` con `find({ isActive: true })` y `PurchaseOrder` con `find({ status: 'pending' })`. Calcula `shortage = max(0, minStock - stock)`, ordena por `shortage DESC`, `stock ASC`, `productId ASC` y recién después pagina. El frontend de Reportes (`frontend/js/pages/reports.js`) dibuja `items` sin aplicar criterio propio. El Dashboard aplica localmente `stock <= minStock` sobre hasta 100 filas, con la aclaración registrada en `reference/07-registro-de-decisiones.md` de que esa regla era solo de presentación y no modificaba el endpoint. La evidencia de `09-reportes` congela la precisión contraria: listar todos los activos, incluso los de `shortage = 0`. Esta corrección la reemplaza por decisión expresa del usuario.

## Goals / Non-Goals

**Goals:**
- Hacer que el reporte contenga exclusivamente productos activos con `stock <= minStock`, antes de ordenar y paginar.
- Hacer que `total` y `totalPages` representen solo ese conjunto.
- Mantener fórmulas, orden, campos públicos, seguridad y paginación existentes.
- Mostrar el estado vacío correcto cuando no haya filas.

**Non-Goals:**
- No agregar filtros nuevos ni parámetros a la query.
- No filtrar en el frontend una página ya paginada.
- No modificar Dashboard, POS, catálogo, inventario, ventas, pedidos, precios, Vercel ni bases de datos.
- No archivar `15-low-stock-report-filter`, `14-configuracion-seccion`, `13-stock-busqueda-productos` ni `12-dashboard-seller`.

## Decisions

1. **Filtrar en el servicio, después de validar y antes de ordenar/paginar.** Se descarta la alternativa de filtrar en `reports.js`: sobre una página de 20 elementos, `items`, `total` y `totalPages` quedarían equivocados. Tampoco se agrega un `$match` de Mongo sobre `stock`/`minStock`: se conserva la lectura actual y se aplica la comparación sobre documentos ya validados, manteniendo el fail-closed ante datos internos inválidos.
2. **Validar primero todas las filas y luego aplicar la condición.** Se calculan `stock` y `minStock` con `safeInteger` antes de decidir inclusión; un documento corrupto sigue produciendo `500 INTERNAL_ERROR` aunque su stock fuera superior al mínimo. Se mantiene la proyección `'name barcode stock minStock'`.
3. **Condición exacta:** incluir cuando `stock <= minStock`; excluir cuando `stock > minStock`. Stock negativo y cero se admiten; igualdad se incluye con `shortage = 0`. Se excluyen inactivos por el filtro de Mongo ya existente.
4. **Fórmulas y orden intactos:** `shortage = max(0, minStock - stock)` y `pendingInOrder = sum(max(0, ordered - received))` solo de pedidos `pending`; orden `shortage DESC`, `stock ASC`, `productId ASC`. El pendiente no se suma al stock ni se descuenta del faltante.
5. **Contrato y UI:** actualizar la descripción y el ejemplo de OpenAPI para que no documenten la inclusión de activos con `shortage = 0`; cambiar el mensaje vacío de la tabla de Reportes a «No hay productos con stock bajo en este momento», conservando los cinco encabezados.
6. **Trazabilidad:** nueva decisión en `reference/07-registro-de-decisiones.md` y actualización de `modules/09-reportes.md`, sin reescribir changes archivados ni modificar `openspec/specs/` directamente; el delta de este change se sincroniza solo tras verificación y archivado.

## Risks / Trade-offs

- [Cambio observable del contrato] Algunos clientes podían usar este endpoint como listado de activos con `shortage` informativo → se documenta como **BREAKING** y se actualiza OpenAPI; no se agrega un modo alternativo para no duplicar semántica.
- [Lectura no transaccional] Catálogo y pedidos se consultan por separado → se conserva la limitación ya registrada; este change no introduce fotografía transaccional.
- [Suite opt-in con MongoDB] Las expectativas de `reportLowStockAtlas.test.js` quedan actualizadas pero no se ejecutan por la restricción de no modificar bases → se reporta como limitación y no se afirma aprobación real de esa suite.
- [Regresión de reportes] El cambio afecta solo `/low-stock` → se ejecutan además `/sales`, `/top-products`, validador, rutas, contratos OpenAPI y Dashboard.

## Migration Plan

Sin migración de datos: no hay escrituras, modelos nuevos ni índices. Al desplegar, el endpoint comienza a devolver el conjunto filtrado. Para revertir, se restaura la condición previa en el servicio y la documentación asociada, sin tocar datos persistidos.

## Open Questions

Ninguna: la regla, los casos límite, el alcance y el nombre del change fueron confirmados por el usuario antes de codificar.
