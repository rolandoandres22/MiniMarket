# Módulo 03 — Categorías y proveedores

**Estado:** implementado, verificado, archivado el 2026-11-21 y confirmado con commit local (sin push) | **Objetivo:** alta, consulta, edición y baja lógica de catálogos con validaciones, unicidad, listados paginados y trazabilidad de referencias. Sin `DELETE` ni borrado físico.

## Requisitos de origen

Consultar `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md` y `reference/06-plan.md`. No reinterpretar permisos ni reglas aprobadas. El contrato ejecutable de este módulo es la spec delta `openspec/changes/archive/2026-11-21-03-catalogos/specs/categorias-proveedores/spec.md` (18 requisitos, 50 escenarios).

## Diseño

Detalle técnico en `openspec/changes/archive/2026-11-21-03-catalogos/design.md`. Resumen:

- **Modelos:** `Category` (`name`, `nameNormalized`, `description?`, `isActive`, timestamps) e `Supplier` (`businessName`, `cuit?`, `phone?`, `email?`, `address?`, `notes?`, `isActive`, timestamps).
- **Unicidad:** índice único global sobre `nameNormalized`, incluyendo inactivos; índice único parcial sobre `cuit` informado, incluyendo inactivos. Sin unicidad de `businessName`, `email` ni teléfono.
- **Normalización:** nombres con `trim`, NFKC, minúsculas y colapso de espacios, conservando acentos; CUIT con o sin guiones, 11 dígitos y dígito verificador; ausente/`null`/`""` → único estado de ausencia.
- **Permisos:** las diez rutas exigen sesión válida; `admin` y `seller` pueden operar; toda mutación exige CSRF de `02-auth`.
- **Estado:** `isActive` es opcional en el alta (default `true`); para modificarlo, solo `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status` aceptan `{ "isActive": boolean }`. Las ediciones generales lo rechazan con `400`.
- **Guarda fail-closed:** `hasActiveProducts(categoryId)` devuelve `true`, `false` o `unavailable`. Sin adaptador real, la desactivación se rechaza con `409 CONFLICT` y un detalle `{ field: 'isActive', message: 'Verificación de productos activos no disponible' }`; nunca se asume ausencia de productos.
- **Errores:** `201`, `200`, `400`, `401`, `403`, `404`, `409`, `500`, con el sobre de ADR-008 y detalles `{ field, message }`. Sin `422`.
- **Listados:** `{ items, page, limit, total, totalPages }`, `page=1`, `limit=20` (máx. 100), filtro `isActive`, búsqueda `q`, orden `createdAt` desc con desempate por `_id`.

### Dependencias previas y diferidas

- Previa: `01-base` y `02-auth` implementados, probados y archivados. Se consumen sus capacidades sin modificarlas.
- Diferida a `04-productos`: integración real del adaptador de productos activos y coordinación de concurrencia con creación/activación de productos. En 03 solo existe un puerto inyectable probado con dobles; **la desactivación de categorías permanece restringida hasta conectar el adaptador real y la garantía completa no se declara verificada en 03**.
- Diferida a `08-pedidos`: advertencia por proveedor principal inactivo y selección manual de otro proveedor activo. En 03 solo se conservan las referencias históricas.

## Tareas de implementación

- [x] Modelos, normalización, validadores e índices de `Category` y `Supplier`.
- [x] Servicios, puerto inyectable de productos activos y controladores delgados.
- [x] Diez rutas del contrato con autenticación, roles y CSRF en mutaciones.
- [x] Listados paginados con filtros, búsqueda y orden estable.
- [x] Baja lógica y reactivación sin cascadas ni reasignaciones.
- [x] Swagger, README y `.env.example` verificado sin variables nuevas.

## Pruebas de aceptación

- [x] Dos categorías normalizadas iguales, incluyendo inactivas, se rechazan con `409`.
- [x] Nombres con acentos distintos no colisionan; la normalización conserva el original para visualización.
- [x] CUIT con y sin guiones se normaliza; dígito verificador inválido da `400`; duplicado informado da `409`; múltiples ausencias son válidas.
- [x] No se exige unicidad de razón social, email ni teléfono.
- [x] `admin` y `seller` operan catálogos; sin sesión `401`; sin CSRF válido en mutación `403`; `GET` sin CSRF `200`.
- [x] La guarda de categoría rechaza con `409` la baja cuando el puerto inyectado informa productos activos; la integración real queda para 04.
- [x] Sin adaptador de productos activos, la desactivación se rechaza con `409 CONFLICT` y el detalle de verificación no disponible; no se escriben cambios.
- [x] `isActive` enviado por `PATCH /api/categories/:id` o `PATCH /api/suppliers/:id` se rechaza con `400`; el estado solo cambia por `/status`.
- [x] Proveedor referenciado puede desactivarse conservando ObjectIds, sin cascadas ni reasignación.
- [x] Listados devuelven el envelope acordado, validan parámetros y mantienen orden estable.
- [x] Errores usan el sobre acordado; sin `422`, `stack`, tokens ni secretos.

