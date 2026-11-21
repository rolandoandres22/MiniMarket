# Tareas: Autenticación, sesiones y gestión de empleados

## 1. Implementación (código)
- [x] 1.1 Agregar `bcryptjs`, `jsonwebtoken` y `cookie-parser` a `package.json` e instalar las versiones que se fijen en ese momento.
- [x] 1.2 Ampliar `src/config/env.js` con `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_FIRST_NAME`, `SEED_ADMIN_LAST_NAME`, `LOGIN_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_WINDOW_MS` y `CSRF_COOKIE_DOMAIN` (opcional, vacío por defecto), con validación y defaults; sin imprimir valores secretos.
- [x] 1.3 Implementar `src/models/user.model.js`, `src/models/session.model.js` y `src/models/adminIntegrity.model.js` con los campos, índices únicos, TTL y serialización pública del diseño.
- [x] 1.4 Implementar `src/validators/user.validator.js` para email, contraseña, nombres, rol, `isActive` y paginación; errores con `field` y `message`.
- [x] 1.5 Implementar `src/services/password.service.js` con bcryptjs (costo 10, límite de 72 bytes y hash dummy para emails inexistentes).
- [x] 1.6 Implementar `src/services/token.service.js`: firma HS256 con `sub`, `jti`, `role`, `iat` y `exp` de 8 h; verificación restringida a HS256.
- [x] 1.7 Implementar `src/services/csrf.service.js`: emisión `<nonce>.<exp>.<firma>`, derivación de `csrfKey = HMAC-SHA256(JWT_SECRET, "csrf-session|" + jti)` sin incluir el `jti` en el token, y comparación en tiempo constante.
- [x] 1.8 Implementar `src/services/session.service.js`: alta, búsqueda por `jti`, revocación individual y `revokeAllForUser`.
- [x] 1.9 Implementar `src/services/auth.service.js`: login, logout, perfil, cambio de contraseña propia y revocación de todas las sesiones.
- [x] 1.10 Implementar `src/services/user.service.js` y `src/models/adminIntegrity.model.js`: CRUD administrativo, normalización de email; para desactivar/degradar admins, escribir `$inc` en el documento único `AdminIntegrity` dentro de la transacción Mongoose, aplicar la mutación prevista, contar admins activos y abortar con 409 si sería cero; si es válido, modificar usuario y revocar sesiones en la misma transacción. Reintentar la transacción completa ante `TransientTransactionError`. Sin locks con vencimiento ni liberación manual.
- [x] 1.11 Implementar `src/middlewares/authenticate.js`, `authorize.js`, `csrf.js` y `loginLimiter.js` según el diseño.
- [x] 1.12 Implementar `src/controllers/auth.controller.js` y `src/controllers/user.controller.js`, traduciendo entrada/salida sin lógica de negocio.
- [x] 1.13 Implementar `src/routes/auth.routes.js` y `src/routes/user.routes.js`, aplicando `authenticate`, `authorize`, `csrf` y `loginLimiter` donde corresponda.
- [x] 1.14 Modificar `src/app.js` para registrar `cookie-parser`, agregar `X-CSRF-Token` a `allowedHeaders` de CORS y montar los routers sin globalizar auth ni CSRF.
- [x] 1.15 Crear `scripts/seedAdmin.js`: lee variables de entorno, valida datos, crea el primer `admin` de forma idempotente por email y no sobrescribe contraseñas existentes.
- [x] 1.16 Verificar que ninguna respuesta incluya `passwordHash`, JWT, `jti`, cookies ni `__v`, y que los logs sigan redactando credenciales.

