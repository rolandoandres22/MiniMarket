# Design

## Context

`frontend/js/pages/pos.js` crea un buscador con debounce de 300 ms, coincidencia exacta de código por Enter, búsqueda por nombre y escaneo de hasta 100 activos para códigos parciales (ADR-030/034/037). Ya existe un contador `searchRequestId` que descarta respuestas obsoletas en `loadProducts()` y `addByEnter()`, y un temporizador `searchTimer` que se cancela al escribir. El botón actual «Recargar» cancela el temporizador, reinicia `lastEnterScan` y vuelve a ejecutar `loadProducts(search.value.trim())`; no limpia el campo, los resultados ni el foco. El carrito, el descuento, el medio de pago y la previsualización viven en variables independientes del buscador. Ver `proposal.md` para la motivación.

## Goals / Non-Goals

**Goals:**
- Reemplazar «Recargar» por una acción «Limpiar» que solo afecte al buscador.
- Vaciar input y resultados, devolver el foco e invalidar la búsqueda en vuelo.
- Habilitar el botón únicamente cuando exista texto que limpiar.
- Mantener el POS, la venta y el ticket con su comportamiento actual.

**Non-Goals:**
- No alterar carrito, cantidades, precios, descuento, medio de pago ni aceptación de negativo.
- No tocar preview, confirmación, idempotencia, ticket, endpoints, modelos ni OpenAPI.
- No agregar parámetros, peticiones ni elementos visuales; se conserva `variant: 'ghost'` y la ubicación del botón.
- No archivar changes activos ni ejecutar operaciones Git de escritura.

## Decisions

1. **Limpiar sin volver a consultar.** La acción va a cancelar `searchTimer`, incrementar `searchRequestId`, vaciar `currentQuery`/`currentItems`, retirar los nodos de `results`, poner `search.value = ''`, reiniciar `lastEnterScan`, sincronizar el estado del botón y enfocar `search`. Se descarta llamar a `loadProducts('')`: eso repoblaría el catálogo inicial, contradiciendo «limpiar resultados» y generando una petición nueva.
2. **Reutilizar el guarda de obsolescencia existente.** Las comprobaciones `requestId !== searchRequestId` ya presentes en `loadProducts()` y `addByEnter()` absorben la invalidación; no se agrega una segunda generación ni estado nuevo. Alternativa descartada: rastrear y abortar `Promise` con `AbortController`, que cambiaría el contrato del servicio de productos sin beneficio para este caso.
3. **Estado del botón derivado del texto del campo.** `Limpiar` arranca deshabilitado, se habilita en el handler de `input` cuando `search.value.trim()` no está vacío y vuelve a deshabilitarse al limpiar. Así la carga inicial del catálogo (sin texto escrito) no cuenta como «búsqueda que limpiar», y no hace falta un flag de petición pendiente. Alternativa descartada: habilitarlo por la existencia de resultados, que lo dejaría activo nada más abrir el POS.
4. **Resultados sin mensaje sustituto.** Después de limpiar, `results` queda vacío; no se agrega un texto nuevo. El campo ya está enfocado y la siguiente búsqueda reemplaza ese estado. Alternativa descartada: reutilizar el mensaje de catálogo vacío, que no corresponde a una limpieza.
5. **Destino de la función de «Recargar».** Su único efecto adicional era relanzar la consulta con el texto vigente. Al ser reemplazada, ese efecto se obtiene al volver a escribir o reemitir `input`; no se agrega otro control ni atajo. El reinicio de `lastEnterScan` se conserva dentro de «Limpiar» para permitir escanear de nuevo el mismo código.
6. **Pruebas y trazabilidad.** Se amplía `tests/unit/frontendPosSearch.test.js` con DOM falso: etiqueta/estado del botón, campo y resultados limpios, foco, respuesta tardía ignorada, carrito con dos productos, descuento/medio intactos y preview/confirmación sin regresión. La decisión se registra en `reference/07-registro-de-decisiones.md` y en las fichas `06-ventas`/`10-entrega`, sin reescribir changes archivados ni `openspec/specs/`.

## Risks / Trade-offs

- [Se pierde el refresco manual explícito del texto actual] → es una sustitución solicitada; escribir de nuevo dispara la misma búsqueda y no se modifica el servicio.
- [Una respuesta en vuelo podría dibujar resultados después de limpiar] → la invalidación usa el contador ya verificado por las pruebas de respuesta obsoleta del POS.
- [El botón queda deshabilitado si el usuario borra el texto a mano mientras quedan resultados] → se acepta: no hay texto que limpiar y la búsqueda siguiente sobrescribe la vista; se documenta en el README.
- [Regresión del flujo de venta] → se ejecutan la suite POS y las suites de preview/confirmación, además de `npm test`.

## Migration Plan

Sin migración: es un cambio de interfaz sin escrituras, modelos ni índices. Al desplegar el frontend aparece «Limpiar» en lugar de «Recargar». Para revertir basta restaurar el botón y su handler en `pos.js`; no hay datos que reconciliar.

## Open Questions

Ninguna: el nombre del botón, las cinco conductas esperadas y las restricciones fueron especificadas por el usuario.
