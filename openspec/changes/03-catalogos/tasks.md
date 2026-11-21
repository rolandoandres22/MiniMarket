# Tareas: Catálogos de categorías y proveedores

## Implementación
- [ ] Category con nombre único normalizado y descripción opcional.
- [ ] Supplier con CUIT y datos comerciales; validar duplicados.
- [ ] CRUD y listados paginados con `req.query`; `:id` params.
- [ ] Bajas lógicas con permisos de ambos roles.
- [ ] Integrar bloqueo real de baja de categoría con productos activos cuando exista Product.
- [ ] Swagger, casos de error 409, tests.
- [ ] Dos categorías normalizadas duplicadas no se aceptan.
- [ ] Un producto activo bloquea baja de categoría.
- [ ] Registros inactivos conservan referencias históricas.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/categorias-proveedores/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/03-catalogos.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
