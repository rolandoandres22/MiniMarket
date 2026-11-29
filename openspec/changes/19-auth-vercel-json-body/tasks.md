# Tasks

## 1. Adaptador Web Handler

- [x] 1.1 Definir `readable = true` en el socket simulado de `src/vercelHandler.js` y verificar con `node --check src/vercelHandler.js` que el módulo sigue siendo sintácticamente válido.
- [x] 1.2 Materializar el cuerpo antes de invocar Express, calcular `content-length` con `Buffer.byteLength`, eliminar `transfer-encoding` de la request cuando aparezca y conservar `req.push` previo; verificar con una prueba focal que `POST` con JSON devuelve el objeto completo.

## 2. Pruebas automatizadas

- [x] 2.1 Crear `tests/unit/vercelHandlerExpressBody.test.js` con una app Express que use `express.json()` y cubra `POST`/`PATCH` con JSON, cuerpo vacío y JSON inválido; verificar que la suite pase con `node --test`.
- [x] 2.2 Cubrir login con un controlador simulado que compruebe `req.body.email` y `req.body.password`, además de cookies, `X-CSRF-Token`, cookies de respuesta y `GET` sin cuerpo; verificar que la suite no registre credenciales y pase con `node --test`.
- [x] 2.3 Ejecutar la suite existente `tests/unit/vercelHandler.test.js` junto con la nueva y verificar que ambas pasen sin regresiones del adaptador.

## 3. Contrato, Swagger y configuración

- [x] 3.1 Confirmar que no cambian rutas, esquemas OpenAPI, modelos, `.env.example` ni dependencias; verificar que `openspec validate 19-auth-vercel-json-body --strict` y la suite de contrato OpenAPI pasen.

## 4. Documentación y evidencia

- [x] 4.1 Registrar en `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md` la causa, la corrección, la fecha, los comandos y los resultados reales; verificar que la documentación no afirme despliegue ni autorización no concedida.
- [x] 4.2 Ejecutar `git diff --check` y la regresión completa `npm test`, anotar totales reales incluidas fallas y omisiones, y verificar que el change permanezca sin archivar y sin operaciones Git de escritura.

## Workflow follow-up

- Archivar el change únicamente después de la revisión y autorización explícitas.
- No hacer commit, push ni despliegue sin autorización.
