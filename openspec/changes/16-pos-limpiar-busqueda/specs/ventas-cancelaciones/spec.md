# Spec Delta

## ADDED Requirements

### Requirement: R15 — Limpieza exclusiva del buscador del punto de venta

La pantalla del punto de venta SHALL ofrecer la acción «Limpiar» en la sección «Buscar productos». Cuando haya texto de búsqueda, la acción MUST vaciar el campo, retirar los resultados visibles y devolver el foco al campo, sin modificar el carrito, las cantidades, los precios, el descuento, el medio de pago ni los flujos de «Previsualizar venta» y «Confirmar venta». NO SHALL iniciar una nueva búsqueda ni recargar el catálogo.

#### Scenario: R15-S01 — campo, resultados y foco después de limpiar
- **GIVEN** una búsqueda con texto y productos mostrados en resultados, con el foco fuera del campo
- **WHEN** se activa «Limpiar»
- **THEN** el campo queda vacío, los resultados anteriores desaparecen, el foco vuelve al campo y no se emite una nueva petición de búsqueda

#### Scenario: R15-S02 — carrito, descuento y medio de pago intactos
- **GIVEN** un carrito con dos productos en cantidades distintas, un descuento configurado y un medio de pago seleccionado
- **WHEN** se activa «Limpiar»
- **THEN** las líneas, cantidades y precios del carrito, el descuento y el medio de pago permanecen idénticos

#### Scenario: R15-S03 — previsualización y confirmación sin regresión
- **GIVEN** un carrito con productos, descuento y medio de pago conservados tras limpiar
- **WHEN** se previsualiza y confirma la venta
- **THEN** la previsualización y la confirmación envían los mismos ítems, descuento y medio de pago y conservan su comportamiento anterior

### Requirement: R16 — Estado del botón y descarto de respuestas obsoletas

La acción «Limpiar» SHALL estar deshabilitada cuando no haya texto que limpiar y SHALL habilitarse al escribir en el campo. Al activarse MUST invalidar cualquier búsqueda asíncrona pendiente para impedir que una respuesta anterior vuelva a mostrar resultados, y MUST dejar el campo listo para escribir o escanear otro producto, incluso una repetición inmediata del mismo código.

#### Scenario: R16-S01 — botón deshabilitado sin búsqueda
- **GIVEN** la pantalla recién abierta, con el campo de búsqueda vacío
- **WHEN** se inspecciona «Limpiar», se escribe un término y se activa «Limpiar»
- **THEN** el botón comienza deshabilitado, se habilita con texto y vuelve a deshabilitarse después de limpiar

#### Scenario: R16-S02 — respuesta de búsqueda anterior ignorada
- **GIVEN** una búsqueda asíncrona en curso cuyo resultado aún no llegó
- **WHEN** se activa «Limpiar» y después resuelve esa búsqueda con productos
- **THEN** la respuesta tardía no dibuja resultados ni modifica el estado limpio del campo

#### Scenario: R16-S03 — mismo código escaneado de nuevo tras limpiar
- **GIVEN** un código agregado previamente con Enter en los últimos 750 ms
- **WHEN** se activa «Limpiar» y se repite Enter con el mismo código
- **THEN** el producto se agrega otra vez porque la guarda de repetición de escaneo quedó reiniciada
