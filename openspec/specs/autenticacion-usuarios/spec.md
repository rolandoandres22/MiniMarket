# autenticacion-usuarios Specification

## ## Purpose

Definir los requisitos de autenticación, autorización y gestión de usuarios de MiniMarket API, garantizando el acceso seguro mediante credenciales protegidas con bcryptjs, sesiones JWT revocables almacenadas en cookies HTTPOnly, protección CSRF y control de permisos según los roles de administrador y vendedor.

Esta capacidad también establece las reglas para la administración de empleados, la gestión del perfil propio, la revocación de sesiones y la protección de la integridad administrativa del sistema.

## Requirements

### Requirement: Modelo de usuario y contraseña hasheada
El sistema SHALL persistir cada usuario con `firstName`, `lastName`, `email` único normalizado a minúsculas, `passwordHash` generado con bcryptjs, `role` restringido a `admin` o `seller`, `isActive` y timestamps. El sistema SHALL NO devolver `passwordHash` ni ningún campo interno en las respuestas de la API.

#### Scenario: Contraseña almacenada como hash bcrypt
- **GIVEN** una contraseña válida enviada al crear un usuario
- **WHEN** se persiste el usuario
- **THEN** el campo `passwordHash` contiene un hash bcryptjs con salt
- **AND** la contraseña en claro no queda almacenada en ninguna colección

#### Scenario: Email duplicado
- **GIVEN** un usuario existente con un email determinado
- **WHEN** se intenta crear otro usuario con el mismo email, incluso con distinta capitalización
- **THEN** la respuesta es `409` con `error.code = "CONFLICT"`
- **AND** no se crea un segundo usuario

#### Scenario: Respuesta pública del usuario
- **GIVEN** cualquier respuesta que incluya un usuario
- **WHEN** el cliente lee el cuerpo
- **THEN** solo contiene `id`, `firstName`, `lastName`, `email`, `role`, `isActive`, `createdAt` y `updatedAt`
- **AND** no contiene `passwordHash`, `__v`, JWT, `jti` ni datos de sesión

### Requirement: Emisión de JWT y sesión persistida
El sistema SHALL firmar el JWT con HS256 y SHALL almacenarlo exclusivamente en una cookie HTTPOnly con vigencia de 8 horas, `Secure` en producción y `SameSite=Lax`. El sistema SHALL persistir la sesión con `jti` único y SHALL NO devolver el JWT ni el `jti` en el cuerpo de la respuesta.

#### Scenario: Login exitoso establece la cookie
- **GIVEN** credenciales válidas de un usuario activo
- **WHEN** se envía `POST /api/auth/login`
- **THEN** la respuesta es `200` con la representación pública del usuario
- **AND** la cabecera `Set-Cookie` incluye `minimarket_session`, `HttpOnly`, `Path=/api`, `SameSite=Lax`, `Max-Age=28800` y `Secure` en producción
- **AND** el cuerpo no contiene el JWT ni el `jti`

#### Scenario: Claims y duración del token
- **GIVEN** un login correcto en el instante `t`
- **WHEN** se decodifica el JWT de la cookie
- **THEN** el algoritmo es `HS256`
- **AND** `sub` es el identificador del usuario, `jti` es único, `role` es el rol del usuario y `exp - iat = 28800` segundos
- **AND** existe una `Session` con el mismo `jti` y `expiresAt` igual a `exp`

#### Scenario: Cookie no segura en desarrollo
- **GIVEN** `NODE_ENV=development`
- **WHEN** se emite la cookie de sesión
- **THEN** la cookie conserva `HttpOnly` y `SameSite=Lax`
- **AND** no incluye el atributo `Secure`

### Requirement: Validación de credenciales de login
El sistema SHALL autenticar comparando la contraseña enviada con el hash mediante bcryptjs. Ante email inexistente, contraseña incorrecta o usuario desactivado, SHALL responder `401` con el mismo código y mensaje genérico, sin revelar cuál condición falló ni establecer cookie de sesión.

#### Scenario: Credenciales válidas
- **GIVEN** un usuario activo con contraseña conocida
- **WHEN** se envía `POST /api/auth/login` con ese email y contraseña
- **THEN** la respuesta es `200` y se emite la cookie de sesión

#### Scenario: Contraseña incorrecta
- **GIVEN** un email existente y una contraseña errónea
- **WHEN** se intenta el login
- **THEN** la respuesta es `401` con `error.code = "UNAUTHORIZED"`
- **AND** no se emite ninguna `Set-Cookie` de sesión

