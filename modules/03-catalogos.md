# Módulo 03 — Categorías y proveedores

**Estado:** pendiente | **Objetivo:** CRUD con validaciones, bajas lógicas e índices únicos.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Category con nombre único normalizado y descripción opcional.
- [ ] Supplier con CUIT y datos comerciales; validar duplicados.
- [ ] CRUD y listados paginados con `req.query`; `:id` params.
- [ ] Bajas lógicas con permisos de ambos roles.
- [ ] Integrar bloqueo real de baja de categoría con productos activos cuando exista Product.
- [ ] Swagger, casos de error 409, tests.

## Pruebas de aceptación
- [ ] Dos categorías normalizadas duplicadas no se aceptan.
- [ ] Un producto activo bloquea baja de categoría.
- [ ] Registros inactivos conservan referencias históricas.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
