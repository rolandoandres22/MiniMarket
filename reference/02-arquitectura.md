# Diseño de arquitectura

- `src/app.js`: Express, CORS explícito con credenciales, seguridad, middlewares, Swagger y rutas.
- `src/server.js`: arranque/cierre limpio y conexión MongoDB.
- `src/config`: env validado, database, logger.
- `src/routes`: endpoint y autorización.
- `src/controllers`: HTTP delgados, traducen input/output.
- `src/services`: lógica comercial, transacciones Mongoose.
- `src/models`: esquemas, índices y referencias.
- `src/validators`: validaciones explícitas en entrada.
- `src/middlewares`: auth, roles, rate-limit, errores, 404.
- `src/utils`: helpers reutilizables (moneda, números, idempotencia).
- `src/docs`: Swagger/OpenAPI.
- `scripts/seedAdmin.js`, `tests/`, `.env.example`, `README.md`.

### Integridad
Transacciones con replica set (Atlas) para vender/cancelar/recibir/ajustar y registrar sus movimientos; concurrency control por escritura condicional / versión; índices únicos de barcode, email, jti, claves idempotentes; no usar `countDocuments()` como contador. Utilizar numeración atómica; si una transacción reintenta, evitar doble incremento comercial. Al auditar, relacionar `StockMovement` con origen y clave única cuando aplique. Los reportes no modifican registros.

### Contratos y errores
API JSON uniforme; status 201 creación, 200 consulta, 400 input inválido, 401 sin autenticación, 403 sin permiso, 404 no encontrado, 409 conflicto (estado, precio/stock cambiado, duplicado), 422 semántica inválida según norma del proyecto, 500 error inesperado sin exponer secretos. Documentar elección exacta en Swagger. `GET /api/health` básico. Fechas ISO UTC en API; interfaz futura podrá presentar hora Argentina.

### Seguridad
Cookie HTTPOnly, `Secure` en HTTPS, `SameSite` según arquitectura y protección anti-CSRF para endpoints que muten estado; no asumir que CORS previene CSRF. Sesiones persistidas, revocación inmediata por `jti`; hash bcrypt. Protección login con rate-limit, encabezados Helmet, Pino o Winston con campos sensibles redactados. Seed admin por variables de entorno.