#### Scenario: Email inexistente
- **GIVEN** un email no registrado
- **WHEN** se intenta el login
- **THEN** la respuesta es `401` con el mismo cuerpo que una contraseña incorrecta
- **AND** el mensaje no indica si el email existe

#### Scenario: Usuario desactivado
- **GIVEN** un usuario con `isActive = false`
- **WHEN** se intenta el login con credenciales correctas
- **THEN** la respuesta es `401` y no se crea ninguna `Session`

### Requirement: Autenticación de rutas protegidas
El sistema SHALL rechazar con `401` cualquier solicitud a una ruta protegida cuando falte la cookie, el JWT sea inválido o esté expirado, la `Session` no exista o esté revocada o expirada, o el usuario esté desactivado. El sistema SHALL dejar `GET /api/health` y la documentación como rutas públicas.

#### Scenario: Solicitud sin cookie
- **GIVEN** un cliente sin cookie de sesión
- **WHEN** solicita `GET /api/auth/me`
- **THEN** responde `401` con `error.code = "UNAUTHORIZED"`

#### Scenario: JWT modificado
- **GIVEN** una cookie de sesión cuyo JWT fue alterado
- **WHEN** se usa en una ruta protegida
- **THEN** la verificación de firma falla y la respuesta es `401`

#### Scenario: Sesión revocada antes de las 8 horas
- **GIVEN** un JWT vigente cuya `Session` tiene `revokedAt` completado
- **WHEN** se usa en una ruta protegida
- **THEN** la respuesta es `401` aunque no haya transcurrido `exp`

#### Scenario: Usuario desactivado con sesión iniciada
- **GIVEN** un JWT y una `Session` vigentes de un usuario luego desactivado
- **WHEN** intenta usar un endpoint protegido
- **THEN** la sesión se rechaza con `401`

#### Scenario: Salud pública
- **GIVEN** un cliente sin cookie y con un JWT inválido
- **WHEN** solicita `GET /api/health` y `GET /api/docs.json`
- **THEN** ambas respuestas son `200` y no exigen autenticación

### Requirement: Autorización por roles
El sistema SHALL responder `403` con `error.code = "FORBIDDEN"` cuando el usuario autenticado carezca del rol requerido, y SHALL tomar el rol efectivo del usuario persistido en MongoDB y no únicamente del claim del JWT.

#### Scenario: Vendedor intenta crear empleado
- **GIVEN** un usuario autenticado con rol `seller`
- **WHEN** envía `POST /api/users`
- **THEN** la respuesta es `403` con `error.code = "FORBIDDEN"`
- **AND** no se crea ningún usuario

#### Scenario: Administrador crea empleado
- **GIVEN** un usuario autenticado con rol `admin`
- **WHEN** envía `POST /api/users` con datos válidos
- **THEN** la respuesta es `201` con el usuario creado sin datos sensibles

#### Scenario: Rol cambiado en la base
- **GIVEN** un token emitido con rol `admin` y un usuario que luego pasó a `seller`
- **WHEN** usa el token anterior
- **THEN** la sesión fue revocada y la respuesta es `401`
- **AND** cualquier autorización posterior se basa en el rol leído de MongoDB

### Requirement: Logout y revocación de la sesión actual
El sistema SHALL revocar el `jti` de la sesión actual en `POST /api/auth/logout` y SHALL eliminar la cookie de sesión del cliente. La cookie eliminada SHALL NO autenticar solicitudes posteriores.

#### Scenario: Logout revoca la sesión
- **GIVEN** un usuario autenticado con una `Session` vigente
- **WHEN** envía `POST /api/auth/logout` con la defensa CSRF requerida
- **THEN** la respuesta es `200`
- **AND** la `Session` correspondiente queda con `revokedAt` completado
- **AND** la cabecera `Set-Cookie` expira `minimarket_session`

#### Scenario: Reutilización de la cookie después del logout
- **GIVEN** un logout ya ejecutado
- **WHEN** se reenvía la misma cookie a una ruta protegida
- **THEN** la respuesta es `401`

### Requirement: Revocación de todas las sesiones
El sistema SHALL revocar todas las sesiones activas del usuario, en la misma operación atómica que la mutación que las origina, cuando ocurra cualquiera de estos eventos: desactivación del usuario, cambio de rol, restablecimiento de contraseña por un administrador o cambio de contraseña propia. El cambio de contraseña propia SHALL revocar también la sesión que lo solicita.

