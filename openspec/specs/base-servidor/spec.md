# base-servidor Specification

## Purpose

Define la base ejecutable de MiniMarket API: una fábrica `createApp` importable sin efectos de red y un arranque que valida el entorno, conecta MongoDB y realiza un cierre controlado. Establece el contrato transversal de salud, seguridad HTTP con Helmet, CORS y limitación de tasa, logging estructurado con redacción de secretos, sobre uniforme de errores `404`/`500` y documentación OpenAPI/Swagger para los módulos posteriores.

## Requirements

### Requirement: Separación entre aplicación y arranque del servidor
El sistema SHALL exponer la aplicación Express como una fábrica `createApp(options)` en `src/app.js` que no abra puertos ni inicie conexiones a MongoDB, y SHALL concentrar el arranque, la conexión a la base y el cierre en `src/server.js`.

#### Scenario: La aplicación es importable sin efectos de red
- **GIVEN** el módulo `src/app.js`
- **WHEN** una prueba lo importa y ejecuta `createApp()` con opciones de prueba
- **THEN** obtiene una instancia de Express usable con Supertest
- **AND** no se abre ningún puerto ni se inicia una conexión a MongoDB

#### Scenario: El servidor escucha recién después de conectar
- **GIVEN** variables de entorno válidas y MongoDB disponible
- **WHEN** se ejecuta `npm start`
- **THEN** primero se establece la conexión con MongoDB
- **AND** solo después el servidor HTTP comienza a escuchar en `PORT`
- **AND** se registra un log estructurado de arranque sin secretos

### Requirement: Validación de variables de entorno al iniciar
El sistema SHALL validar la configuración antes de conectar a MongoDB o abrir el puerto. `MONGODB_URI` y `JWT_SECRET` SHALL ser obligatorias desde el módulo 01. Ante una configuración inválida, el proceso SHALL finalizar con código de salida distinto de cero, mensaje comprensible y sin imprimir valores secretos.

#### Scenario: Falta MONGODB_URI
- **GIVEN** un entorno sin `MONGODB_URI`
- **WHEN** se inicia el servidor
- **THEN** el proceso termina con código distinto de cero
- **AND** el mensaje indica que falta `MONGODB_URI`
- **AND** no se intenta conectar a MongoDB ni se abre el puerto

#### Scenario: Falta JWT_SECRET
- **GIVEN** un entorno con `MONGODB_URI` válida pero sin `JWT_SECRET`
- **WHEN** se inicia el servidor
- **THEN** el proceso termina con código distinto de cero
- **AND** el mensaje indica que falta `JWT_SECRET`
- **AND** no se muestra ningún valor de configuración

#### Scenario: URI de MongoDB con formato inválido
- **GIVEN** `MONGODB_URI` que no comienza con `mongodb://` ni `mongodb+srv://`
- **WHEN** se inicia el servidor
- **THEN** el proceso termina con código distinto de cero
- **AND** el mensaje identifica la variable inválida sin reproducir su valor

#### Scenario: Puerto inválido
- **GIVEN** `PORT` ausente, no numérico o fuera del rango 1–65535
- **WHEN** se valida la configuración
- **THEN** se usa `3000` si la variable está ausente
- **AND** se rechaza el arranque con error controlado si está presente pero es inválida

#### Scenario: JWT_SECRET demasiado corto
- **GIVEN** `JWT_SECRET` con menos de 32 caracteres
- **WHEN** se valida la configuración
- **THEN** el arranque se rechaza con error controlado
- **AND** el mensaje no incluye el valor del secreto

#### Scenario: Los secretos no se filtran en la salida de error
- **GIVEN** una configuración inválida que incluye `MONGODB_URI` con credenciales y `JWT_SECRET`
- **WHEN** el proceso falla al iniciar
- **THEN** ni la salida estándar ni la salida de error contienen la contraseña de la URI ni el valor de `JWT_SECRET`

### Requirement: Conexión MongoDB validada y fallo controlado
El sistema SHALL conectar con Mongoose antes de aceptar tráfico y SHALL finalizar de forma controlada si la conexión falla o excede el tiempo de espera, sin exponer credenciales ni trazas internas.

#### Scenario: MongoDB no disponible
- **GIVEN** una `MONGODB_URI` válida pero un servidor MongoDB inaccesible
- **WHEN** se inicia el servidor
- **THEN** la conexión agota el tiempo de espera configurado
- **AND** el proceso termina con código distinto de cero
- **AND** el log registra el fallo sin credenciales ni URI completa

#### Scenario: Conexión exitosa
- **GIVEN** una `MONGODB_URI` válida y MongoDB disponible
- **WHEN** se inicia el servidor
- **THEN** la conexión queda establecida
- **AND** el log informa el arranque con el nivel y los campos estructurados esperados

