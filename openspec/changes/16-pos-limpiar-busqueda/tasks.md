# Tasks

## 1. Botón «Limpiar» y su estado

- [x] 1.1 Reemplazar en `frontend/js/pages/pos.js` el botón «Recargar» por «Limpiar», conservando `variant: 'ghost'`, su ubicación en «Buscar productos» y sin agregar controles; verificar con lectura dirigida y una prueba DOM que compruebe la etiqueta nueva y la ausencia de «Recargar».
- [x] 1.2 Sincronizar el estado deshabilitado del botón con el texto del input: deshabilitado al abrir y tras limpiar, habilitado al escribir; verificar con una prueba DOM que recorra esos tres estados.

## 2. Limpieza exclusiva del buscador

- [x] 2.1 Implementar la acción de «Limpiar» en `pos.js`: cancelar `searchTimer`, incrementar `searchRequestId`, vaciar `currentQuery`/`currentItems`, retirar los resultados, poner `search.value = ''`, reiniciar `lastEnterScan`, actualizar el botón y enfocar el input, sin llamar a `loadProducts`; verificar con pruebas DOM de input vacío, resultados eliminados, foco devuelto y cero peticiones nuevas.
- [x] 2.2 Confirmar que las respuestas en vuelo se descartan con el guarda existente `requestId !== searchRequestId`; verificar con una prueba que resuelve una búsqueda anterior después de limpiar y comprueba que no aparecen sus productos.
- [x] 2.3 Confirmar que el mismo código puede escanearse de nuevo de inmediato con Enter tras limpiar; verificar con una prueba DOM que agrega dos veces el mismo producto sin esperar 750 ms.

## 3. Carrito y flujo de venta sin regresión

- [x] 3.1 Ampliar el DOM falso de `tests/unit/frontendPosSearch.test.js` con `focus()` y un stub de `/sales/preview`, `/sales` y `/sales/:id/ticket` sin dependencias nuevas; verificar que las pruebas existentes del POS siguen pasando.
- [x] 3.2 Agregar una prueba con dos productos en el carrito, descuento y medio de pago configurados: tras limpiar, comprobar que líneas, cantidades, precios, descuento y medio permanecen intactos.
- [x] 3.3 Agregar una prueba de previsualización y confirmación posteriores a la limpieza que compruebe el payload enviado y la ausencia de regresión; ejecutar la suite POS completa y registrar el resultado.

## 4. Documentación y contrato

- [x] 4.1 Actualizar `README.md` y `modules/06-ventas.md` con el cambio de etiqueta y la regla del buscador, indicando que no hay cambios HTTP; verificar con lectura dirigida.
- [x] 4.2 Registrar la decisión en `reference/07-registro-de-decisiones.md` y verificar con lectura dirigida que no se reescriben decisiones históricas ni changes archivados.
- [x] 4.3 Verificar que `src/docs/openapi.js`, `.env.example`, modelos, servicios, rutas y controladores del backend no fueron modificados por este change; documentar el resultado en la ficha de entrega.

## 5. Verificación final y evidencia

- [x] 5.1 Ejecutar juntas las suites focales del POS, búsqueda de Stock, preview/confirmación y contratos OpenAPI, registrando aprobadas/fallidas/omitidas.
- [x] 5.2 Ejecutar `npm test` completo con timeout suficiente y registrar conteo, duración y código de salida reales.
- [x] 5.3 Ejecutar `openspec validate 16-pos-limpiar-busqueda --strict`, `openspec validate --specs --strict` y `git diff --check`; registrar resultados y avisos preexistentes.
- [x] 5.4 Completar la evidencia de `modules/10-entrega.md` con dependencias, archivos, comandos, resultados y limitaciones; confirmar con `openspec instructions apply --change 16-pos-limpiar-busqueda --json` que todas las casillas quedan marcadas, sin archivar changes, commit, push ni deploy.

## Workflow follow-up

- Archivar solo después de la verificación visual y autorización expresa del usuario.
