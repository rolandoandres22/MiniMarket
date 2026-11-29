# Tasks

## 1. Alcance del listado general `GET /api/sales`

- [x] 1.1 Reexportar la proyección pública de `saleListingService.js` sin cambiar su contenido y verificar con `node --test tests/unit/saleListingService.test.js` que las pruebas existentes de campos visibles/ocultos siguen pasando.
- [x] 1.2 Hacer que `saleListingService.list` reciba el vendedor autenticado y aplique `{ sellerId }` solo para `seller`, conservando `admin`, envelope, orden y paginación; verificar con pruebas unitarias nuevas para Seller A, Seller B, admin y seller sin id, ejecutando `node --test tests/unit/saleListingService.test.js`.
- [x] 1.3 Pasar `req.user.id` y `req.user.role` desde `sale.controller.js` al servicio sin leer parámetros de consulta; crear `tests/unit/saleController.test.js` y verificar con `node --test tests/unit/saleController.test.js tests/unit/saleListingRoutes.test.js` que el controlador no expone filtros nuevos.
- [x] 1.4 Actualizar `tests/unit/saleListingRoutes.test.js` para comprobar `403` para roles no permitidos, ausencia de CSRF en la lectura y que el seller no puede influir en el filtro; verificar con esa suite focal.
- [x] 1.5 Actualizar la descripción de `GET /api/sales` en `src/docs/openapi.js` y la aserción D32 de `tests/unit/openapiContracts.test.js` para documentar el filtro por rol sin alterar aún los conteos globales; verificar con `node --test tests/unit/openapiContracts.test.js`.

## 2. Endpoint individual del seller

- [x] 2.1 Crear `src/validators/sellerDashboard.validator.js` que rechace cualquier query parameter con `400 VALIDATION_ERROR`; verificar con un test unitario nuevo que incluya `sellerId`, `from`, `to`, `status`, `page`, `limit`, repetidos y parámetros vacíos.
- [x] 2.2 Implementar el cálculo del día `America/Argentina/Buenos_Aires` en el servicio con `Intl.DateTimeFormat` y límites `[inicio, siguienteInicio)`; verificar con pruebas unitarias de instante anterior, instante inicial, ventas fuera del día y medianoche ART.
- [x] 2.3 Crear `src/services/sellerDashboardService.js` con una sola `aggregate` y `$facet` para resumen confirmado diario y últimas cinco ventas propias; verificar con pruebas unitarias nuevas: Seller A/B aislados, conteo, facturación real de `totalCents`, venta fuera del día, cinco ventas multi-día, canceladas, sin ventas y resultados mal formados.
- [x] 2.4 Agregar el handler `mine` en `sale.controller.js` usando solo `req.user`, sin parámetros manipulables; ampliar `tests/unit/saleController.test.js` y verificar con `node --test tests/unit/saleController.test.js` que la identidad del vendedor proviene de la sesión y que el validador se ejecuta antes del servicio.
- [x] 2.5 Registrar `/mine` antes de `/:id` en `src/routes/sale.routes.js` con restricción adicional a `seller`, inyectar el servicio en `src/services/index.js` y cablearlo en `src/app.js`; verificar con pruebas HTTP focales: seller `200`, admin `403`, sin sesión `401`, sin CSRF y query rechazada con `400`.
- [x] 2.6 Documentar `GET /api/sales/mine` en `src/docs/openapi.js` con envelope, rol, límites ART, proyección pública, `400/401/403/500` y ausencia de parámetros; actualizar `tests/unit/openapiContracts.test.js` a 54 operaciones y 41 paths y verificar con esa suite.

## 3. Dashboard del seller

- [x] 3.1 Agregar `mine: () => apiFetch('/sales/mine')` en `frontend/js/services/salesService.js` y verificar con la suite del Dashboard que el seller no llama a `GET /api/sales` ni descarga ventas para filtrar en JavaScript.
- [x] 3.2 Cambiar `frontend/js/pages/dashboard.js` para que la rama seller use exclusivamente la respuesta de `mine()` en «Mis ventas de hoy», «Mi facturación de hoy» y «Mis últimas ventas», con cero y estado vacío; verificar con `node --test tests/unit/frontendDashboardLowStock.test.js` que admin, stock bajo y catálogo conservan etiquetas y valores anteriores.
- [x] 3.3 Agregar cobertura del render seller con respuesta vacía y con datos de un solo vendedor, y verificar con `node --test tests/unit/frontendDashboardLowStock.test.js` que las cifras salen del `summary` del servidor y el listado de sus `items`.

