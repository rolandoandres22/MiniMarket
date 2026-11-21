# Diseño: Autenticación, sesiones y gestión de empleados

## Alcance y dependencias

- Dependencia previa: `01-base`, ya implementada, verificada y archivada. Se reutilizan `createApp(options)`, `loadEnv`, `createLogger`, el middleware global de errores, el 404, Helmet, CORS, el limitador global y Pino.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md` y `modules/02-auth.md`.
- Alcance: modelos `User` y `Session`, autenticación con JWT en cookie, sesiones revocables, CSRF, autorización por roles, perfil propio, gestión administrativa de empleados y seed manual del primer administrador.
- Fuera de alcance: catálogos, productos, inventario, ventas, pedidos, tickets, reportes, `BusinessSettings`, frontend, ARCA y pagos. No se crean modelos ni rutas de esos módulos.

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/models/user.model.js` | Esquema `User`, índice único de email, validadores de esquema |
| `src/models/session.model.js` | Esquema `Session`, índice único de `jti`, TTL de `expiresAt` |
| `src/models/adminIntegrity.model.js` | Documento único `AdminIntegrity` de `02-auth` para el conflicto de escritura; sin vencimiento |
| `src/validators/user.validator.js` | Validadores explícitos de email, contraseña, nombres, rol y paginación |
| `src/services/password.service.js` | `hashPassword` y `comparePassword` con bcryptjs |
| `src/services/token.service.js` | Firma y verificación JWT HS256; generación de `jti` |
| `src/services/csrf.service.js` | Emisión y verificación del token CSRF firmado |
| `src/services/session.service.js` | Alta, búsqueda y revocación de `Session` |
| `src/services/auth.service.js` | Login, logout, perfil y cambio de contraseña propia |
| `src/services/user.service.js` | CRUD administrativo, guarda del último administrador activo |
| `src/controllers/auth.controller.js` | HTTP de `/api/auth` |
| `src/controllers/user.controller.js` | HTTP de `/api/users` |
| `src/middlewares/authenticate.js` | Cookie → JWT → sesión → usuario activo; pobla `req.user` |
| `src/middlewares/authorize.js` | Verificación de rol desde el usuario persistido |
| `src/middlewares/csrf.js` | Exige token CSRF en mutaciones autenticadas |
| `src/middlewares/loginLimiter.js` | Limitador estricto de `POST /api/auth/login` |
| `src/routes/auth.routes.js` | Rutas de autenticación y perfil |
| `src/routes/user.routes.js` | Rutas administrativas de empleados |
| `scripts/seedAdmin.js` | Creación idempotente del primer administrador desde entorno |
| `src/config/env.js` | Ampliación con variables de seed, CSRF y límite de login |
| `src/app.js` | Registro de `cookie-parser`, rutas y cabecera CSRF en CORS |
| `src/docs/openapi.js` | `securitySchemes`, rutas, esquemas y respuestas del módulo |

## Modelos e índices

### User

| Campo | Tipo | Regla |
|---|---|---|
| `firstName` | String | Obligatorio, 1–50 caracteres después de `trim` |
| `lastName` | String | Obligatorio, 1–50 caracteres después de `trim` |
| `email` | String | Obligatorio, normalizado a minúsculas, único, formato válido, máximo 254 |
| `passwordHash` | String | Obligatorio, hash bcryptjs, nunca serializado |
| `role` | String | `enum: ['admin', 'seller']`, obligatorio |
| `isActive` | Boolean | Obligatorio, default `true` |
| `createdAt` / `updatedAt` | Date | `timestamps: true` |

- Índice único: `{ email: 1 }`.
- `toJSON` elimina `passwordHash`, `__v` y cualquier campo interno; expone `id` como `String`.
- No se agrega un campo de versión: la revocación por `jti` es la autoridad para sesiones.

### Session

