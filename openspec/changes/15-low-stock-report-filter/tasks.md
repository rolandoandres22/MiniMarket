# Tasks

## 1. Filtrar en el servicio antes de paginar

- [x] 1.1 Modificar `src/services/reportLowStockService.js` para incluir solo productos activos con `stock <= minStock`, aplicando la condición después de validar `name`, `barcode`, `stock` y `minStock` y antes de construir `rows`, sin alterar `shortage`, `pendingInOrder` ni el orden; verificar con casos unitarios de menor, igual, superior, cero, negativo e inactivo.
- [x] 1.2 Confirmar que `sort()`, `total`, `totalPages` y `slice()` se calculan sobre el conjunto filtrado; verificar con casos de página 1/2, página fuera de rango y resultado vacío donde `total` y `totalPages` no cuentan productos excluidos.

## 2. Contrato publicado y estado vacío

- [x] 2.1 Actualizar la descripción y el ejemplo de `/api/reports/low-stock` en `src/docs/openapi.js` para documentar el filtro `stock <= minStock`, la exclusión de superiores/inactivos y un example sin filas con `shortage = 0` por stock superior; verificar con lectura dirigida y `tests/unit/openapiContracts.test.js`.
- [x] 2.2 Cambiar en `frontend/js/pages/reports.js` el mensaje vacío de «Stock bajo» a «No hay productos con stock bajo en este momento», conservando los cinco encabezados y sin tocar las otras secciones; verificar con una suite DOM falsa nueva.

## 3. Pruebas automatizadas

- [x] 3.1 Ajustar `tests/unit/reportLowStockService.test.js` a la nueva semántica y agregar aserciones explícitas para stock menor, igual, superior, cero, negativo, inactivo, vacío, paginación posterior al filtrado y conservación de faltante/pendientes; ejecutar la suite y registrar resultado.
- [x] 3.2 Actualizar las expectativas de `tests/integration/reportLowStockAtlas.test.js` al conjunto filtrado sin ejecutarla, por la restricción de no modificar bases; verificar con lectura dirigida que el seed, el orden, los totales y la paginación ya no esperan productos con `stock > minStock`.
- [x] 3.3 Crear `tests/unit/frontendReportsLowStock.test.js` con DOM falso para comprobar que la tabla muestra solo lo devuelto por el endpoint filtrado y que el estado vacío usa el mensaje de stock bajo; ejecutar la suite.

## 4. Documentación y trazabilidad

- [x] 4.1 Registrar la reversión de la precisión I3 en `reference/07-registro-de-decisiones.md` y actualizar `modules/09-reportes.md` con la regla `stock <= minStock` antes de paginar, citando este change; verificar con lectura dirigida que no se reescriben changes archivados.
- [x] 4.2 Completar la evidencia de `modules/10-entrega.md` con dependencias, archivos, comandos, resultados y limitaciones de esta corrección, sin archivar changes; verificar con lectura dirigida.

## 5. Verificación final

- [x] 5.1 Ejecutar juntas las suites focales de `/low-stock`, validador, rutas de reportes, contratos OpenAPI y Dashboard, y registrar aprobadas/fallidas/omitidas.
- [x] 5.2 Ejecutar `npm test` completo con timeout suficiente y registrar conteo, duración y código de salida reales.
- [x] 5.3 Ejecutar `openspec validate 15-low-stock-report-filter --strict`, `openspec validate --specs --strict` y `git diff --check`; registrar resultados reales y avisos preexistentes.
- [x] 5.4 Confirmar con `openspec instructions apply --change 15-low-stock-report-filter --json` que todas las casillas quedan marcadas, sin archivar ningún change y sin commit, push ni deploy.

## Workflow follow-up

- Archivar solo después de la verificación visual y autorización expresa del usuario.
