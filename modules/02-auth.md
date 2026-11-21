# Módulo 02 — Usuarios, roles y sesiones

**Estado:** implementado, verificado y archivado; cambio OpenSpec `02-auth` en `openspec/changes/archive/2026-11-21-02-auth/` | **Fecha:** 2026-11-21

**Objetivo:** JWT HS256 en cookie HTTPOnly revocable, sesiones de 8 h, CSRF firmado vinculado al `jti`, seed manual del primer administrador, perfil propio y gestión administrativa de empleados.

## Requisitos de origen

Consultar `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y el contrato `reference/03-contratos-api.md`. No se reinterpretaron permisos ni reglas aprobadas. Los 12 requisitos / 52 escenarios de `openspec/changes/02-auth/specs/autenticacion-usuarios/spec.md` se mantuvieron sin cambios.

## Correspondencia requisito → diseño → tareas → pruebas

| Requisito (spec) | Diseño / tareas | Pruebas que lo verifican |
|---|---|---|
| Modelo `User` y hash bcrypt | `user.model.js`, 1.3, 1.5 | `models.test.js`, `password.service.test.js`, login de `authFlows.test.js` |
| JWT en cookie + sesión persistida | `token.service.js`, `session.service.js`, 1.6, 1.8 | `token.service.test.js`, primer test de `authFlows.test.js` |
| Validación de credenciales | `auth.service.js`, 2.7 | `authFlows.test.js` (401 genérico, sin cookie, sin Session) |
| Autenticación de rutas | `authenticate.js`, 1.11 | `authFlows.test.js` (sin cookie, JWT alterado, revocada, inactiva, rutas públicas) |
| Autorización por roles | `authorize.js`, 2.10 | `authFlows.test.js` (seller 403 / admin 201) y `revocation.test.js` (rol desde MongoDB) |
| Logout y revocación actual | 2.11 | `authFlows.test.js` |
| Revocación total + último admin | `user.service.js`, `AdminIntegrity`, 1.10, 2.12–2.14, 2.25 | `revocation.test.js`, `concurrency.test.js`, `userService.transaction.test.js` |
| Perfil propio | 2.17 | `authFlows.test.js` |
| CRUD administrativo | 1.10, 1.12–1.13, 2.15–2.16 | `authFlows.test.js` |
| CSRF firmado y vinculado | `csrf.service.js`, `csrf.js`, 1.7, 1.11, 2.18–2.19, 2.23–2.24 | `csrf.service.test.js`, `authFlows.test.js` (ausente, alterado, expirado, otra sesión, CORS) |
| Límite estricto de login | `loginLimiter.js`, 2.20 | `authFlows.test.js` (429 + `Retry-After`, éxito no incrementa) |
| Validación y secretos | 1.2, 1.4, 1.16, 2.21 | `authEnv.test.js`, `validators.test.js`, `authFlows.test.js` (bodies y logs) |

Dependencia previa: `01-base` ya implementada, verificada y archivada. Sus 37 pruebas siguen pasando sin cambios de requisitos.

## Archivos modificados y creados

- **Dependencias:** `package.json`, `package-lock.json` (`bcryptjs ^3.0.3`, `jsonwebtoken ^9.0.3`, `cookie-parser ^1.4.7`), script `seed:admin`.
- **Configuración:** `src/config/env.js`, `.env.example`, `README.md`.
- **Modelos:** `src/models/user.model.js`, `session.model.js`, `adminIntegrity.model.js`.
- **Validadores y utilidades:** `src/validators/user.validator.js`, `src/utils/httpError.js`, `src/utils/transaction.js`.
- **Servicios:** `src/services/{index,password,token,csrf,session,auth,user}.service.js` (índice sin sufijo).
- **Middlewares:** `src/middlewares/{authenticate,authorize,csrf,loginLimiter}.js`.
- **Controladores y rutas:** `src/controllers/{auth,user}.controller.js`, `src/routes/{auth,user}.routes.js`.
- **Cableado:** `src/app.js`, `src/server.js`, `src/docs/openapi.js`.
- **Seed:** `scripts/seedAdmin.js`.
- **Pruebas:** 8 unitarias nuevas y 4 de integración nuevas, más `tests/helpers/buildAuthApp.js`. Se agregaron verificaciones automáticas de los ejemplos de error y `Retry-After` en `tests/integration/swagger.test.js`.
- **Seguimiento SDD:** `openspec/changes/02-auth/tasks.md`, este archivo y ADR-022/ADR-023 en `reference/07-registro-de-decisiones.md`.

## Decisiones de implementación relevantes

- `passwordHash` con `select: false`; los servicios lo piden explícitamente cuando comparan.
- `jsonwebtoken` v9 recibe `iat` y `exp` dentro del payload (no en `options`); HS256 y `exp - iat = 28800`.
- El token CSRF es `<nonce>.<exp>.<firma>` y su clave se deriva con `HMAC-SHA256(JWT_SECRET, "csrf-session|" + jti)`. El `jti` nunca viaja ni se registra.
- `XSRF-TOKEN`: `Path=/`, no HTTPOnly, `SameSite=Lax`, 8 h; `minimarket_session`: `Path=/api`, HTTPOnly, `SameSite=Lax`, `Secure` en producción, 8 h. `CSRF_COOKIE_DOMAIN` solo afecta a la cookie CSRF.
- `AdminIntegrity` se inicializa con `upsert` idempotente tolerando E11000. Toda reducción de administradores activos escribe `$inc` dentro de la transacción, aplica la mutación, cuenta admins activos con la misma sesión y aborta con 409 si el resultado sería cero. Reintento completo ante `TransientTransactionError`; sin locks ni TTL.
- Las operaciones que no reducen administradores (altas, reactivaciones, reset, datos personales) no escriben el documento de control.
- El seed es manual, idempotente por email y no sobrescribe hashes existentes.
- Desviaciones justificadas registradas en ADR-022 y ADR-023 (utilidades/container y aislamiento de bases de prueba). No se modificaron requisitos.

## Evidencia de verificación

- **Fecha:** 2026-11-21.
- **Comandos ejecutados (salida real):**
  - `npm install bcryptjs jsonwebtoken cookie-parser` → 17 paquetes agregados, 0 vulnerabilidades.
  - `npm test` → **tests 94 / pass 94 / fail 0 / skipped 0**. Incluye los 37 tests de `01-base` y las nuevas verificaciones de ejemplos de error y `Retry-After` en Swagger.
  - `node --test tests/integration/authFlows.test.js` → 17/17.
  - `node --test tests/integration/revocation.test.js` → 8/8.
  - `node --test tests/integration/concurrency.test.js` → 3/3, con dos reducciones simultáneas → `200` + `409` y un administrador activo.
  - `node --test tests/integration/seedAdmin.test.js` → 3/3, con el CLI ejecutado dos veces contra `minimarket_test_02_auth_seed`.
  - `node --test tests/unit/userService.transaction.test.js` → 1/1, reintento con recálculo de la invariante.
  - `openspec validate 02-auth` → `Change '02-auth' is valid`.
  - `openspec list` → antes del archivado `02-auth ✓ Complete`; tras el archivado ya no figura entre los cambios activos. Las 55 casillas se conservan en el archive.
  - `openspec list --specs` → `autenticacion-usuarios  requirements 12` y `base-servidor  requirements 11`.
  - `openspec validate --specs` → 2 specs válidos, 0 fallidos; advertencia esperada por el Purpose provisorio de `autenticacion-usuarios`.
  - `openspec validate --all --no-interactive` → 10 validaciones correctas, 0 fallidas.
  - `openspec validate --archived --no-interactive` → 2 cambios archivados válidos (`01-base` y `02-auth`), 0 fallidos.
  - `git diff --check` → sin errores de whitespace.
- **Pruebas pasadas/fallidas/no ejecutadas:** 94 aprobadas, 0 fallidas, 0 omitidas. No se declaran aprobadas verificaciones de navegador real, lectura desde `document.cookie` ni despliegue en subdominios.
- **Base de datos:** Atlas accesible; se usaron `minimarket_test_02_auth_flows`, `_revocation`, `_concurrency` y `_seed`. No se usó ni borró la base de desarrollo `minimarket`.
- **Evidencia de no secretos:** las respuestas contienen solo campos públicos; el logger usa redacción de `cookie`, `authorization`, `set-cookie`, `password`, `token`, `jwt` y `secret`. Los tests comparan bodies y logs contra contraseñas, hash, JWT, `jti` y `JWT_SECRET`.

## Archivado OpenSpec

- **Fecha:** 2026-11-21.
- **Procedimiento:** se verificó working tree limpio, artefactos `done`, 55/55 tareas, destino sin colisión y sincronización delta → main spec antes de mover el cambio.
- **Destino:** `openspec/changes/archive/2026-11-21-02-auth/`, conservando `proposal.md`, `design.md`, `tasks.md` y `specs/autenticacion-usuarios/spec.md`.
- **Especificación principal generada:** `openspec/specs/autenticacion-usuarios/spec.md` con 12 requirements y 0 headers delta. El delta no incluía `## Purpose`, por lo que el main spec conserva el Placeholder TBD y la validación emite la advertencia correspondiente.
- **Sin cambios:** no se modificó `01-base`, no se implementó `03-catalogos`, no se borró evidencia y no se realizó commit.