| Campo | Tipo | Regla |
|---|---|---|
| `userId` | ObjectId | Ref `User`, obligatorio |
| `jti` | String | Obligatorio, único |
| `expiresAt` | Date | Obligatorio, igual al claim `exp` del JWT |
| `revokedAt` | Date | Opcional; presente indica sesión revocada |
| `createdAt` | Date | `timestamps: true` |

- Índice único: `{ jti: 1 }`.
- Índice de consulta: `{ userId: 1, revokedAt: 1 }`.
- TTL: `{ expiresAt: 1 }` con `expireAfterSeconds: 0`, alineado con la expiración del JWT.
- Logout y revocaciones completan `revokedAt`; no se borra el documento manualmente.

### AdminIntegrity

| Campo | Tipo | Regla |
|---|---|---|
| `_id` | String | Fijo `'admin-integrity'`; un único documento en la colección |
| `revision` | Number | Contador incrementado con `$inc` por cada operación reductora dentro de la transacción |

- Colección exclusiva de `02-auth`: no reutiliza `Counter` ni claves de módulos futuros.
- No tiene TTL, fecha de vencimiento ni campo de liberación: solo provoca el conflicto de escritura que MongoDB resuelve dentro de la transacción.

## Rutas, autorización y CSRF

| Método | Ruta | Acceso | CSRF | Respuesta de éxito |
|---|---|---|---|---|
| POST | `/api/auth/login` | público | No | 200, cookie de sesión + cookie `XSRF-TOKEN` |
| POST | `/api/auth/logout` | autenticado | Sí | 200, revoca `jti` actual y expira la cookie |
| GET | `/api/auth/me` | autenticado | No | 200, perfil público |
| PATCH | `/api/auth/me` | autenticado | Sí | 200, perfil actualizado |
| PATCH | `/api/auth/change-password` | autenticado | Sí | 200, revoca todas las sesiones |
| POST | `/api/users` | admin | Sí | 201, empleado creado |
| GET | `/api/users` | admin | No | 200, lista paginada |
| GET | `/api/users/:id` | admin | No | 200, detalle |
| PATCH | `/api/users/:id` | admin | Sí | 200; si cambia `role`, revoca todas las sesiones |
| PATCH | `/api/users/:id/password` | admin | Sí | 200, revoca todas las sesiones |
| PATCH | `/api/users/:id/status` | admin | Sí | 200, revoca todas al desactivar |

La única excepción a CSRF es el login, porque todavía no existe una sesión autenticada que proteger; se apoya en `SameSite=Lax` y en los orígenes CORS explícitos de `01-base`. No se agrega ningún endpoint fuera del contrato `reference/03-contratos-api.md`.

## Servicios y reglas

- `password.service`: `bcrypt.hash(password, 10)` y `bcrypt.compare`; límite de 72 bytes para evitar el truncamiento de bcrypt.
- `token.service`: `jwt.sign` con `JWT_SECRET`, `algorithm: 'HS256'`, `expiresIn: '8h'`, `jti` generado con `randomUUID`. `jwt.verify` restringe `algorithms: ['HS256']`. Claims: `sub`, `jti`, `role`, `iat`, `exp`.
- `session.service`: crea la `Session` con `expiresAt` derivado del mismo `exp`; `revoke(jti)` y `revokeAllForUser(userId)` completan `revokedAt` solo donde sea `null`.
- `auth.service`: valida credenciales con bcrypt; para email inexistente ejecuta una comparación con un hash dummy para evitar distinción por tiempo; responde siempre `401` genérico ante fallo.
- `user.service`: normaliza email y ejecuta cada operación reductora de administradores en una transacción Mongoose (Atlas con replica set, ya previsto en `reference/02-arquitectura.md`) con reintentos ante errores transitorios; la exclusión se detalla en "Concurrencia del último administrador".
- Guarda del último administrador: se detalla en la sección "Concurrencia del último administrador"; depende de un conflicto de escritura dentro de la transacción, no de un `countDocuments()` aislado ni de un lock temporal.

## Concurrencia del último administrador

