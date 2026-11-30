# Tasks

## 1. Configuración y contrato

- [x] 1.1 Agregar `functions."api/index.js".includeFiles = "node_modules/swagger-ui-dist/**"` en `vercel.json`, conservando rewrites y headers existentes, y verificar el JSON con una lectura por Node.
- [x] 1.2 Cambiar `openApiSpec.servers` a `[{ url: '/', description: 'Mismo origen (local o despliegue)' }]` en `src/docs/openapi.js`, sin modificar paths, operaciones ni esquemas.
- [x] 1.3 Inicializar `_writableState.corked` en el socket simulado de `src/vercelHandler.js` para que las respuestas por stream no lancen una excepción asíncrona en Node 24, sin tocar la conversión de request/response.

## 2. Pruebas automatizadas

- [x] 2.1 Crear `tests/integration/swaggerVercelAssets.test.js` con la configuración de Vercel, la existencia de los assets referenciados, las respuestas de Express y el recorrido por `handleWebRequest`, incluyendo tipos MIME y redirección de `/api/docs`.
- [x] 2.2 Cubrir en la misma suite que la UI no publica CSP, que `/api/docs.json` conserva la CSP de Helmet y que el documento declara el servidor relativo sin cambiar el inventario de operaciones.
- [x] 2.3 Actualizar la aserción de `servers` en `tests/unit/openapiContracts.test.js` y ejecutar las suites de Swagger y contratos sin regresiones.
- [x] 2.4 Verificar que el recorrido por `handleWebRequest` entrega los cuatro assets sin `uncaughtException` y ejecutar las suites previas del adaptador (`vercelHandler.test.js` y `vercelHandlerExpressBody.test.js`) sin regresiones.

## 3. Documentación y evidencia

- [x] 3.1 Registrar causa, corrección, fecha y comandos en `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md`, sin afirmar deploy ejecutado ni autorización no concedida.
- [x] 3.2 Ejecutar `openspec validate 20-swagger-ui-vercel --strict`, `openspec validate --specs --strict`, `git diff --check` y `npm test`, anotando totales reales, fallas y omisiones.

## Workflow follow-up

- No archivar el change, no hacer commit, push ni deploy sin autorización explícita.
- Verificar manualmente `/api/docs` en Vercel después de que el usuario despliegue la corrección.