#### Scenario: Desactivación revoca todas las sesiones
- **GIVEN** un usuario con varias `Session` vigentes
- **WHEN** un administrador lo desactiva mediante `PATCH /api/users/:id/status`
- **THEN** todas sus sesiones quedan con `revokedAt` completado
- **AND** cualquier token anterior recibe `401`

#### Scenario: Cambio de rol revoca todas las sesiones
- **GIVEN** un usuario con sesiones vigentes
- **WHEN** un administrador cambia su rol
- **THEN** todas sus sesiones quedan revocadas

#### Scenario: Restablecimiento de contraseña revoca todas las sesiones
- **GIVEN** un usuario con sesiones vigentes
- **WHEN** un administrador restablece su contraseña mediante `PATCH /api/users/:id/password`
- **THEN** todas sus sesiones quedan revocadas
- **AND** la respuesta no incluye la nueva contraseña en claro

#### Scenario: Cambio de contraseña propia
- **GIVEN** un usuario autenticado con varias sesiones
- **WHEN** envía `PATCH /api/auth/change-password` con su contraseña actual y una nueva válida
- **THEN** el hash se actualiza con bcryptjs
- **AND** todas sus sesiones, incluida la actual, quedan revocadas
- **AND** la cookie se expira y el cliente debe iniciar sesión nuevamente

#### Scenario: Contraseña actual incorrecta
- **GIVEN** un usuario autenticado
- **WHEN** envía `PATCH /api/auth/change-password` con una contraseña actual errónea
- **THEN** la respuesta es `401` y no se modifica el hash ni se revocan sesiones

#### Scenario: Último administrador activo no se desactiva
- **GIVEN** un único usuario con rol `admin` y `isActive = true`
- **WHEN** un administrador intenta desactivarlo o quitarle el rol
- **THEN** la respuesta es `409` con `error.code = "CONFLICT"`
- **AND** el usuario conserva su rol y sigue activo

#### Scenario: Conflicto de escritura serializa dos operaciones reductoras
- **GIVEN** exactamente dos administradores activos y dos peticiones simultáneas para desactivar o degradar a cada uno
- **WHEN** ambas transacciones escriben sobre el mismo documento de control de integridad administrativa dentro de la transacción
- **THEN** MongoDB detecta el conflicto de escritura y una transacción se confirma mientras la otra se aborta como `TransientTransactionError`
- **AND** la transacción reintentada vuelve a comprobar los administradores activos y responde `409 CONFLICT`
- **AND** el resultado final es `200` para una y `409` para la otra, quedando exactamente un administrador activo
- **AND** la operación exitosa revoca todas las sesiones del usuario afectado en la misma transacción

#### Scenario: Reintento transitorio recalcula la invariante
- **GIVEN** una transacción reductora que recibe un `TransientTransactionError` por conflicto de escritura
- **WHEN** se reintenta la transacción completa
- **THEN** se vuelve a escribir el documento de control, se vuelve a contar los administradores activos y se vuelve a evaluar la mutación
- **AND** no se omiten comprobaciones ni se toman decisiones de la intento anterior
- **AND** la invariante de al menos un administrador activo se verifica en la versión más reciente de los datos

#### Scenario: Documento de control propio de 02-auth
- **GIVEN** la colección de control de integridad administrativa definida por `02-auth`
- **WHEN** se ejecuta una operación que reduce administradores activos
- **THEN** la escritura de control ocurre en esa colección propia del módulo, sin depender de `Counter` ni de claves de otros módulos
- **AND** no se usan locks con vencimiento temporal ni liberación manual

### Requirement: Perfil propio
El sistema SHALL permitir al usuario autenticado consultar su perfil mediante `GET /api/auth/me` y editar únicamente `firstName` y `lastName` mediante `PATCH /api/auth/me`. Estas rutas SHALL NO permitir cambiar `role`, `isActive` ni `email`.

#### Scenario: Consulta del perfil
- **GIVEN** un usuario autenticado
- **WHEN** solicita `GET /api/auth/me`
- **THEN** responde `200` con su representación pública

#### Scenario: Edición de datos propios
- **GIVEN** un usuario autenticado
- **WHEN** envía `PATCH /api/auth/me` con `firstName` y `lastName` válidos
- **THEN** responde `200` con los datos actualizados
- **AND** su rol, estado y email permanecen sin cambios