## Evidencia de verificación

- **Fecha:** 2026-11-21.
- **Archivos creados:** `src/models/category.model.js`, `src/models/supplier.model.js`, `src/utils/normalize.js`, `src/validators/category.validator.js`, `src/validators/supplier.validator.js`, `src/validators/listing.validator.js`, `src/services/activeProductQuery.js`, `src/services/category.service.js`, `src/services/supplier.service.js`, `src/controllers/category.controller.js`, `src/controllers/supplier.controller.js`, `src/routes/category.routes.js`, `src/routes/supplier.routes.js`, `tests/helpers/catalogTestDb.js`, `tests/unit/catalogValidation.test.js`, `tests/unit/categoryService.test.js`, `tests/unit/supplierService.test.js`, `tests/integration/catalogCategories.test.js`, `tests/integration/catalogSuppliers.test.js`.
- **Archivos modificados:** `src/app.js`, `src/services/index.js`, `src/docs/openapi.js`, `README.md`, `reference/07-registro-de-decisiones.md`, `modules/03-catalogos.md`, `openspec/changes/archive/2026-11-21-03-catalogos/tasks.md`.
- **Sin variables de entorno nuevas:** `.env.example` no requirió cambios; se revisó su contenido.

### Verificación manual en Swagger UI

Realizada por el usuario el 2026-11-21 sobre la interfaz publicada en `/api/docs`. **16 comprobaciones principales, todas satisfactorias** (estados HTTP informados):

| # | Comprobación | Resultado |
|---|---|---|
| 1 | Creación de categoría | `201` |
| 2 | Rechazo de categoría duplicada normalizada | `409` |
| 3 | Listado paginado de categorías | `200` |
| 4 | Edición parcial de categoría | `200` |
| 5 | Rechazo de `isActive` mediante `PATCH` general | `400` |
| 6 | Guarda fail-closed sin adaptador de productos | `409` |
| 7 | Consulta posterior que confirma que la categoría no fue modificada | `200` |
| 8 | Creación de proveedor con CUIT válido | `201` |
| 9 | Rechazo de CUIT duplicado | `409` |
| 10 | Rechazo de CUIT con dígito verificador inválido | `400` |
| 11 | Edición parcial de proveedor | `200` |
| 12 | Baja lógica de proveedor | `200` |
| 13 | Reactivación del proveedor | `200` |
| 14 | Búsqueda de proveedores por razón social | `200` |
| 15 | Listado de proveedores con filtro `isActive=false` | `200` |
| 16 | Rechazo de `POST /api/suppliers` sin `X-CSRF-Token` | `403` |

El punto 6 confirma únicamente el comportamiento **fail-closed por ausencia de adaptador**; **no** verifica la integración real con productos, que sigue siendo responsabilidad de `04-productos`. El punto 7 confirma que el rechazo no escribió cambios.

**No ejecutado manualmente** (no se afirma que se haya probado en Swagger UI): filtros combinados (`q` + `isActive` + paginación en una sola solicitud), CSRF alterado/expirado/de otra sesión, ausencia de sesión (`401`), `404` por id inexistente o inválido, `500`, `DELETE`, duplicado contra categoría/proveedor inactivo, múltiples ausencias de CUIT, unicidad de razón social/email/teléfono, distinción "Cafe"/"Café" y concurrencia. Algunos de esos casos están cubiertos por las pruebas automáticas descritas más abajo, pero **no** se ejecutaron manualmente y así se declara.

### Verificación automática y de consistencia

