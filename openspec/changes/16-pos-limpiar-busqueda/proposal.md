# Proposal: reemplazar «Recargar» por «Limpiar» en el buscador del POS

## Why

En `Punto de venta → Buscar productos`, el botón «Recargar» solo relanza la consulta con el texto vigente: no vacía el campo, no retira los resultados ni devuelve el foco. El operador que quiere escanear otro producto debe borrar manualmente y puede ver reaparecer resultados de una búsqueda anterior si todavía había una respuesta en vuelo. Se pide una acción de limpieza exclusiva de la búsqueda, sin afectar el carrito ni el flujo de venta.

## What Changes

- Se reemplaza el botón «Recargar» por «Limpiar» en la sección «Buscar productos», conservando su posición y el estilo `ghost`.
- «Limpiar» vacía el input, elimina los resultados de la búsqueda anterior, devuelve el foco al input e incrementa el identificador de solicitud existente para que una respuesta tardía no vuelva a dibujar filas. No dispara una nueva búsqueda ni recarga el catálogo.
- El botón queda deshabilitado cuando no hay búsqueda que limpiar (input vacío), se habilita al escribir y vuelve a deshabilitarse después de limpiar.
- La única capacidad adicional de «Recargar» —relanzar manualmente la consulta con el texto actual— desaparece como control; el mismo efecto se obtiene al volver a emitir `input` sobre el campo, sin agregar elementos nuevos a la interfaz.
- Se conservan la búsqueda por nombre/código (ADR-030/034/037), el debounce, la tecla Enter, el guarda de respuestas obsoletas, el carrito, cantidades, precios, descuento, medio de pago, «Previsualizar venta», «Confirmar venta» y el ticket.
- No se modifican endpoints, servicios backend, contratos OpenAPI, variables de entorno, ventas, inventario ni bases de datos. No se archivan changes activos.

## Capabilities

### New Capabilities

- Ninguna.

### Modified Capabilities

- `ventas-cancelaciones`: se agrega un requisito de interfaz del punto de venta para la limpieza explícita del buscador. Los requisitos R01–R14, sus escenarios y el contrato HTTP de ventas permanecen intactos.

## Impact

Código: `frontend/js/pages/pos.js`. Pruebas: `tests/unit/frontendPosSearch.test.js` y suites de regresión del POS. Documentación: `README.md`, `modules/06-ventas.md`, `reference/07-registro-de-decisiones.md` y los artefactos de este change. Depende de `06-ventas` (POS, preview y confirmación ya implementados), de las reglas de búsqueda ADR-030/034/037 y del patrón de guarda de respuesta obsoleta ya usado en el buscador de Stock (ADR-039). No toca `07-tickets`, `12-dashboard-seller`, `13-stock-busqueda-productos`, `14-configuracion-seccion` ni `15-low-stock-report-filter`.
