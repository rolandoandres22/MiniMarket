# Módulo 03 — Categorías y proveedores

**Estado:** pendiente | **Objetivo:** alta, consulta, edición y baja lógica de catálogos con validaciones, unicidad, listados paginados y trazabilidad de referencias. Sin `DELETE` ni borrado físico.

## Requisitos de origen

Consultar `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md` y `reference/06-plan.md`. No reinterpretar permisos ni reglas aprobadas. El contrato ejecutable de este módulo es la spec delta `openspec/changes/03-catalogos/specs/categorias-proveedores/spec.md` (18 requisitos, 50 escenarios).

## Diseño

Detalle técnico en `openspec/changes/03-catalogos/design.md`. Resumen:

- **Modelos:** `Category` (`name`, `nameNormalized`, `description?`, `isActive`, timestamps) e `Supplier` (`businessName`, `cuit?`, `phone?`, `email?`, `address?`, `notes?`, `isActive`, timestamps).
- **Unicidad:** índice único global sobre `nameNormalized`, incluyendo inactivos; índice único parcial sobre `cuit` informado, incluyendo inactivos. Sin unicidad de `businessName`, `email` ni teléfono.
- **Normalización:** nombres con `trim`, NFKC, minúsculas y colapso de espacios, conservando acentos; CUIT con o sin guiones, 11 dígitos y dígito verificador; ausente/`null`/`""` → único estado de ausencia.
- **Permisos:** las diez rutas exigen sesión válida; `admin` y `seller` pueden operar; toda mutación exige CSRF de `02-auth`.
- **Estado:** `isActive` es opcional en el alta (default `true`); para modificarlo, solo `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status` aceptan `{ "isActive": boolean }`. Las ediciones generales lo rechazan con `400`.
- **Guarda fail-closed:** `hasActiveProducts(categoryId)` devuelve `true`, `false` o `unavailable`. Sin adaptador real, la desactivación se rechaza con `409 CONFLICT` y un detalle `{ field: 'isActive', message: 'Verificación de productos activos no disponible' }`; nunca se asume ausencia de productos.
- **Errores:** `201`, `200`, `400`, `401`, `403`, `404`, `409`, `500`, con el sobre de ADR-008 y detalles `{ field, message }`. Sin `422`.
- **Listados:** `{ items, page, limit, total, totalPages }`, `page=1`, `limit=20` (máx. 100), filtro `isActive`, búsqueda `q`, orden `createdAt` desc con desempate por `_id`.

### Dependencias previas y diferidas

- Previa: `02-auth` aplicado, probado y archivado. Se consumen sus capacidades sin modificarlas.
- Diferida a `04-productos`: integración real del adaptador de productos activos y coordinación de concurrencia con creación/activación de productos. En 03 solo existe un puerto inyectable probado con dobles; **la desactivación de categorías permanece restringida hasta conectar el adaptador real y la garantía completa no se declara verificada en 03**.
- Diferida a `08-pedidos`: advertencia por proveedor principal inactivo y selección manual de otro proveedor activo. En 03 solo se conservan las referencias históricas.

## Tareas de implementación

- [ ] Modelos, normalización, validadores e índices de `Category` y `Supplier`.
- [ ] Servicios, puerto inyectable de productos activos y controladores delgados.
- [ ] Diez rutas del contrato con autenticación, roles y CSRF en mutaciones.
- [ ] Listados paginados con filtros, búsqueda y orden estable.
- [ ] Baja lógica y reactivación sin cascadas ni reasignaciones.
- [ ] Swagger, README y `.env.example` verificado sin variables nuevas.

## Pruebas de aceptación

- [ ] Dos categorías normalizadas iguales, incluyendo inactivas, se rechazan con `409`.
- [ ] Nombres con acentos distintos no colisionan; la normalización conserva el original para visualización.
- [ ] CUIT con y sin guiones se normaliza; dígito verificador inválido da `400`; duplicado informado da `409`; múltiples ausencias son válidas.
- [ ] No se exige unicidad de razón social, email ni teléfono.
- [ ] `admin` y `seller` operan catálogos; sin sesión `401`; sin CSRF válido en mutación `403`; `GET` sin CSRF `200`.
- [ ] La guarda de categoría rechaza con `409` la baja cuando el puerto inyectado informa productos activos; la integración real queda para 04.
- [ ] Sin adaptador de productos activos, la desactivación se rechaza con `409 CONFLICT` y el detalle de verificación no disponible; no se escriben cambios.
- [ ] `isActive` enviado por `PATCH /api/categories/:id` o `PATCH /api/suppliers/:id` se rechaza con `400`; el estado solo cambia por `/status`.
- [ ] Proveedor referenciado puede desactivarse conservando ObjectIds, sin cascadas ni reasignación.
- [ ] Listados devuelven el envelope acordado, validan parámetros y mantienen orden estable.
- [ ] Errores usan el sobre acordado; sin `422`, `stack`, tokens ni secretos.

## Evidencia de verificación (llenar por el agente)

- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
