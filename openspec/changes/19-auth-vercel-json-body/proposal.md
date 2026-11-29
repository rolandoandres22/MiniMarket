# Proposal

## Why

El despliegue Vercel responde `400 VALIDATION_ERROR` a `POST /api/auth/login` aunque el navegador envía `email` y `password`: el adaptador Web Handler simula un socket sin `readable` y no reconstruye `content-length`, por lo que `body-parser` descarta el cuerpo antes de llegar al controlador. La misma app Express por HTTP directo sí recibe los campos, así que corregir el puente serverless es necesario para que la autenticación funcione en producción sin alterar contratos ni seguridad.

## What Changes

- Marcar el socket simulado del adaptador como legible para que `on-finished.isFinished(req)` no trate la request como ya consumida.
- Reconstruir `content-length` desde los bytes reales del cuerpo leído de la Web Request, eliminando `transfer-encoding` conflictivo, para que `type-is.hasBody(req)` detecte el cuerpo.
- Mantener el orden actual de `req.push(buffer)` / `req.push(null)` y la invocación de Express; no modificar `express.json()`, el controlador, el validador ni los middlewares de cookies, JWT o CSRF.
- Agregar pruebas que usen el mismo `handleWebRequest` con `express.json()`: POST y PATCH con JSON, cuerpo vacío, JSON inválido, login con `req.body.email` y `req.body.password`, cookies y CSRF, GET sin cuerpo.
- Documentar la causa, la corrección y la evidencia en README, ficha `10-entrega` y registro de decisiones. Sin cambios en modelos, datos, credenciales, variables de entorno ni funcionalidades ajenas.

## Capabilities

### New Capabilities

- `vercel-web-handler`: comportamiento del adaptador que ejecuta la misma app Express bajo el Web Handler de Vercel preservando bodies JSON, cabeceras, cookies y códigos de estado, sin logs de credenciales.

### Modified Capabilities

- (none)

## Impact

- Código: `src/vercelHandler.js` y la nueva suite `tests/unit/vercelHandlerExpressBody.test.js`.
- Documentación: `README.md`, `modules/10-entrega.md`, `reference/07-registro-de-decisiones.md`.
- APIs: sin cambios de contrato; `POST /api/auth/login` vuelve a recibir las credenciales en Vercel.
- Dependencias: ninguna nueva; solo Node.js, Express y el adaptador existente.
- Seguridad: sin cambios en JWT, sesiones revocables, cookies HTTPOnly, SameSite/CORS ni CSRF; no se registran contraseñas, tokens, cookies ni cuerpos completos.