### Requirement: Gestión administrativa de empleados
El sistema SHALL exponer el CRUD de empleados exclusivamente para el rol `admin` según el contrato `/api/users`, SHALL rechazar el registro público y SHALL responder `404` cuando el identificador solicitado no exista.

#### Scenario: Sin registro público
- **GIVEN** un cliente no autenticado
- **WHEN** envía `POST /api/users`
- **THEN** la respuesta es `401` y no se crea ningún usuario

#### Scenario: Listado con paginación
- **GIVEN** un administrador autenticado y varios usuarios
- **WHEN** solicita `GET /api/users?page=2&limit=10`
- **THEN** responde `200` con la página solicitada y metadatos de paginación
- **AND** los valores inválidos de `page` o `limit` se rechazan con `400`

#### Scenario: Detalle inexistente
- **GIVEN** un administrador autenticado
- **WHEN** solicita `GET /api/users/:id` con un identificador inexistente
- **THEN** la respuesta es `404` con `error.code = "NOT_FOUND"`

#### Scenario: Edición administrativa
- **GIVEN** un administrador autenticado
- **WHEN** envía `PATCH /api/users/:id` con datos válidos
- **THEN** responde `200` con la representación pública actualizada
- **AND** si el cambio incluye `role`, se revocan todas las sesiones de ese usuario

### Requirement: Protección CSRF en mutaciones autenticadas
El sistema SHALL exigir un token CSRF firmado y vinculado criptográficamente al `jti` de la sesión en toda mutación bajo `/api`, transmitido en la cookie `XSRF-TOKEN` con `Path=/` y repetido en `X-CSRF-Token`. El `jti` SHALL NO exponerse en el token ni en respuestas. El servidor SHALL verificar HMAC-SHA256 con `JWT_SECRET` en tiempo constante y SHALL rechazar con `403` todo token ausente, alterado, expirado o de otra sesión.

#### Scenario: Mutación con token válido
- **GIVEN** un usuario autenticado con una cookie `XSRF-TOKEN` vigente
- **WHEN** envía una mutación con igual valor en `X-CSRF-Token`
- **THEN** el servidor recalcula la firma usando el `jti` de la sesión autenticada
- **AND** la solicitud se procesa normalmente

#### Scenario: Falta la cabecera CSRF
- **GIVEN** un usuario autenticado con cookie de sesión y cookie `XSRF-TOKEN`
- **WHEN** envía una mutación sin `X-CSRF-Token`
- **THEN** la respuesta es `403` con `error.code = "FORBIDDEN"`
- **AND** no se realiza la mutación

#### Scenario: Token CSRF alterado o expirado
- **GIVEN** una mutación autenticada con un valor manipulado o con `exp` vencido en el token
- **WHEN** el servidor verifica la firma
- **THEN** la respuesta es `403` y la mutación se rechaza

#### Scenario: Emisión del token al hacer login
- **GIVEN** un login correcto que crea una sesión con `jti`
- **WHEN** se prepara la respuesta
- **THEN** se emite la cookie `XSRF-TOKEN`, no HTTPOnly, `Path=/`, `SameSite=Lax`, `Secure` en producción, con vigencia de 8 horas
- **AND** la firma del token se deriva con el `jti` de esa sesión, sin incluirlo en el token
- **AND** el token no se devuelve en el cuerpo JSON

#### Scenario: Uso del token por un futuro frontend en el mismo host
- **GIVEN** un frontend servido en `/` del mismo host que la API, incluido el caso de desarrollo `localhost:5173` con API en `localhost:3000`
- **WHEN** realiza una mutación autenticada
- **THEN** lee `XSRF-TOKEN` de `document.cookie` gracias a `Path=/` y lo envía en `X-CSRF-Token`
- **AND** la cookie JWT `minimarket_session` sigue siendo HTTPOnly con `Path=/api`, ilegible por JavaScript y enviada solo a `/api`

#### Scenario: Frontend en otro subdominio del mismo dominio
- **GIVEN** frontend en `app.example.com` y API en `api.example.com`
- **WHEN** `XSRF-TOKEN` se configura con `Domain=.example.com` y el frontend usa `credentials: 'include'`
- **THEN** `document.cookie` del frontend incluye el token por compartir dominio y `Path=/`
- **AND** `SameSite=Lax` permite enviarlo porque ambas son same-site; CORS debe autorizar el origen y la cabecera

