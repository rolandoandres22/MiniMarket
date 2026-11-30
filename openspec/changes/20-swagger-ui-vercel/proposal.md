# Proposal

## Why

El despliegue Vercel ya funciona y `/api/docs.json` responde `200`, pero `/api/docs` no muestra la interfaz: el HTML carga, mientras que `swagger-ui.css` y `swagger-ui-bundle.js` responden `200 text/html` porque el bundle de la Function no incluye los archivos de `swagger-ui-dist`; con `X-Content-Type-Options: nosniff` el navegador bloquea ese JS/CSS. Además, `servers` fija `http://localhost:3000`, de modo que aunque la UI cargue, «Try it out» no consultaría el despliegue.

## What Changes

- Agregar `functions."api/index.js".includeFiles = "node_modules/swagger-ui-dist/**"` en `vercel.json` para que Node File Trace incluya los assets estáticos que `swagger-ui-express` sirve con `express.static()`.
- Cambiar `openApiSpec.servers` a una URL relativa `/` (mismo origen) en `src/docs/openapi.js`; las operaciones ya contienen el prefijo `/api`, así que no cambian las rutas ni los contratos HTTP.
- Exponer `_writableState.corked` en el socket simulado de `src/vercelHandler.js`: las pruebas revelaron que Node 24 lo exige al finalizar respuestas por stream y que, sin él, `express.static` lanza una excepción asíncrona después de entregar el asset.
- Agregar pruebas que verifiquen la configuración de Vercel, el HTML y sus assets por Express y por `handleWebRequest`, la CSP relajada solo en `/api/docs` y la conservación de `/api/docs.json`.
- Documentar la causa y la evidencia en `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md`.
- No modificar autenticación, cookies HTTPOnly, JWT, sesiones, CSRF, Helmet global, modelos, bases, variables de entorno ni dependencias.

## Capabilities

### New Capabilities

- (none)

### Modified Capabilities

- `base-servidor`: el requisito «Documentación Swagger inicial» pasa a exigir que la UI y sus assets estén disponibles en el runtime serverless y que «Try it out» use el origen actual, sin relajar Helmet fuera de `/api/docs`.

## Impact

- Configuración: `vercel.json` (único cambio de despliegue; requiere un deploy posterior para surtir efecto).
- Código: `src/docs/openapi.js` solo en `servers` y `src/vercelHandler.js` solo en el socket simulado; sin cambios en `src/app.js`, `src/docs/swagger.js` ni `api/index.js`.
- APIs: sin rutas, esquemas ni códigos de error nuevos; el documento OpenAPI conserva 53 operaciones en 40 paths.
- Dependencias: ninguna nueva; se usa el `swagger-ui-dist` ya transitivo de `swagger-ui-express`.
- Seguridad: se mantiene ADR-011 (CSP desactivada solo en la ruta de docs), ADR-001 (CSRF de doble envío) y ADR-016 (JWT en cookie HTTPOnly); el cliente de Swagger conserva el comportamiento `credentials: same-origin` y el usuario debe enviar manualmente `X-CSRF-Token`.
