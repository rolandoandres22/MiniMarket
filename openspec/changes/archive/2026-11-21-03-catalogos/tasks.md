# Tareas: Catálogos de categorías y proveedores

Las 43 casillas se marcaron tras implementar y verificar cada tarea. La evidencia concreta (comandos, salidas, pruebas y limitaciones) está en `modules/03-catalogos.md`. Cada tarea incluye su propia verificación.

## Implementación

### Modelos y validación

- [x] Crear `src/models/category.model.js` con `name`, `nameNormalized`, `description`, `isActive`, timestamps e índice único global sobre `nameNormalized`. Verificar que el índice limite también a categorías inactivas.
- [x] Crear el normalizador de nombres (`trim`, NFKC, minúsculas, colapso de espacios) y aplicarlo al derivar `nameNormalized`, conservando `name` original. Verificar con "  Lácteos  " → "lácteos" y "Cafe" ≠ "Café".
- [x] Crear `src/validators/category.validator.js` con `name` 1–100, `description` hasta 500, `isActive` booleano opcional solo en alta y rechazo de campos desconocidos. Verificar `400 VALIDATION_ERROR` con `details`.
- [x] Crear `src/models/supplier.model.js` con `businessName`, `cuit`, `phone`, `email`, `address`, `notes`, `isActive`, timestamps e índice único parcial sobre `cuit` informado. Verificar que cubre inactivos y permite múltiples ausencias.
- [x] Crear el normalizador/validador de CUIT: quitar guiones y espacios, exigir 11 dígitos, verificar dígito verificador y convertir ausente/`null`/`""` a un único estado de ausencia. Verificar con `20-12345678-6` y con un dígito incorrecto.
- [x] Crear `src/validators/supplier.validator.js` con `businessName` 1–150, `phone` 1–30, `email` válido hasta 254, `address` 1–200, `notes` hasta 1000 y rechazo de campos desconocidos. Verificar que no se exige unicidad de razón social, email ni teléfono.

### Servicios, puerto y rutas

- [x] Crear `src/services/activeProductQuery.js` con el contrato `hasActiveProducts(categoryId)` y tres resultados: `true`, `false` u `unavailable`. La implementación por defecto SHALL devolver `unavailable` sin referenciar una colección `Product`. Verificar que nunca devuelve `false` por omisión.
- [x] Crear `src/services/category.service.js` con alta, detalle, edición, baja/reactivación, guarda inyectable y traducción de duplicados a `409`. Verificar que `true` da `409` por producto activo y que `unavailable` da `409 CONFLICT` con el detalle de verificación no disponible, sin escribir cambios.
- [x] Rechazar con `400 VALIDATION_ERROR` cualquier `isActive` enviado a `PATCH /api/categories/:id` o `PATCH /api/suppliers/:id`, con detalle `{ field: 'isActive', message }`. Verificar que ambas ediciones generales conservan el estado y que solo las rutas `/status` lo modifican con `{ "isActive": boolean }`.
- [x] Crear `src/services/supplier.service.js` con alta, detalle, edición, baja/reactivación y traducción de duplicados de CUIT a `409`. Verificar que la baja no reasigna referencias.
- [x] Crear `src/controllers/category.controller.js` y `src/controllers/supplier.controller.js` como capa HTTP delgada que delega en los servicios y traduce errores al sobre de ADR-008. Verificar que no contienen reglas de negocio.
- [x] Crear `src/routes/category.routes.js` y `src/routes/supplier.routes.js` con las diez rutas del contrato, `requireAuth` en todas y middleware CSRF en `POST`/`PATCH`. Verificar que no aparece `DELETE`.
- [x] Implementar el listado paginado con envelope `{ items, page, limit, total, totalPages }`, defaults `page=1`/`limit=20`, máximo `100`, filtro `isActive`, búsqueda `q` de hasta 100 caracteres y orden `createdAt` descendente con desempate por `_id`. Verificar los mismos parámetros en ambos catálogos.
- [x] Integrar los servicios y el puerto en `src/services/index.js` y en las opciones de `createApp(options)` para permitir el doble de prueba. Verificar que la app siga siendo importable sin conexión.
- [x] Asegurar que un `:id` con formato inválido produce `400` y uno inexistente `404`. Verificar que ninguno derive en `500`.
- [x] Confirmar que no se introducen `DELETE`, borrado físico ni código `422` en rutas, servicios, validadores u OpenAPI. Verificar con búsqueda textual en el diff.

## Pruebas