#### Scenario: Dominios registrables distintos
- **GIVEN** frontend y backend en dominios registrables distintos
- **WHEN** se mantiene `SameSite=Lax`
- **THEN** el navegador no envía las cookies en peticiones cross-site y no existe un `Domain` válido para compartirlas
- **AND** este esquema no aplica: requiere despliegue same-site o un ADR nuevo con `SameSite=None; Secure` y entrega alternativa del token

#### Scenario: CORS no otorga acceso a cookies
- **GIVEN** un origen incluido en `CORS_ORIGINS`
- **WHEN** el frontend intenta leer cookies de otro dominio
- **THEN** no puede hacerlo: CORS solo habilita cabeceras y exposición de respuestas, nunca el jar de cookies de otro host

#### Scenario: Token vinculado a la sesión
- **GIVEN** dos sesiones vigentes A y B del mismo usuario, cada una con su `XSRF-TOKEN`
- **WHEN** se usa el token de A junto con la cookie de sesión de B en una mutación
- **THEN** la respuesta es `403` porque la firma se recalcula con el `jti` de B
- **AND** no se realiza la mutación

#### Scenario: No exposición del jti
- **GIVEN** el token CSRF emitido en el login y todas las respuestas de la API
- **WHEN** se inspeccionan cookie, cabeceras y cuerpos
- **THEN** el token contiene únicamente `nonce`, `exp` y `firma`, sin el `jti`
- **AND** ninguna respuesta expone el `jti` de la sesión

#### Scenario: Login exento de token
- **GIVEN** un cliente sin sesión autenticada
- **WHEN** envía `POST /api/auth/login`
- **THEN** no se exige `X-CSRF-Token` porque no existe aún una sesión que proteger
- **AND** la defensa se apoya en `SameSite=Lax` y en los orígenes CORS explícitos

### Requirement: Limitación estricta de intentos de login
El sistema SHALL aplicar un limitador específico a `POST /api/auth/login`, independiente del límite global de `/api`, con un máximo por defecto de 5 intentos fallidos por IP en 15 minutos y configuración mediante variables de entorno. Al superarlo SHALL responder `429` con el sobre de error y la cabecera `Retry-After`.

#### Scenario: Exceso de intentos fallidos
- **GIVEN** una IP con 5 intentos fallidos de login en la ventana
- **WHEN** realiza un sexto intento
- **THEN** la respuesta es `429` con `error.code = "RATE_LIMITED"`
- **AND** incluye `Retry-After` y no se evalúan credenciales

#### Scenario: Intento exitoso dentro de la ventana
- **GIVEN** una IP con intentos fallidos acumulados
- **WHEN** realiza un login correcto antes de agotar el límite
- **THEN** el contador de fallos no sigue creciendo para esaIP
- **AND** se emite la cookie de sesión

### Requirement: Validación de entradas y protección de información sensible
El sistema SHALL validar email, contraseña y datos de usuario antes de cualquier operación, devolviendo `400` con `error.code = "VALIDATION_ERROR"` y `details` por campo inválido. El sistema SHALL NO devolver ni registrar en claro contraseñas, hashes, JWT, `jti` ni secretos.

#### Scenario: Email inválido
- **GIVEN** un cuerpo con un email sin formato válido
- **WHEN** se envía a una ruta de login o creación de usuario
- **THEN** la respuesta es `400` con un detalle asociado al campo `email`

#### Scenario: Contraseña inválida
- **GIVEN** una contraseña con menos de 8 caracteres, más de 72 bytes o sin letras y dígitos
- **WHEN** se envía al crear o cambiar una contraseña
- **THEN** la respuesta es `400` con un detalle asociado al campo `password` o `newPassword`

#### Scenario: Datos de usuario inválidos
- **GIVEN** un `role` fuera de `admin`/`seller`, un nombre vacío o un `isActive` no booleano
- **WHEN** se envía a una ruta de usuarios
- **THEN** la respuesta es `400` con `VALIDATION_ERROR` y `details` por campo

#### Scenario: Ausencia de secretos en respuestas y logs
- **GIVEN** operaciones correctas y fallidas de login, logout y cambio de contraseña
- **WHEN** se inspeccionan cuerpos de respuesta y logs estructurados
- **THEN** no aparecen contraseñas en claro, `passwordHash`, JWT, `jti`, cookies ni `JWT_SECRET`
- **AND** se conserva el sobre uniforme `{ error: { code, message, details } }` definido en `01-base`