Un `countDocuments()` dentro de una transacción no basta: dos transacciones podrían contar dos administradores activos y ambas proceder, dejando cero. Se descarta también un lock con vencimiento: si la primera transacción supera el TTL, otra podría adquirirlo mientras aún está en curso. La invariante "siempre existe al menos un administrador activo" se garantiza con un **conflicto de escritura dentro de transacciones MongoDB**, sin locks temporales ni liberación manual:

1. Se crea una colección propia de `02-auth`, `AdminIntegrity`, con un único documento `{ _id: 'admin-integrity', revision: Number }` inicializado en `revision: 0`. No depende de `Counter` ni de claves de otros módulos.
2. Toda operación que pueda reducir el número de administradores activos —desactivar un `admin` o cambiar un `admin` a `seller`— debe ejecutar, **dentro de la transacción**, una escritura sobre ese mismo documento, por ejemplo `updateOne({ _id: 'admin-integrity' }, { $inc: { revision: 1 } }, { upsert: true })`.
3. MongoDB garante que dos transacciones que escriben el mismo documento en la misma ventana no pueden confirmarse ambas: una obtiene el conflicto de escritura y recibe `TransientTransactionError`. El documento de control solo genera el conflicto; no guarda estado de lock.
4. Después de la escritura de control, y **dentro de la misma transacción**, se consulta cuántos usuarios `role: 'admin'` y `isActive: true` quedarían tras la mutación (la comprobación usa la mutación prevista, aplicada dentro de la transacción antes del conteo).
5. Si el resultado sería cero, se aborta la transacción y se responde `409 CONFLICT`, sin modificar el usuario ni las sesiones.
6. Si el resultado es al menos uno, se modifica el usuario y se revocan todas sus sesiones con `revokedAt` en la misma transacción; el commit confirma escritura de control, mutación y revocación de forma atómica.
7. Ante `TransientTransactionError` (u otros errores transitorios de conflict write), se reintenta **la transacción completa**: nueva escritura de control, nuevo conteo y nueva decisión. No se reutiliza la decisión ni el conteo del intento anterior, por lo que la comprobación siempre se hace sobre la versión más reciente de los datos.
8. No hay TTL de lock, ni `sequence` de vencimiento, ni liberación en `finally`: el conflicto lo resuelve MongoDB y el estado se confirma o se descarta con la transacción.

La exclusión depende de las garantías ACID de MongoDB sobre escrituras concurrentes al mismo documento, no de memoria de proceso ni de temporizadores, por lo que funciona con varias instancias. Las operaciones que no reducen administradores (altas, reactivaciones, cambio de contraseña, datos personales) no escriben el documento de control. La modificación directa de la base fuera de la API queda fuera de la garantía y se registra como riesgo operativo.

## Middlewares

1. `authenticate`: lee `minimarket_session` con `cookie-parser`; verifica JWT; busca `Session` por `jti` y comprueba `revokedAt`/`expiresAt`; carga el usuario y exige `isActive`; compara el rol del token con el de la base (si difiere, considera la sesión inválida); expone `req.user` con datos públicos y `req.auth` con `{ jti, expiresAt }` para uso interno.
2. `authorize(...roles)`: lee el rol de `req.user` (obtenido de MongoDB) y responde `403 FORBIDDEN` si no está permitido. Se monta después de `authenticate`.
3. `csrf`: para métodos `POST`/`PUT`/`PATCH`/`DELETE` bajo `/api` con sesión autenticada, exige igualdad entre `X-CSRF-Token` y la cookie `XSRF-TOKEN`, deriva la clave con `req.auth.jti`, valida `exp` y firma, y responde `403 FORBIDDEN` ante cualquier fallo.
4. `loginLimiter`: `windowMs` de 15 minutos y `limit` de 5, configurables por `LOGIN_RATE_LIMIT_WINDOW_MS` y `LOGIN_RATE_LIMIT_MAX`; clave por IP (`req.ip`, respetando `TRUST_PROXY` de `01-base`); `skipSuccessfulRequests: true`; respuesta `429 RATE_LIMITED` con `Retry-After`. Se monta en la ruta de login, además del limitador global de 300/15 min.