- [x] Agregar pruebas unitarias de normalización de categoría: mayúsculas, espacios, NFKC y conservación de acentos. Verificar los cuatro casos de la spec.
- [x] Agregar pruebas unitarias de unicidad de `nameNormalized`, incluyendo duplicado contra categoría inactiva y distinción "Cafe"/"Café". Verificar `409` y ausencia de escritura.
- [x] Agregar pruebas unitarias de límites de `name` y `description` y de `name` obligatorio. Verificar `400` con detalle por campo.
- [x] Agregar pruebas unitarias de CUIT con y sin guiones, dígito verificador inválido, longitud incorrecta y estados de ausencia. Verificar que solo se persisten los 11 dígitos válidos.
- [x] Agregar pruebas unitarias de unicidad parcial de CUIT, duplicado contra inactivo y aceptación de razones sociales, emails y teléfonos repetidos. Verificar `409` solo para CUIT informado.
- [x] Agregar pruebas unitarias de límites de `businessName`, `phone`, `email`, `address` y `notes`. Verificar `400` y que no se persiste el cambio inválido.
- [x] Agregar pruebas unitarias del guarda de categoría con dobles que devuelven `true` y `false`. Verificar `409` sin modificación y `200` con solo productos inactivos.
- [x] Agregar una prueba específica de ausencia del adaptador de productos activos. Verificar que la desactivación responde `409 CONFLICT` con el detalle de verificación no disponible, que `isActive` sigue `true` y que no se escribe ningún cambio.
- [x] Agregar pruebas de integración que envíen `isActive` por `PATCH /api/categories/:id` y `PATCH /api/suppliers/:id`. Verificar `400` con detalle para `isActive` y que el estado permanece intacto en ambos recursos.
- [x] Agregar pruebas unitarias de paginación, filtro `isActive`, búsqueda `q` y orden estable. Verificar defaults, `limit=101` → `400`, `totalPages` y repetibilidad del orden.
- [x] Agregar pruebas de integración con Supertest para las cinco rutas de categorías con `admin` y `seller`. Verificar `201`/`200` y el contrato de respuesta.
- [x] Agregar pruebas de integración con Supertest para las cinco rutas de proveedores con `admin` y `seller`. Verificar `201`/`200` y el contrato de respuesta.
- [x] Agregar pruebas de `401` sin sesión, `403` con CSRF ausente, alterado, expirado o de otra sesión, y `200` en `GET` sin cabecera CSRF. Verificar que no se muta el recurso rechazado.
- [x] Agregar pruebas de `400`, `404`, `409` y `500` con el sobre `{ error: { code, message, details: [] } }`. Verificar ausencia de `stack`, tokens, cookies y secretos.
- [x] Agregar pruebas de baja y reactivación de categorías y proveedores. Verificar conservación del ObjectId, ausencia de cascadas y de reasignación automática.
- [x] Agregar una prueba de contrato sobre `openapi.js`. Verificar que documenta las diez operaciones, que `isActive` aparece solo en los cuerpos de `/status` y en el filtro de listados, y que no incluye `DELETE` ni `422`. Nota: la spec delta admite además `isActive?` opcional en el alta; esa parte del resumen se interpreta según la aclaración registrada en `reference/07-registro-de-decisiones.md`.
- [x] Ejecutar `npm test` y registrar resultados reales en la ficha. Verificar que las suites que requieran índices reales usen una base aislada y que, sin Atlas, se informe la omisión sin declarar aprobación.

## Documentación

- [x] Actualizar `src/docs/openapi.js` con los esquemas `Category`/`Supplier`, los parámetros `page`, `limit`, `isActive`, `q` y las respuestas `201`, `200`, `400`, `401`, `403`, `404`, `409`, `500`. Verificar que el JSON de OpenAPI siga siendo válido.
- [x] Verificar `.env.example` sin introducir variables nuevas para 03. Verificar que README documente las rutas, los roles, el CSRF en mutaciones y la baja lógica.
- [x] Verificar que `reference/07-registro-de-decisiones.md` contenga los ADR-024 a ADR-029 registrados en esta fase documental y agregar cualquier desviación nueva que surja al implementar. Verificar que no se alteren requisitos aprobados.
- [x] Completar `modules/03-catalogos.md` con fecha, archivos cambiados, comandos, salida relevante, pruebas pasadas/fallidas/no ejecutadas y limitaciones reales. Verificar que ninguna casilla se marque sin evidencia.

## Verificación SDD

- [x] Confirmar cobertura de los 18 requisitos y 50 escenarios de `specs/categorias-proveedores/spec.md`. Verificar trazabilidad requisito → diseño → tarea → prueba.
- [x] Ejecutar `openspec validate 03-catalogos`. Verificar salida sin errores.
- [x] Ejecutar `openspec status --change 03-catalogos` y `openspec list`. Verificar que el cambio siga en curso y que las tareas se marchen solo con evidencia real.
- [x] Revisar el diff completo. Verificar que no se modificaron `01-base`, `02-auth`, `04-productos` ni otros módulos futuros.
- [x] Confirmar que la evidencia NO declara verificadas la integración real del guarda ni la advertencia de proveedores en pedidos. Verificar que ambas aparecen como dependencias de `04-productos` y `08-pedidos`, y que la ausencia del adaptador se documenta como rechazo `409`, nunca como permiso de desactivación.
- [x] No archivar `03-catalogos` ni avanzar a `04-productos` sin autorización explícita. Verificar que el change permanezca en `openspec/changes/`.