### Requirement: Endpoint de salud
El sistema SHALL exponer `GET /api/health` como endpoint público de liveness que responde `200` con JSON y no depende de autenticación ni de una consulta a la base.

#### Scenario: Salud con base conectada
- **GIVEN** la aplicación en ejecución y MongoDB conectado
- **WHEN** se solicita `GET /api/health`
- **THEN** responde `200` con `Content-Type: application/json`
- **AND** el cuerpo contiene `status`, `uptime`, `timestamp` ISO UTC y `dbState`
- **AND** `dbState` refleja el estado reportado por Mongoose

#### Scenario: Salud sin autenticación
- **GIVEN** un cliente sin cookie de sesión
- **WHEN** se solicita `GET /api/health`
- **THEN** responde `200` y no `401`
- **AND** no se devuelve información de configuración, versiones internas ni secretos

#### Scenario: Salud sin base de datos
- **GIVEN** la aplicación creada con Supertest y sin conexión a MongoDB
- **WHEN** se solicita `GET /api/health`
- **THEN** responde `200` porque es un chequeo de liveness
- **AND** `dbState` informa `disconnected`

### Requirement: Seguridad HTTP
El sistema SHALL aplicar Helmet, CORS con credenciales y orígenes explícitos, y limitación de tasa configurable sobre las rutas `/api`.

#### Scenario: Cabeceras de seguridad
- **GIVEN** cualquier respuesta de la API
- **WHEN** el cliente inspecciona las cabeceras
- **THEN** incluye al menos `X-Content-Type-Options: nosniff`, `X-Frame-Options` o su equivalente de Helmet y `Strict-Transport-Security` cuando corresponda al despliegue
- **AND** no se eliminan las protecciones del resto de la API para habilitar la documentación

#### Scenario: Origen permitido
- **GIVEN** un origen incluido en `CORS_ORIGINS`
- **WHEN** se realiza una petición con `Origin` y credenciales
- **THEN** la respuesta incluye `Access-Control-Allow-Origin` con ese origen exacto
- **AND** incluye `Access-Control-Allow-Credentials: true`

#### Scenario: Origen no permitido
- **GIVEN** un origen ausente de `CORS_ORIGINS`
- **WHEN** se realiza una petición con ese `Origin`
- **THEN** la respuesta no incluye `Access-Control-Allow-Origin`
- **AND** en ningún caso se responde con `Access-Control-Allow-Origin: *`

#### Scenario: Preflight
- **GIVEN** un origen permitido
- **WHEN** se envía `OPTIONS` con `Access-Control-Request-Method`
- **THEN** la respuesta es `204` o `200` con los métodos y cabeceras permitidos
- **AND** no requiere autenticación

#### Scenario: Producción sin orígenes configurados
- **GIVEN** `NODE_ENV=production` y `CORS_ORIGINS` vacía
- **WHEN** se valida la configuración
- **THEN** el arranque se rechaza con error controlado
- **AND** el mensaje indica que `CORS_ORIGINS` es obligatoria en producción

#### Scenario: Límite de tasa excedido
- **GIVEN** un límite configurado de `N` solicitudes por ventana
- **WHEN** un mismo cliente supera `N` solicitudes dentro de la ventana
- **THEN** la respuesta es `429` con el sobre de error `RATE_LIMITED`
- **AND** incluye la cabecera `Retry-After`

### Requirement: Formato uniforme de errores
Toda respuesta de error de la API SHALL usar el sobre `{ "error": { "code": "...", "message": "...", "details": [] } }`, con `details` como arreglo (vacío si no aplica). Las respuestas SHALL NOT incluir trazas, rutas internas, mensajes de excepción sin controlar ni secretos.

#### Scenario: Estructura del sobre
- **GIVEN** cualquier error HTTP generado por la API
- **WHEN** el cliente lee el cuerpo
- **THEN** existe `error.code` no vacío, `error.message` legible y `error.details` como arreglo
- **AND** el `Content-Type` es `application/json`

#### Scenario: Códigos reservados para módulos posteriores
- **GIVEN** el módulo 01 sin autenticación implementada
- **WHEN** se revisan los códigos de error documentados
- **THEN** `UNAUTHORIZED`, `FORBIDDEN` y `CONFLICT` están definidos en el contrato pero no se emiten todavía
- **AND** su uso queda para los módulos 02 en adelante

### Requirement: Manejo de rutas inexistentes
El sistema SHALL responder `404` con el sobre de error para cualquier ruta no registrada, sin depender de comodines incompatibles con Express 5.