## Mecanismo CSRF y contrato para el futuro frontend

1. Tras un login correcto, el servidor emite dos cookies:
   - `minimarket_session`: HTTPOnly, JWT de sesión, 8 h, `Path=/api`, `SameSite=Lax`, `Secure` en producción y sin `Domain` (host-only). JavaScript no puede leerla; el navegador la envía automáticamente solo a `/api`.
   - `XSRF-TOKEN`: no HTTPOnly, `Path=/` para que un frontend servido en `/` pueda leerla con `document.cookie`, `SameSite=Lax`, `Secure` en producción, vigencia de 8 h. Sin `Domain` por defecto; en despliegue por subdominios se configura `CSRF_COOKIE_DOMAIN` (por ejemplo `.example.com`).
2. El token tiene el formato `<nonce>.<exp>.<firma>`: `nonce` son 16 bytes aleatorios en base64url, `exp` es un unix timestamp en milisegundos y `firma` es `HMAC-SHA256(<nonce>.<exp>, csrfKey)` en base64url, donde `csrfKey = HMAC-SHA256(JWT_SECRET, "csrf-session|" + jti)`.
3. El `jti` NO viaja en el token ni en ninguna respuesta: solo se usa localmente para derivar `csrfKey`. Por eso un token emitido para la sesión A no sirve con la sesión B, aunque ambas sean del mismo usuario: el servidor deriva la clave con el `jti` de la sesión autenticada (`req.auth.jti`) y la firma no coincide.
4. El cliente lee `XSRF-TOKEN` de `document.cookie` y lo reenvía exactamente igual en `X-CSRF-Token` de cada mutación autenticada. No se devuelve en el cuerpo JSON.
5. El middleware `csrf` se monta después de `authenticate`: exige cookie y cabecera idénticas, valida formato y `exp`, deriva `csrfKey` con `req.auth.jti`, recalcula la firma y compara con `crypto.timingSafeEqual`. Ante cualquier fallo, `403 FORBIDDEN`.
6. `CORS_ORIGINS` debe incluir `X-CSRF-Token` en `allowedHeaders` y mantener `credentials: true`. CORS solo autoriza cabeceras y la exposición de respuestas al JavaScript: **no otorga acceso al jar de cookies de otro dominio**.
7. Topologías de despliegue:
   - **Mismo host, distinto puerto** (desarrollo: frontend `localhost:5173`, API `localhost:3000`): las cookies no distinguen puertos pero sí rutas; con `Path=/`, `document.cookie` del frontend ve `XSRF-TOKEN`. `Secure` permanece desactivado en http de desarrollo.
   - **Subdominios del mismo dominio registrable** (`app.example.com` → `api.example.com`): son same-site, por lo que `SameSite=Lax` permite enviar las cookies. Hay que fijar `Domain=.example.com` en `XSRF-TOKEN` y usar `credentials: 'include'`; ambas partes deben ir por HTTPS para que `Secure` funcione. La cookie JWT puede permanecer host-only en `api.example.com`.
   - **Dominios registrables distintos**: `SameSite=Lax` impide que el navegador envíe cookies en peticiones cross-site y no existe un `Domain` válido para compartirlas. Este esquema **no aplica**: exige despliegue same-site o un ADR nuevo con `SameSite=None; Secure` y una entrega alternativa del token (por ejemplo, una cabecera `X-CSRF-Token` leída de `GET /api/auth/me` y guardada en memoria).
8. Si el token expira o falta, el frontend debe iniciar sesión nuevamente; no se agrega un endpoint de refresco. El logout expira ambas cookies.

## Validación de entradas

