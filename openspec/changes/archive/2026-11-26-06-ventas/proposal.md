# Propuesta: Ventas, descuentos y cancelaciones

## Por qué
Implementar el módulo 06 del TP MiniMarket API conforme a las decisiones consensuadas, sin extender el alcance. La planificación preliminar (un requisito, cinco escenarios y diecisiete tareas genéricas) se sustituye por una especificación verificable que cubre preview, revisiones, idempotencia, snapshots, cancelación y concurrencia.

## Qué cambia
- Modelos `Sale` con ítems embebidos y snapshots inmutables, `Counter` para numeración atómica y `BusinessSettings` mínimo como fuente obligatoria del snapshot comercial; 07 reutilizará ese componente sin redefinirlo.
- `Product.priceRevision`: contador técnico, seguro y oculto, separado de `Product.version`, incrementado solo por cambio efectivo del precio resultante.
- `POST /api/sales/preview`: cálculo sin escrituras y emisión de un `revisionToken` firmado con HMAC-SHA256, TTL de 10 minutos, con las revisiones de precio y stock **dentro del payload firmado** (nunca como propiedades públicas), usuario, cantidades, `deficitFinal`, descuento y medio de pago. El preview publica datos comerciales y el token, no los contadores internos.
- Corrección matemática final: `stockResultante = stockActual − cantidadSolicitada`, `deficitFinal = max(0, −stockResultante)`, `deficitInicial = max(0, −stockActual)`, `incrementoDeficit = deficitFinal − deficitInicial` y `requiereAceptacionNegativo = stockResultante < 0`, con aritmética entera segura. Se retira el campo ambiguo `faltanteVenta`. `max(0, minStock − stockActual)` permanece exclusivo de reposición (05/08) y no gobierna la aceptación.
- El token firma `deficitFinal` y `acceptsNegativeStock`; el preview distingue el déficit final del déficit adicional. HMAC-SHA256 da integridad y autenticidad según la clave, **no cifrado**: el payload Base64URL es legible aunque las revisiones no se publican como propiedades JSON independientes.
- `POST /api/sales`: confirmación idempotente por clave y fingerprint comerciales; validación del token dentro de una única transacción; `409` por preview obsoleto; replay con token vencido cuando la clave y la carga coinciden.
- Integración con 05 mediante una interfaz interna de `InventoryService` con sesión externa obligatoria, sin `IdempotencyRecord` por producto y con movimientos `sale`/`saleCancellation` y `originRef` de venta.
- Cancelación única `confirmed → cancelled`, admin sobre cualquier venta y seller solo sobre las propias, con compensación exacta de deltas, doble cancelación `409` y reconciliación explícita ante commit ambiguo.
- Cálculo monetario exacto en centavos con `BigInt`, half-up único y validación de todos los límites antes de persistir.
- Swagger/OpenAPI, pruebas unitarias, HTTP, de contrato y Atlas opt-in; evidencia honesta en la ficha del módulo.

## Impacto
- Capacidad OpenSpec: `ventas-cancelaciones`.
- Fuentes de verdad: `reference/01-requisitos.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md`, `reference/07-registro-de-decisiones.md` y `modules/06-ventas.md`.
- Dependencia previa: `05-inventario` en **cierre técnico local verificado** (48/49 tareas, cobertura 38/1/1, 8.6 pendiente). La integración es funcional, mediante contratos internos de `InventoryService`; el archivado formal de 05 es una decisión separada y no se autoriza aquí.
- `04-productos` permanece abierto (127/140). El cambio previsto sobre `Product.priceRevision` es mínimo y no altera las reglas comerciales de versionado ni timestamps.
- Fuera de alcance: generación de PDF, endpoint de ticket (07), pedidos de reposición (08), reportes (09), ARCA, facturación fiscal, pasarelas de pago, caja, devoluciones, promociones y frontend.

## Estado
- Propuesta aprobada, planificada y ejecutada en los Incrementos I1–I6 el 2026-11-22. Las 60 tareas se marcaron contra evidencia ejecutada; `06-ventas` tiene **cierre técnico local** y permanece **sin archivar**.
- No se archivó 04 ni 05, no se iniciaron 07 ni 08 y no se hicieron `git add`, commits ni push. Las suites funcionales se ejecutaron por incremento y en la regresión final de I6; los detalles están en `modules/06-ventas.md`.