#### Scenario: Ruta desconocida
- **GIVEN** una ruta que no existe en la aplicación
- **WHEN** se solicita con cualquier método HTTP
- **THEN** responde `404`
- **AND** el cuerpo usa `error.code = "NOT_FOUND"`
- **AND** no se expone la lista de rutas ni la ruta solicitada en un mensaje interno

#### Scenario: Ruta desconocida bajo /api
- **GIVEN** la ruta `/api/inexistente`
- **WHEN** se solicita `GET`
- **THEN** responde `404` con el mismo sobre que cualquier otra ruta desconocida

### Requirement: Manejo global de errores
El sistema SHALL centralizar los errores en un middleware global que distinga errores esperados de entrada de errores inesperados, registre el detalle en el servidor y devuelva al cliente un mensaje seguro.

#### Scenario: Error inesperado
- **GIVEN** una ruta de prueba que lanza una excepción
- **WHEN** se solicita
- **THEN** responde `500` con `error.code = "INTERNAL_ERROR"`
- **AND** el cuerpo no contiene `stack`, rutas de archivos ni el mensaje original de la excepción
- **AND** el log del servidor registra el error con identificador de petición

#### Scenario: JSON malformado
- **GIVEN** una petición con cuerpo JSON inválido a una ruta que lo procesa
- **WHEN** se envía
- **THEN** responde `400` con `error.code = "VALIDATION_ERROR"`
- **AND** `error.details` describe el problema sin trazas internas

#### Scenario: Error de negocio futuro
- **GIVEN** un error con código HTTP 4xx controlado
- **WHEN** llega al middleware global
- **THEN** se respeta el estado y el código definidos por el módulo que lo originó
- **AND** no se transforma en `500`

### Requirement: Logging estructurado y redacción
El sistema SHALL registrar logs en JSON mediante Pino, con nivel configurable e identificador de petición, y SHALL redactar cookies, cabeceras de autorización, contraseñas, tokens y secretos.

#### Scenario: Redacción de credenciales
- **GIVEN** una petición con `Authorization`, `Cookie` y un cuerpo con `password`
- **WHEN** se registra la petición
- **THEN** los valores sensibles se omiten o se redactan en el log
- **AND** no se registran cookies, tokens ni contraseñas en claro

#### Scenario: Correlación por petición
- **GIVEN** una petición que provoca un error
- **WHEN** se revisan el log y la respuesta
- **THEN** el log incluye un identificador de petición
- **AND** la respuesta no incluye trazas ni detalles internos; el identificador puede viajar en la cabecera `X-Request-Id`

### Requirement: Cierre controlado
El sistema SHALL manejar `SIGINT` y `SIGTERM` cerrando primero el servidor HTTP, luego la conexión a MongoDB y finalizando con código 0. Si el cierre excede el tiempo máximo, SHALL finalizar con código distinto de cero. El cierre SHALL ser idempotente.

#### Scenario: Cierre ordenado
- **GIVEN** el servidor en ejecución con MongoDB conectado
- **WHEN** se recibe `SIGINT` o `SIGTERM`
- **THEN** deja de aceptar nuevas conexiones
- **AND** cierra la conexión a MongoDB
- **AND** finaliza con código 0 y registra el evento

#### Scenario: Señal repetida
- **GIVEN** un cierre en curso
- **WHEN** se recibe una segunda señal
- **THEN** no se ejecuta un segundo cierre ni se produce un error no controlado

#### Scenario: Cierre demorado
- **GIVEN** un cierre que no completa dentro del tiempo máximo configurado
- **WHEN** se agota el plazo
- **THEN** el proceso finaliza con código distinto de cero
- **AND** el log indica el cierre forzado sin secretos

### Requirement: Documentación Swagger inicial
El sistema SHALL publicar la especificación OpenAPI 3.0.3 en `/api/docs.json` y la interfaz Swagger UI en `/api/docs`, documentando al menos el endpoint de salud, el sobre de error y las respuestas de seguridad.

#### Scenario: Especificación disponible
- **GIVEN** la aplicación en ejecución
- **WHEN** se solicita `GET /api/docs.json`
- **THEN** responde `200` con `openapi` versión `3.0.3`
- **AND** contiene la ruta `/api/health` con su respuesta `200`
- **AND** define el esquema `ErrorResponse`

#### Scenario: Interfaz de documentación
- **GIVEN** un navegador sin autenticación
- **WHEN** se solicita `GET /api/docs`
- **THEN** se sirve Swagger UI correctamente
- **AND** la política de seguridad de contenido se relaja solo en esa ruta
- **AND** el resto de la API conserva las protecciones de Helmet
