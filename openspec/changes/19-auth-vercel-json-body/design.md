# Design

## Context

El Web Handler de Vercel entrega una `Request` y espera una `Response`; `api/index.js` delega en `handleWebRequest(app, request)` y `src/vercelHandler.js` traduce a `IncomingMessage`/`ServerResponse`. `createApp()` ya monta `express.json({ limit: '1mb' })` antes de los routers, y el controlador de login valida `req.body`. La reproducción con el adaptador real mostró que los bytes llegan al stream (34 bytes) pero `body-parser` los omite: `on-finished.isFinished(req)` interpreta la request como terminada porque el socket falso no es legible, y `type-is.hasBody(req)` devuelve falso porque la Web `Request` no expone `content-length`. Ver `proposal.md` para la motivación y `specs/vercel-web-handler/spec.md` para el contrato observable.

## Goals / Non-Goals

**Goals:**

- Hacer que `express.json()` procese el cuerpo en el runtime serverless con la misma semántica que por HTTP directo.
- Mantener el adaptador como único punto de cambio, preservando el orden de envío del cuerpo y de invocación de Express.
- Evidenciar el flujo con pruebas que atraviesen el adaptador y un Express real con `express.json()`.

**Non-Goals:**

- Cambiar controladores, validadores, modelos, rutas, OpenAPI, variables de entorno ni dependencias.
- Modificar cookies HTTPOnly, CSRF, JWT, sesiones revocables, limitadores ni logging estructurado.
- Implementar frontend, bases de datos locales, despliegue ni operaciones Git de escritura.

## Decisions

1. **Marcar el socket simulado como legible.** `createFakeSocket()` pasa a exponer `readable = true` junto a `writable`/`destroyed`. Esto evita que `on-finished.isFinished(req)` devuelva verdadero antes de que `express.json()` lea el stream. Alternativa descartada: mover `express.json()` antes del adaptador o parchear `body-parser`; rompería la separación de capas y afectaría a todos los despliegues.

2. **Derivar `content-length` de los bytes reales.** `sendBody()` convierte la Web Request a `Buffer` antes de `app(req, res)`, calcula `Buffer.byteLength` y escribe `headers['content-length']` solo cuando hay bytes; si no los hay, elimina la cabecera porque `content-length: 0` también activa `type-is.hasBody` y haría que Express inventara `{}`. Si la plataforma incluyera `transfer-encoding`, se elimina esa cabecera de la request para no anunciar una codificación que no coincide con los bytes crudos empujados. Alternativa descartada: confiar en las cabeceras de la Web Request; se comprobó que `new Request(..., { body })` solo expone `content-type` en este runtime.

3. **Conservar el orden actual de streaming.** Se mantiene `req.push(buffer)`, `req.push(null)` y luego `app(req, res)`. Las pruebas mostraron que el stream entrega los datos correctamente cuando `body-parser` decide leerlos; solo faltaban las dos señales de estado (`socket.readable` y longitud). Alternativa descartada: invocar Express antes de hacer `push`; no aporta beneficio y cambiaría un comportamiento ya verificado.

4. **No agregar logs nuevos.** La corrección no imprime body, cabeceras ni credenciales. Las pruebas comprueban el cuerpo recibido por el controlador sin registrar valores sensibles.

No hay decisiones de índices, transacciones ni atomicidad: el cambio ocurre antes de cualquier acceso a MongoDB y no escribe datos.

## Risks / Trade-offs

- [Riesgo] Un `content-length` calculado a partir del buffer no coincide con una cabecera previa de la plataforma → Mitigación: la longitud se recalcula cuando hay bytes, se elimina cuando el cuerpo está vacío y se elimina `transfer-encoding`.
- [Riesgo] Cuerpos grandes incrementan el trabajo en memoria dentro del adaptador → Mitigación: el cuerpo ya se materializaba con `arrayBuffer()`; no se agrega una segunda copia y `express.json()` conserva su límite de `1mb`.
- [Riesgo] Cambiar el socket falso altere la reconstrucción de respuesta → Mitigación: solo se añade una propiedad booleana de lectura; la suite actual del adaptador y la nueva suite cubren GET, cookies y `Set-Cookie`.
- [Riesgo] JSON inválido pase como válido por la reconstrucción de cabeceras → Mitigación: se conserva `content-type` original y se deja que `express.json()` y el manejador global devuelvan el sobre `VALIDATION_ERROR`.

## Migration Plan

1. Aplicar el cambio mínimo en `src/vercelHandler.js` y agregar la suite focal.
2. Ejecutar pruebas focales, comprobaciones estáticas y regresión completa.
3. Documentar resultado en README, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md`.
4. No archivar el change, no hacer commit ni desplegar sin autorización explícita. Rollback: revertir únicamente las dos señales del adaptador y la suite agregada.

## Open Questions

- (none)