## 2. Pruebas automatizadas (`node:test` + Supertest)
- [x] 2.1 Crear `tests/helpers/buildAuthApp.js` sobre `createApp(options)`, con servicios inyectables y base de prueba aislada; sin tocar la base de desarrollo.
- [x] 2.2 Unitarias de `password.service`: hash bcrypt, comparación correcta/incorrecta y rechazo de contraseña mayor a 72 bytes.
- [x] 2.3 Unitarias de `token.service`: claims, HS256, `exp - iat = 28800`, `jti` único y rechazo de tokens alterados o con otro algoritmo.
- [x] 2.4 Unitarias de `csrf.service`: token válido, firma alterada, expirado y comparación en tiempo constante.
- [x] 2.5 Unitarias de validadores: email inválido, contraseña corta/larga/sin dígito, nombres vacíos, rol inválido y paginación inválida.
- [x] 2.6 Integración: login correcto devuelve 200, `minimarket_session` HTTPOnly con `Path=/api`, SameSite=Lax y Secure en producción; `XSRF-TOKEN` no HTTPOnly con `Path=/`, sin JWT ni `jti` en el cuerpo.
- [x] 2.7 Integración: contraseña incorrecta, email inexistente y usuario desactivado devuelven 401 con el mismo cuerpo y sin cookie.
- [x] 2.8 Integración: rutas protegidas rechazan 401 sin cookie, con JWT alterado, con sesión revocada y con usuario desactivado.
- [x] 2.9 Integración: `/api/health`, `/api/docs` y `/api/docs.json` siguen públicos.
- [x] 2.10 Integración: seller recibe 403 en `POST /api/users` y admin recibe 201.
- [x] 2.11 Integración: logout revoca el `jti` actual, expira la cookie y la reutilización da 401.
- [x] 2.12 Integración: desactivación, cambio de rol, reset de contraseña y cambio propio revocan todas las sesiones antes de las 8 h.
- [x] 2.13 Integración: cambio de contraseña propia con contraseña actual errónea devuelve 401 y no revoca sesiones.
- [x] 2.14 Integración: intentar desactivar o degradar al último administrador activo devuelve 409 y no modifica el usuario.
- [x] 2.15 Integración: `POST /api/users` sin autenticación devuelve 401; email duplicado devuelve 409; `:id` inexistente devuelve 404.
- [x] 2.16 Integración: `GET /api/users` pagina con `req.query` y rechaza parámetros inválidos con 400.
- [x] 2.17 Integración: `GET` y `PATCH /api/auth/me` actualizan solo nombre y apellido propios.
- [x] 2.18 Integración: mutaciones sin `X-CSRF-Token`, con token alterado o expirado devuelven 403 y no modifican datos.
- [x] 2.19 Integración: login no exige token CSRF y emite uno nuevo.
- [x] 2.20 Integración: sexto intento fallido de login devuelve 429 con `RATE_LIMITED` y `Retry-After`; un login correcto no incrementa el contador.
- [x] 2.21 Integración: bodies y logs no contienen contraseñas, `passwordHash`, JWT, `jti` ni `JWT_SECRET`.
- [x] 2.22 Verificación del seed: ejecutar `scripts/seedAdmin.js` dos veces contra la base de prueba; la segunda no duplica ni sobrescribe el hash.
- [x] 2.23 Unitarias/integración: token CSRF de sesión A rechazado con cookie de sesión B del mismo usuario; verificar que token y respuestas no exponen `jti`.
- [x] 2.24 Integración: `XSRF-TOKEN` se emite con `Path=/` y se lee desde un frontend en `/`; `minimarket_session` permanece HTTPOnly con `Path=/api`; documentar `CSRF_COOKIE_DOMAIN` para subdominios.
- [x] 2.25 Integración: con dos administradores activos, dos peticiones simultáneas para desactivar/degradar a cada uno producen exactamente un `200` y un `409`, quedando un administrador activo y con revocación de sesiones en la operación exitosa; forzar un `TransientTransactionError` y verificar que el reintento recalcula la invariante desde los datos más recientes.
- [x] 2.26 Ejecutar `npm test` y registrar salida real; no marcar pruebas no ejecutadas.

## 3. Documentación (Swagger, README y `.env.example`)
- [x] 3.1 Ampliar `src/docs/openapi.js` con `securitySchemes` para la cookie de sesión y la cabecera `X-CSRF-Token`.
- [x] 3.2 Documentar las 11 rutas del módulo con parámetros `req.params`/`req.query`, body, respuestas 2xx/4xx/5xx, cookies y ejemplos.
- [x] 3.3 Documentar en Swagger el mecanismo CSRF y cómo el futuro frontend debe leer `XSRF-TOKEN` y enviar `X-CSRF-Token`.
- [x] 3.4 Documentar esquemas `UserPublic`, `Session` (solo para fines de contrato, sin exponer `jti` en respuestas) y errores 400/401/403/404/409/429.
- [x] 3.5 Actualizar `.env.example` con las variables de seed, del limitador de login y `CSRF_COOKIE_DOMAIN`, sin credenciales reales.
- [x] 3.6 Actualizar `README.md` con instalación de dependencias, seed del administrador, variables nuevas, rutas de auth, CSRF y pruebas.
- [x] 3.7 Verificar que no se agregaron secretos, contraseñas ni tokens a archivos versionados.

## 4. Verificación SDD y evidencia
- [x] 4.1 Confirmar que la implementación satisface todos los escenarios de `specs/autenticacion-usuarios/spec.md` de este cambio.
- [x] 4.2 Verificar compatibilidad: los 37 tests de `01-base` siguen pasando con `createApp()` sin opciones nuevas obligatorias.
- [x] 4.3 Verificación manual con Swagger: login, cookie, perfil, mutación con y sin token CSRF, logout y 401 posterior. **(flujo ejecutado desde Swagger UI; sin navegador/frontend real)**
- [x] 4.4 Completar la ficha `modules/02-auth.md` con fecha, archivos, comandos, resultados y limitaciones reales.
- [x] 4.5 Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md` sin alterar requisitos aprobados.
- [x] 4.6 Revisar diff y dependencias antes de archivar; no archivar con pruebas críticas fallidas.
