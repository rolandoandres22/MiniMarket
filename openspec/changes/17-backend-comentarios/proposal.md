# Proposal: comentar el backend y publicar un mapa de funciones

## Why

El backend tiene 111 archivos JavaScript ejecutables y 698 funciones con nombre; un sondeo preliminar detectó 557 sin JSDoc inmediato (la cifra exacta se fijará con el criterio de la tarea 1.2); además hay ~137 callbacks anónimos cuya intención solo se entiende leyendo el cuerpo. Para una defensa oral y para el estudio del proyecto, hace falta responder rápido «qué hace cada función», «por qué se implementó esa regla» y «cómo se relacionan los módulos», sin alterar el comportamiento.

## What Changes

- Se agrega un bloque JSDoc inmediatamente antes de **cada función con nombre** bajo `src/` y en `api/index.js`, en español, con una frase de propósito, `@param`, `@returns` y `@throws` cuando corresponda. No se comenta cada instrucción.
- Se incorporan comentarios internos puntuales con el prefijo `// IMPORTANTE:` únicamente donde hay reglas de negocio complejas o no obvias: atomicidad de ventas/cancelaciones/recepciones/ajustes, idempotencia y fingerprint, CSRF y cookies, control de revisiones y `revisionToken`, centavos enteros y redondeo half-up, stock negativo consentido, snapshots inmutables, numeración atómica, normalización de barcode, reintentos transaccionales y fail-closed.
- Se crea `docs/MAPA_FUNCIONES_BACKEND.md`: índice de módulos → archivos → funciones, con una descripción de una línea y las relaciones entre capas (config → utils/modelos → servicios → controladores → rutas → app/servidor/adaptador).
- No se cambia ninguna lógica, firma, nombre, orden de ejecución, endpoint, contrato OpenAPI, variable de entorno, modelo, dato ni prueba. Es un cambio documental puro; `skip_specs: true` porque no hay cambio de comportamiento observable.
- No se archivan changes activos ni se ejecutan commits, pushes ni despliegues.

## Capabilities

### New Capabilities

- Ninguna.

### Modified Capabilities

- Ninguna. Es un cambio de documentación interna: `.openspec.yaml` declara `skip_specs: true` en lugar de inventar un requisito nuevo.

## Impact

Código: todos los `.js` bajo `src/` (app, servidor, adaptador Vercel, config, middlewares, modelos, rutas, controladores, servicios, utils y validadores) y `api/index.js`. Documentación nuevo: `docs/MAPA_FUNCIONES_BACKEND.md`; actualizaciones menores en `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md`. Sin impacto en `openspec/specs/`, tests, frontend, OpenAPI, `.env.example`, bases ni dependencias. Depende de los módulos `01`–`10` ya implementados; no requiere archivar `07-tickets`, `12`, `13`, `14`, `15` ni `16`.