| Campo | Regla |
|---|---|
| `email` | `trim`, minúsculas, formato `local@dominio.tld`, máximo 254 caracteres |
| `password` / `newPassword` | 8–72 bytes, al menos una letra y un dígito |
| `currentPassword` | Cadena no vacía; se compara con bcrypt |
| `firstName` / `lastName` | `trim`, 1–50 caracteres |
| `role` | Solo `admin` o `seller` |
| `isActive` | Booleano estricto |
| `page` / `limit` | Enteros positivos; `limit` máximo 100 |

Se implementan validadores explícitos propios en `src/validators`, sin incorporar una librería adicional. Los errores usan `400 VALIDATION_ERROR` con `details: [{ field, message }]`, coherente con ADR-008.

## Manejo de errores y respuesta

| Situación | Estado | `error.code` |
|---|---|---|
| Credenciales inválidas, cookie ausente, JWT/sesión inválida, usuario desactivado | 401 | `UNAUTHORIZED` |
| Rol insuficiente, token CSRF inválido o ausente | 403 | `FORBIDDEN` |
| Email duplicado, último administrador activo | 409 | `CONFLICT` |
| Identificador de usuario inexistente | 404 | `NOT_FOUND` |
| Entrada inválida | 400 | `VALIDATION_ERROR` |
| Exceso de intentos de login | 429 | `RATE_LIMITED` |

Se reutiliza íntegramente `src/middlewares/errorHandler.js`; no se crea un formato nuevo. Las respuestas públicas de usuario contienen solo `id`, `firstName`, `lastName`, `email`, `role`, `isActive`, `createdAt` y `updatedAt`.

## Compatibilidad con `01-base`

- `createApp(options)` sigue siendo una fábrica pura: se ampliará con opciones inyectables (`models`, `services`, `loginLimiter` y `cookieOptions`) sin cambiar las existentes, de modo que los 37 tests actuales sigan pasando.
- `GET /api/health`, `/api/docs` y `/api/docs.json` permanecen públicos: los middlewares de auth y CSRF se montan solo en los routers que corresponden.
- Se reutilizan el sobre de error, los códigos de ADR-008, el `requestId`, Pino con redacción de `cookie`/`set-cookie`/`password`/`token`/`jwt` y el cierre ordenado. No se registran JWT, `jti`, contraseñas ni cookies.
- El limitador global de 300 solicitudes/15 min se mantiene; el de login es adicional y más estricto.
- Helmet, CSP relajada solo en `/api/docs` y CORS con orígenes explícitos no se modifican, salvo para agregar `X-CSRF-Token` a `allowedHeaders`.
- `JWT_SECRET` ya es obligatorio desde `01-base`; no se crea un segundo secreto.

## Dependencias a incorporar en la implementación

- `bcryptjs` (hash y comparación).
- `jsonwebtoken` (firma y verificación HS256).
- `cookie-parser` (lectura de cookies; la escritura se hace con `res.cookie`).

No se incorpora librería CSRF ni de validación: el token se implementa con `node:crypto` y las validaciones son explícitas, para mantener el código explicable en defensa oral. Las versiones se fijarán al instalar, durante la fase de implementación.

## Pruebas previstas (detalle en `tasks.md`)

- Unitarias: password bcrypt, emisión/verificación JWT, CSRF firmado y vinculado al `jti`, validadores, escritura de control en `AdminIntegrity`, reintento transaccional y guarda del último administrador.
- Integración con Supertest: login y cookie, 401/403, revocación en logout/desactivación/rol/reset/cambio propio, CSRF, límite de login, CRUD de usuarios, concurrencia sobre los últimos administradores y ausencia de secretos en respuestas y logs.
- Las pruebas que requieran MongoDB usarán una base de prueba aislada; si no hay base compatible, se reportará la limitación sin declarar aprobado.

## Decisiones registradas

ADR-001 (CSRF), ADR-016 (JWT y cookie), ADR-017 (sesiones, revocación y último administrador), ADR-018 (bcrypt y validación), ADR-019 (seed), ADR-020 (límite de login) y ADR-021 (códigos de error y datos sensibles) en `reference/07-registro-de-decisiones.md`.
