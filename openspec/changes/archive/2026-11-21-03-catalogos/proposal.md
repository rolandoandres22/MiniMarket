# Propuesta: Catálogos de categorías y proveedores

## Why

`01-base` y `02-auth` ya están implementados, verificados y archivados, pero la API todavía no ofrece los catálogos que `04-productos` necesitará como dependencia. La documentación actual de `03-catalogos` es demasiado genérica para implementarla y probarla sin ambigüedades.

## What Changes

- Alta, consulta, edición y baja lógica de categorías y proveedores; **no se implementa `DELETE` ni borrado físico**.
- Modelo `Category` con `name`, `nameNormalized`, `description?`, `isActive`, `createdAt` y `updatedAt`. El nombre original se conserva para visualización; el normalizado se usa para unicidad global, incluyendo inactivos.
- Normalización de nombres: `trim`, Unicode NFKC, minúsculas y colapso de espacios internos, sin eliminar la distinción entre caracteres acentuados y no acentuados.
- Modelo `Supplier` con `businessName`, `cuit?`, `phone?`, `email?`, `address?`, `notes?`, `isActive`, `createdAt` y `updatedAt`. CUIT con o sin guiones, normalizado a 11 dígitos y validado por dígito verificador; índice único parcial solo cuando está informado, incluyendo inactivos.
- Unicidad de CUIT ausente, `null` o vacío representada por un único estado de ausencia que permite múltiples proveedores. No se exige unicidad de `businessName`, `email` ni teléfono.
- Baja lógica exclusivamente mediante `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status` con cuerpo `{ "isActive": boolean }`, con desactivación y reactivación, sin cascadas ni reasignaciones automáticas. Las rutas generales de edición rechazan `isActive` con `400`.
- Listados paginados con `page`, `limit`, filtro opcional `isActive`, búsqueda opcional `q` y orden estable.
- Todo autenticado; `admin` y `seller` pueden operar. Todas las mutaciones exigen CSRF según `02-auth`.
- Contrato HTTP explícito: `201`, `200`, `400`, `401`, `403`, `404`, `409` y `500`; sin `422`.
- Regla documentada: una categoría con productos activos no puede desactivarse. En 03 se prepara un puerto inyectable **fail-closed**: sin adaptador real, la desactivación se rechaza con `409 CONFLICT` y un detalle explícito, sin modificar datos; las pruebas usan dobles que devuelven `true` o `false`. La desactivación permanece restringida hasta conectar el adaptador real. La integración real y la coordinación de concurrencia con creación/activación de productos corresponden a `04-productos`.
- Los proveedores inactivos pueden permanecer referenciados. La advertencia al crear pedidos y la selección de otro proveedor activo pertenecen a `08-pedidos`.

## Capabilities

### New Capabilities

- `categorias-proveedores`: contrato de comportamiento de categorías y proveedores, incluyendo normalización, unicidad, validaciones, baja lógica, listados, permisos y compatibilidad con referencias históricas.

### Modified Capabilities

- Ninguna. Las capacidades `base-servidor` y `autenticacion-usuarios` se consumen como dependencias, no se modifican.

## Impact

- Ficha: `modules/03-catalogos.md`.
- Fuentes de verdad: `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md` y `reference/06-plan.md`.
- Dependencia previa: `02-auth` aplicado, probado y archivado.
- Dependencias diferidas: integración real de la guarda de categoría con `Product` en `04-productos`; advertencia y selección de proveedor activo en pedidos en `08-pedidos`.
- Este cambio NO está implementado. No archivar antes de verificar las pruebas y la evidencia.
