# Tasks

## 1. Preparación y línea de base

- [x] 1.1 Confirmar el estado del change con `openspec status --change "17-backend-comentarios" --json` y verificar que `proposal` esté `done`, `specs` en `skipped`, `design` y `tasks` disponibles, y `applyRequires` igual a `["tasks"]`.
- [x] 1.2 Generar el inventario sobre los 111 archivos de `src/` y `api/index.js` con el criterio de la tarea 8.1 (declaraciones `function`, métodos con nombre, arrow functions asignadas a una variable o propiedad) y guardarlo en `%TEMP%/opencode/17-backend-comentarios-inventario.txt`; verificar que el total sea 698 y registrar la cantidad sin JSDoc inmediato como línea de base (el sondeo preliminar dio 557 con un criterio más estrecho).
- [x] 1.3 Copiar los 111 archivos a `%TEMP%/opencode/17-backend-comentarios-backup/` conservando la estructura y verificar que el conteo de archivos copiados sea 111 y que `git status --short` no haya cambiado respecto del inicio.

## 2. Configuración, utilidades y validadores

- [x] 2.1 Agregar JSDoc a las 11 funciones de `src/config/` y verificar `node --check` en los 3 archivos con salida EXIT 0.
- [x] 2.2 Agregar JSDoc a las 118 funciones de `src/utils/` e insertar `// IMPORTANTE:` solo en centavos y redondeo (`salesMoney.js`), fingerprint/idempotencia (`salesFingerprint.js`, `inventoryIdempotency.js`), revisiones (`revisionToken.js`), stock (`salesStock.js`) y reintentos transaccionales (`transaction.js`); verificar con `node --check` y con una búsqueda de `IMPORTANTE:` que no aparezca en utilidades sin regla de negocio.
- [x] 2.3 Agregar JSDoc a las 133 funciones de `src/validators/` y verificar `node --check` en los 13 archivos con salida EXIT 0, sin modificar mensajes de error ni esquemas.

## 3. Modelos y middlewares

- [x] 3.1 Agregar JSDoc a las 4 funciones de `src/models/`, conservando los `ADR-0xx` existentes, y verificar `node --check` en los 12 archivos con salida EXIT 0.
- [x] 3.2 Agregar JSDoc a las 9 funciones de `src/middlewares/` con `// IMPORTANTE:` en cookie HTTPOnly/CSRF (`csrf.js`), límite de login (`loginLimiter.js`) y propagación de errores (`errorHandler.js`); verificar con `node --check` en los 8 archivos y revisar que los middlewares sigan invocando `next()` en los mismos puntos.

## 4. Servicios

- [x] 4.1 Documentar los servicios de catálogo, inventario y configuración (`activeProductQuery.js`, `productService.js`, `categoryService.js`, `inventoryService.js`, `supplierService.js`, `businessSettingsService.js`) y verificar `node --check` en cada archivo con salida EXIT 0.
- [x] 4.2 Documentar los servicios de ventas (`salePreviewService.js`, `saleConfirmationService.js`, `saleCancellationService.js`, `saleListingService.js`) con `// IMPORTANTE:` en atomicidad de confirmación y cancelación, idempotencia por clave, fingerprint del preview, snapshots inmutables y control de revisiones; verificar `node --check` y revisar que no se alteren las llamadas a `withTransaction`.
- [x] 4.3 Documentar los servicios de compras, reportes y dashboard (`purchaseOrderService.js`, `purchaseOrderSuggestionService.js`, `pendingOrderAdapter.js`, `pendingOrderPort.js`, `counterService.js`, `reportLowStockService.js`, `reportSalesService.js`, `reportTopProductsService.js`, `sellerDashboardService.js`) con `// IMPORTANTE:` en numeración atómica y stock negativo consentido; verificar `node --check` en cada archivo.
- [x] 4.4 Documentar los servicios de identidad y sesión (`auth.service.js`, `session.service.js`, `token.service.js`, `password.service.js`, `csrf.service.js`, `user.service.js`, `index.js`) con `// IMPORTANTE:` en sesiones revocables y defensa CSRF; verificar `node --check` y que no aparezcan hashes ni tokens en los comentarios.
- [x] 4.5 Documentar las 9 funciones de `src/docs/` (`openapi.js`, `swagger.js`) y verificar `node --check` con salida EXIT 0 y que el objeto OpenAPI exportado no cambie.

## 5. Controladores y rutas

- [x] 5.1 Agregar JSDoc a las 72 funciones de los 12 controladores y verificar `node --check` en todos ellos, manteniendo los códigos de estado y los mensajes de respuesta intactos.
- [x] 5.2 Agregar JSDoc a las 10 funciones de las 11 rutas y verificar `node --check` en todos los archivos, comprobando que el orden de middlewares y los paths no se modifiquen.

## 6. Arranque y adaptadores

- [x] 6.1 Documentar `src/app.js`, `src/server.js`, `src/vercelHandler.js` y `api/index.js` (14 funciones) con `// IMPORTANTE:` en apagado graceful y adaptador Vercel; verificar `node --check` en los 4 archivos y que la exportación de la app siga siendo la misma.

## 7. Mapa Markdown y documentación del proyecto

- [x] 7.1 Crear `docs/MAPA_FUNCIONES_BACKEND.md` con el flujo de capas (config/utils/modelos → servicios → controladores → rutas → app/servidor/adaptador), tabla por módulo con archivos y funciones descritas en una línea, y enlaces relativos; verificar que cada uno de los 111 archivos del inventario aparece citado.
- [x] 7.2 Agregar en `README.md` un enlace al mapa y registrar en `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md` la decisión de documentación, la fecha y los comandos de verificación; verificar que el diff de estos tres archivos contenga solo texto, sin cambios de configuración ni de endpoints.

## 8. Verificación final

- [x] 8.1 Ejecutar el script de cobertura sobre los 111 archivos y verificar que el número de funciones con nombre sin JSDoc inmediato sea 0 y que el total de funciones siga siendo 698.
- [x] 8.2 Ejecutar `node --check` sobre todos los archivos `.js` modificados y verificar EXIT 0 sin errores de sintaxis.
- [ ] 8.3 Ejecutar las suites focales de backend y `npm test`, y verificar 0 pruebas fallidas, comparando el resultado con la línea de base de 1154 pruebas / 1147 aprobadas / 7 omitidas.
  - Nota real (2026-11-29): suites focales de backend 354/354 EXIT 0; `npm test` terminó con 1154 pruebas, 1145 aprobadas, **2 fallidas**, 7 omitidas y EXIT 1. Los dos fallos son de `tests/unit/frontendDashboardLowStock.test.js` y se deben a una edición concurrente ajena a `frontend/js/pages/dashboard.js` (`mtime` 17:30:04) que acortó los rótulos esperados. Este change no tocó frontend ni tests; no se corrige por la restricción del usuario. No se cumple la condición «0 fallidas», por eso la casilla permanece abierta.
- [x] 8.4 Ejecutar `openspec validate 17-backend-comentarios --strict`, `openspec validate --specs --strict` y `git diff --check`, y verificar que el change sea válido, que las 9 specs sigan válidas y que no haya nuevos avisos además de los LF→CRLF preexistentes.
- [x] 8.5 Comparar el código modificado contra el backup eliminando líneas de comentario, y verificar que no haya diferencias: el cambio debe consistir solo en JSDoc, `// IMPORTANTE:` y documentación Markdown.

## Workflow follow-up

- Archivar el change recién después de que el usuario revise la evidencia y autorice expresamente el archivado.
- No ejecutar commit, push ni despliegue sin autorización explícita.