## 4. Decisiones y documentación

- [x] 4.1 Registrar ADR-038 en `reference/07-registro-de-decisiones.md`, aclarar en `reference/01-requisitos.md` que esa frase queda subordinada al ADR para el listado del seller y verificar por lectura que no se modifican los otros ADR ni las reglas de detalle/ticket/cancelación.
- [x] 4.2 Documentar `GET /api/sales/mine` y el nuevo alcance de `GET /api/sales` en `README.md`, indicando que no hay variable de entorno nueva y que `.env.example` permanece sin cambios; verificar con una lectura del apartado de endpoints.
- [x] 4.3 Agregar a `modules/10-entrega.md` una sección de evidencia ADR-038 con fecha, alcance, comandos ejecutados, resultados y limitaciones reales, sin marcar casillas no verificadas; verificar que la sección exista y no cambie el estado de `07-tickets`.

## 5. Integración y regresión

- [x] 5.1 Ejecutar juntas las suites focales de listado, rutas de ventas, validador/servicio del Dashboard, frontend y contratos OpenAPI; registrar el comando exacto y el resultado real antes de marcar esta casilla.
- [x] 5.2 Ejecutar `npm test` completo y registrar totales, aprobados, fallidos, omitidos, suites y código de salida; corregir cualquier regresión antes de marcar esta casilla.
- [x] 5.3 Ejecutar `openspec validate 12-dashboard-seller --strict` y `openspec validate --specs --strict`, registrando salida y código de salida reales.
- [x] 5.4 Revisar `git status --short` y `git diff --check` para confirmar que el diff cubre solo este módulo y sus pruebas/docs, sin cambios en diseño general, Vercel, autenticación global, precios, inventario, tickets ni pagos; documentar hallazgos.
- [x] 5.5 Confirmar con `openspec status --change 12-dashboard-seller --json` que las casillas reflejan solo verificaciones ejecutadas y que no se archivó el change antes de la aprobación final.

## 6. Corrección de la inconsistencia detectada en navegador (2026-11-29)

- [x] 6.1 Convertir `req.user.id` a `mongoose.Types.ObjectId` válido antes del `$match` de `sellerDashboardService`, conservando una sola agregación, `$facet`, `$sort`, `$limit` y los límites ART; verificado con `sellerDashboardService.test.js`: el pipeline contiene un `ObjectId` y una identidad inválida no consulta.
- [x] 6.2 Fijar `hourCycle: 'h23'` y la zona `America/Argentina/Buenos_Aires` en `dateTime()` de `frontend/js/core/format.js`; verificado con `frontendFormat.test.js`: `03:21:05.813Z` se muestra `29/11/2026, 00:21:05` y no `12:21:05`.
- [x] 6.3 Confirmado con consulta de solo lectura sobre la base de desarrollo `test`: `S-000000000006` tiene `sellerId` BSON `ObjectId`, `aggregate` con string devuelve 0 y con `ObjectId` devuelve 3; el servicio corregido devuelve esa venta con resumen `1` y `150000` centavos, igual que `GET /api/sales`. Sin credenciales ni secretos en la salida.
- [x] 6.4 Actualizados proposal, design, delta spec, ADR-038, README y `modules/10-entrega.md` con la causa, la corrección y la evidencia, sin crear otro change ni archivar este.
- [x] 6.5 Ejecutadas 10 suites focales → **95/95, EXIT 0**; `npm test` → **1111 pruebas, 1104 aprobadas, 0 fallidas, 7 omitidas, 32 suites, 587047.0117 ms, EXIT 0** (log `dashboard-seller-fix-npmtest.log`); `openspec validate 12-dashboard-seller --strict` → válido, EXIT 0; `openspec validate --specs --strict` → 9/9, EXIT 0; `git diff --check` → EXIT 0 (solo avisos LF→CRLF preexistentes). `12-dashboard-seller` sigue activo.

## Workflow follow-up

- Si el revisor aprueba el resultado, archivar el change con el flujo `openspec-archive-change` y verificar que las specs principales queden actualizadas.
- Recordar al operador la migración manual pendiente del índice parcial de barcode de ADR-037; no forma parte de este cambio.
- Mantener `07-tickets` intacto en 31/32 hasta la prueba física de impresora.
