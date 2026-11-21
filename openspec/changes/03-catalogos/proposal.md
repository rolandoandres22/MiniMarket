# Propuesta: Catálogos de categorías y proveedores

## Por qué
Implementar el módulo 03 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Category con nombre único normalizado y descripción opcional.
- Supplier con CUIT y datos comerciales; validar duplicados.
- CRUD y listados paginados con `req.query`; `:id` params.
- Bajas lógicas con permisos de ambos roles.
- Integrar bloqueo real de baja de categoría con productos activos cuando exista Product.
- Swagger, casos de error 409, tests.
- Dos categorías normalizadas duplicadas no se aceptan.
- Un producto activo bloquea baja de categoría.
- Registros inactivos conservan referencias históricas.

## Impacto
- Capacidad OpenSpec: `categorias-proveedores`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/03-catalogos.md`.
- Dependencia previa: `02-auth` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