## Evidencia manual desde Swagger UI

- **Fecha:** 2026-11-21.
- **Alcance real:** flujo automatizado por el usuario desde Swagger UI, sin frontend ni navegador real. No se registran cookies ni tokens.
  1. `POST /api/auth/login` → HTTP 200; devuelve datos públicos del administrador, sin contraseña ni JWT.
  2. `GET /api/auth/me` con sesión iniciada → HTTP 200.
  3. `PATCH /api/auth/me` sin `X-CSRF-Token` → HTTP 403, código `FORBIDDEN`.
  4. `PATCH /api/auth/me` con `X-CSRF-Token` válido → HTTP 200, perfil actualizado.
  5. `POST /api/auth/logout` con CSRF válido → HTTP 200, mensaje `Sesión cerrada`.
  6. `GET /api/auth/me` después del logout, sin volver a iniciar sesión → HTTP 401, código `UNAUTHORIZED`.

Esta evidencia cubre la casilla 4.3 de `openspec/changes/02-auth/tasks.md` tal como fue ejecutada. No se atribuyen pruebas adicionales de navegador, lectura de `document.cookie`, subdominios ni frontend JS.

## Verificaciones manuales pendientes

- Validar en navegador el caso de subdominios con `CSRF_COOKIE_DOMAIN=.example.com` y HTTPS; dominios registrables distintos quedan fuera de este esquema.
- Ejecutar `npm run seed:admin` en el entorno de despliegue con credenciales reales provistas por el operador (nunca versionadas).
- Recordar que el contador del limitador de login es en memoria: no se comparte entre réplicas.

## Pendientes para siguiente módulo

Ninguno dentro de `02-auth`. El cambio quedó archivado el 2026-11-21; no se avanza a `03-catalogos` sin autorización explícita.