- **Comandos ejecutados y salida relevante:**
  - `npm test` (línea base antes de implementar): 94/94 aprobadas, 0 fallidas, 0 omitidas.
  - `node --test tests/unit/catalogValidation.test.js tests/unit/categoryService.test.js tests/unit/supplierService.test.js`: 19/19 aprobadas tras corregir el arnés de dobles y el conteo de rutas de OpenAPI.
  - `node --test tests/integration/catalogCategories.test.js tests/integration/catalogSuppliers.test.js`: 18/18 aprobadas contra Atlas en bases aisladas, con CSRF real de `02-auth` y dobles del puerto.
  - `node -e "import('./src/docs/openapi.js')…"`: 22 operaciones totales, 10 de catálogos en 6 rutas, sin texto `DELETE` ni `422`; `security` de 1 entrada en `GET` y 2 en altas/ediciones.
  - Consistencia de contrato: la spec delta declara 5 endpoints de categorías y 5 de proveedores; los archivos `src/routes/category.routes.js` y `src/routes/supplier.routes.js` registran exactamente esas 5+5 rutas; OpenAPI documenta las mismas 10 operaciones con `operationId` único. No hay diferencias entre implementación, especificación y Swagger.
  - `grep -rnE "\bDELETE\b|422|deleteOne|findByIdAndDelete|deleteMany" src/<archivos de catálogos>`: sin coincidencias. En `src/` solo aparecen `DELETE` en `CORS_METHODS` de `01-base` y `422` en el mapa genérico de `errorHandler.js`, ambos preexistentes.
  - `grep -c '^### Requirement:' …` → 18; `grep -c '^#### Scenario:' …` → 50.
  - `npm test` (re-ejecutado en el cierre): `tests 130`, `suites 6`, `pass 130`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, `duration_ms 16141.3329` (~16,1 s; última pasada tras el archivado).
  - `grep -c '^- \[x\]' openspec/changes/archive/2026-11-21-03-catalogos/tasks.md` → 43; `grep -c '^- \[ \]'` → 0.
  - `openspec validate 03-catalogos` (antes del archivado): `Change '03-catalogos' is valid`.
  - `openspec validate 03-catalogos --strict` (antes del archivado): `Change '03-catalogos' is valid`.
  - `openspec validate --specs` (tras sincronizar la spec): `✓ spec/autenticacion-usuarios` con una advertencia preexistente de `overview` (Purpose todavía sin rellenar), `✓ spec/base-servidor` y `✓ spec/categorias-proveedores`; `Totals: 3 passed, 0 failed (3 items)`. La advertencia pertenece a una spec archivada de `02-auth`, no a 03, y **no se modificó** por estar fuera del alcance.
  - `openspec status --change 03-catalogos` (antes del archivado): 4/4 artefactos completos, `isComplete true`.
  - `openspec list` (antes del archivado): `03-catalogos ✓ Complete` (43/43 tareas); tras el archivado desaparece de la lista activa y `04-productos` … `10-entrega` siguen en `0/N`.
  - `git diff --check`: sin errores; solo advertencias de Windows sobre LF→CRLF en archivos modificados.
  - `git status --porcelain | grep -E "openspec/specs/|openspec/changes/(01-base|02-auth|04-productos|05-inventario|06-ventas|07-tickets|08-pedidos|09-reportes|10-entrega)/|src/.*(product|sale|order)"`: sin coincidencias → no se modificaron specs archivadas ni módulos futuros.
  - `git status --short` (antes de preparar el commit): 7 modificados, 4 borrados por el traslado al archive, 2 directorios nuevos y 19 archivos nuevos; todos dentro del alcance de 03.
- **Pruebas pasadas/fallidas/no ejecutadas:** automáticas 130 aprobadas / 0 fallidas / 0 omitidas; manuales 16 satisfactorias / 0 fallidas / el resto no ejecutado (detallado arriba). La integración real del guarda, la concurrencia con productos y la advertencia de proveedores en pedidos **no** se declaran verificadas.
- **Desviaciones/ADR:** ADR-024 a ADR-029 aplicados. Los conflictos `409` con `details` se construyen con `new HttpError(409, 'CONFLICT', message, details)` porque el helper `conflict()` no acepta `details`; `src/utils/httpError.js` quedó intacto. La traducción de errores al sobre de ADR-008 la hace el `createErrorHandler` global de `01-base`, no cada controlador: estos solo validan, delegan y dejan propagar el error. El middleware de sesión se llama `authenticate` en `02-auth` (la tarea lo resume como `requireAuth`). `src/app.js` y `src/services/index.js` se extendieron solo para registrar routers, controladores y servicios nuevos; no se alteraron contratos, middleware ni specs de `01-base`/`02-auth`. Se registró además la nota de implementación sobre `isActive` en altas vs. `/status` en `reference/07-registro-de-decisiones.md`.
- **Pendientes para siguiente módulo:** conectar el adaptador real `hasActiveProducts` y la concurrencia entre productos y categorías en `04-productos`; advertencia por proveedor principal inactivo en `08-pedidos`. `02-auth` y `03-catalogos` ya están archivados; el cierre se hizo con autorización explícita y commit local, sin push.

### Cierre y archivado (2026-11-21)

- Autorización del usuario para sincronizar specs, archivar oficialmente y realizar los commits necesarios; **solo commit local, sin push**.
- Se ejecutaron `openspec instructions archive --change "03-catalogos" --json`, `openspec status --change "03-catalogos" --json` y `openspec list --json`: 43/43 tareas, 4/4 artefactos completos y ninguna colisión en `archive/`.
- Se sincronizó la spec delta a `openspec/specs/categorias-proveedores/spec.md`: 18 requisitos, 50 escenarios, `## Purpose` copiado verbatim y sin encabezados `## ADDED/MODIFIED/REMOVED/RENAMED Requirements`.
- `openspec validate --specs`: 3/3 specs válidas; única advertencia preexistente en `spec/autenticacion-usuarios`, no modificada.
- `openspec validate --changes`: 7/7 cambios pendientes válidos; `03-catalogos` ya no figura como cambio activo.
- El historial se movió a `openspec/changes/archive/2026-11-21-03-catalogos/`; `proposal.md`, `design.md`, `tasks.md` (43/43) y la spec delta se conservan íntegros.
- `git diff --check`: sin errores; solo advertencias LF→CRLF de Windows. Revisión del índice: 30 archivos, sin `.env`, secretos, cookies ni tokens.
- Commit local realizado con la implementación, la documentación final, la spec principal y el archivado. Sin push.
