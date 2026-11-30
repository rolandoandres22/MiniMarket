# Design

## Context

`src/app.js` monta `/api/docs` con `helmet({ contentSecurityPolicy: false })`, `swaggerServe` y `swaggerSetup` antes del Helmet global. `swagger-ui-express` define `serve` como `[swaggerInitFn, express.static(getAbsoluteSwaggerFsPath())]`: `swaggerInitFn` entrega dinámicamente `swagger-ui-init.js`, pero los demás archivos se leen del directorio de `swagger-ui-dist` resuelto en runtime. Vercel usa Node File Trace sobre imports/requires; ese acceso indirecto no hace que el bundle incluya CSS/JS de `swagger-ui-dist`. La comprobación en el despliegue actual dio:

- `GET /api/docs` → `301` a `/api/docs/`; `GET /api/docs/` → `200 text/html` sin cabecera CSP.
- `GET /api/docs.json` → `200 application/json` con la CSP por defecto de Helmet.
- `GET /api/docs/swagger-ui.css`, `/swagger-ui-bundle.js` y `/swagger-ui-standalone-preset.js` → `200 text/html` (HTML de la UI, no assets); `X-Content-Type-Options: nosniff` impide que el navegador los ejecute como script o los aplique como estilo.
- `GET /api/docs/swagger-ui-init.js` → `200 application/javascript`, porque ese archivo se genera en una ruta de Express y no depende del filesystem.

En local, `supertest` devuelve `text/css` para `swagger-ui.css` y `text/javascript` para `swagger-ui-bundle.js`, lo que confirma que el código de Express es correcto y la diferencia está en el empaquetado serverless. El documento publicado además declara `servers: [{ url: 'http://localhost:3000' }]`, por lo que «Try it out» apuntaría a la máquina del desarrollador aun después de arreglar los assets.

Al probar los assets a través de `handleWebRequest` apareció una segunda falla: `express.static` termina la respuesta con un stream y Node 24 ejecuta `socket._writableState.corked = 1` en `OutgoingMessage.end()`. El socket simulado del adaptador es un `EventEmitter` sin `_writableState`, por lo que los bytes llegaban pero se producía un `uncaughtException` asíncrono. Corregir ese detalle del socket es indispensable para que la solución funcione en Vercel, sin alterar la conversión de request/response ni la seguridad.

## Goals / Non-Goals

**Goals:**

- Incluir los assets de Swagger UI en la Function de Vercel sin copiarlos al repositorio ni depender de una CDN.
- Hacer que el documento OpenAPI use el origen actual, conservando el funcionamiento local.
- Evidenciar rutas, tipos MIME, CSP y compatibilidad con el adaptador Web Handler, sin excepciones asíncronas en respuestas por stream.

**Non-Goals:**

- Cambiar controladores, validadores, modelos, rutas de negocio, esquemas, códigos de error ni `src/app.js`.
- Modificar cookies HTTPOnly, JWT, sesiones revocables, CORS, CSRF, limitadores ni logging.
- Agregar variables de entorno, dependencias, frontend, bases de datos ni operaciones de deploy/Git.

## Decisions

1. **Incluir los assets con `includeFiles` en `vercel.json`.** La clave `functions."api/index.js".includeFiles` acepta un glob y la documentación de Vercel la recomienda cuando Node File Trace no detecta lecturas de filesystem indirectas. El valor `node_modules/swagger-ui-dist/**` cubre CSS, JS, fuentes e iconos sin tocar `swagger-ui-express`. Alternativas descartadas: servir desde CDN (añadiría dependencia de red y exigiría ampliar la CSP), copiar los assets al repositorio (duplicación y riesgo de desincronización) o parchear la librería (fuera de alcance).

2. **Servidor relativo `/` en OpenAPI.** Los `paths` ya incluyen `/api/...`; con `servers: [{ url: '/' }]` Swagger UI resuelve las peticiones contra el mismo origen tanto en `http://localhost:3000` como en `https://<proyecto>.vercel.app`. Alternativas descartadas: mantener `localhost:3000` (rompe «Try it out» en producción) o agregar una variable de entorno con la URL pública (prohibido por la restricción de entorno y más superficie de configuración).

3. **No tocar la defensa CSRF ni la autenticación.** Swagger UI ejecuta las operaciones con `credentials: same-origin` por defecto, por lo que la cookie HTTPOnly `minimarket_session` viaja al mismo origen. El esquema `csrfToken` sigue exigiendo que el operador copie `XSRF-TOKEN` a `X-CSRF-Token` en mutaciones; no se agrega un interceptor que lea la cookie ni se excluye ruta alguna del middleware CSRF.

4. **No relajar la CSP global.** `contentSecurityPolicy: false` permanece limitado al montaje de `/api/docs` por ADR-011. Las pruebas comprueban explícitamente que `/api/docs/` no publica CSP y que `/api/docs.json` conserva la de Helmet.

5. **Completar el socket simulado con `_writableState.corked`.** Es la señal mínima que Node 24 exige para terminar respuestas por stream. Se inicializa en `0` y no se cambia el orden de `req.push`, la invocación de Express ni la conversión a Web Response. Alternativas descartadas: reemplazar el socket falso por un `net.Socket` real (abriría recursos de red) o convertir los assets a Buffers dentro de `swagger-ui-express` (parchear una dependencia y duplicar su lógica).

6. **Sin logs nuevos.** No se imprimen URLs completas, cookies, tokens ni cuerpos; las pruebas solo inspeccionan status, cabeceras y longitudes de respuesta.

No hay decisiones de índices, transacciones ni atomicidad: el cambio es de configuración de build, documento OpenAPI y compatibilidad del socket simulado, sin acceso a MongoDB.

## Risks / Trade-offs

- [Riesgo] `includeFiles` aumenta el tamaño de la Function → Mitigación: el patrón se limita a `swagger-ui-dist`, que ya está instalado como dependencia transitiva; no se incluye `node_modules` completo.
- [Riesgo] El patrón no coincida con la versión instalada → Mitigación: la suite comprueba que los tres assets referenciados por el HTML existen en `node_modules/swagger-ui-dist` y que el patrón apunta a ese directorio.
- [Riesgo] Un despliegue futuro monte la API bajo un prefijo distinto → Mitigación: la URL relativa `/` está documentada; cambiarla exigiría otra decisión, no un cambio silencioso en este change.
- [Riesgo] Swagger UI no envíe el token CSRF automáticamente → Mitigación: el comportamiento ya está documentado en `info.description` y en README; la defensa del servidor no se debilita.
- [Riesgo] Otra versión de Node cambie los campos internos del socket → Mitigación: el cambio se limita a `_writableState.corked`, sin depender de un `net.Socket` real, y la suite atraviesa el adaptador con la versión instalada (Node 24.14.0).
- [Limitación] El cambio solo surte efecto después de un deploy que el usuario debe autorizar y ejecutar; esta ronda no despliega.

## Migration Plan

1. Aplicar `includeFiles`, `servers` y `_writableState.corked`, agregar la suite focal y actualizar los contratos OpenAPI afectados.
2. Ejecutar pruebas focales, validaciones OpenSpec, `git diff --check` y regresión completa.
3. Registrar evidencia y limitaciones en README, ficha `10-entrega` y registro de decisiones.
4. Dejar el change sin archivar; el usuario decide cuándo desplegar y verificar `/api/docs` en Vercel. Rollback: quitar la clave `functions` y restaurar `servers` a su valor anterior.

## Open Questions

- (none)
