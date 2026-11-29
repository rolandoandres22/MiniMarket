# Spec Delta

## ADDED Requirements

### Requirement: Campo único de búsqueda en Stock

La pantalla de Stock SHALL reemplazar el selector desplegable por un único campo de búsqueda que admita nombre o código de barras. SHALL aplicar una espera de aproximadamente 300 ms antes de consultar y SHALL usar la búsqueda parcial de nombre existente, la coincidencia exacta de código existente y la búsqueda parcial de código del capability `productos-precios`.

#### Scenario: Búsqueda parcial por nombre sin distinguir mayúsculas
- **GIVEN** productos `Lácteos enteros` y `Pan`
- **WHEN** se escribe `lact` en el campo de búsqueda de Stock
- **THEN** aparece `Lácteos enteros` y no aparece `Pan`

#### Scenario: Coincidencia exacta por código de barras
- **GIVEN** un producto con código `AB-100` y otro con `AB-1000`
- **WHEN** se escribe `AB-100` como término de búsqueda
- **THEN** el producto con código exacto `AB-100` aparece entre los resultados

#### Scenario: Búsqueda parcial por código en servidor
- **GIVEN** 250 productos cuyo código comienza con `AB-` y el usuario escribe `AB-1`
- **WHEN** se resuelve la búsqueda tras la espera
- **THEN** los resultados provienen de una consulta paginada al servidor y no de un escaneo local de los primeros 100 productos

### Requirement: Resultados vigentes y sin tope oculto en Stock

La pantalla de Stock SHALL mostrar solo los resultados de la consulta más reciente y SHALL NO descargar el catálogo completo ni limitar silenciosamente los resultados a los primeros 20 o 100 productos. Cuando el total supere la página inicial, SHALL ofrecer un control «Cargar más» o paginación para alcanzar las páginas restantes hasta agotar `totalPages`.

#### Scenario: Respuesta obsoleta sobrescrita por la más reciente
- **GIVEN** dos búsquedas iniciadas en orden con términos distintos
- **WHEN** la respuesta de la primera llega después de la segunda
- **THEN** la pantalla conserva los resultados de la segunda y descarta los de la primera

#### Scenario: Estados de búsqueda
- **GIVEN** una búsqueda en curso, un término sin coincidencias y una falla de red
- **WHEN** se observa la zona de resultados en cada caso
- **THEN** se muestran respectivamente carga, sin resultados y error, sin dejar resultados anteriores como si fueran vigentes

#### Scenario: Acceso a páginas posteriores
- **GIVEN** 250 coincidencias y una primera página de 20 resultados
- **WHEN** se pulsa sucesivamente «Cargar más»
- **THEN** se solicitan las páginas siguientes al servidor, se agregan resultados únicos y el control desaparece recién al agotar `totalPages`, sin tope silencioso de 20 ni 100

### Requirement: Resultados y selección de producto en Stock

Cada resultado SHALL mostrar `name`, `barcode` o el texto «Sin código» cuando no exista, y el `stock` actual, incluyendo productos inactivos porque las operaciones de inventario los admiten. El usuario SHALL poder seleccionar un resultado y cambiar la selección mediante una nueva búsqueda; la operación SHALL usar el `id` interno del producto seleccionado, nunca su nombre, código ni posición en la lista.

#### Scenario: Producto sin código encontrado por nombre
- **GIVEN** un producto con `barcode: null` y nombre `Leche sin código`
- **WHEN** se busca `leche` en Stock
- **THEN** el resultado muestra `Leche sin código`, «Sin código» y su stock

#### Scenario: Producto inactivo disponible para movimientos
- **GIVEN** un producto inactivo con código coincidente
- **WHEN** se busca y selecciona ese producto en Stock
- **THEN** aparece en los resultados y puede ser usado para un movimiento de inventario

#### Scenario: Selección y cambio de selección
- **GIVEN** dos productos mostrados como resultados
- **WHEN** se selecciona el primero y luego se busca y selecciona el segundo
- **THEN** el movimiento posterior usa el `id` interno del segundo producto y ya no del primero

#### Scenario: Stock mostrado en resultados y consultado al seleccionar
- **GIVEN** un producto con stock negativo
- **WHEN** aparece como resultado y es seleccionado
- **THEN** el resultado muestra ese stock y la consulta de saldo vigente devuelve el mismo valor negativo

### Requirement: Registro seguro de movimientos desde Stock

La pantalla de Stock SHALL impedir registrar entradas o ajustes cuando no haya un producto válido seleccionado. Escribir una consulta nueva SHALL invalidar la selección anterior hasta que el usuario elija un resultado; los botones de entrada y ajuste SHALL reflejar ese estado. Las cantidades, el motivo obligatorio del ajuste, los permisos, la idempotencia, los cálculos de stock y los movimientos auditados SHALL permanecer intactos.

#### Scenario: Sin producto seleccionado
- **GIVEN** la pantalla de Stock recién abierta o una búsqueda nueva sin selección
- **WHEN** se intenta registrar una entrada o un ajuste
- **THEN** no se envía ninguna solicitud de movimiento y se muestra una advertencia o el botón permanece deshabilitado

#### Scenario: Selección invalidada al cambiar la consulta
- **GIVEN** un producto seleccionado y su stock desplegado
- **WHEN** el usuario modifica el texto de búsqueda
- **THEN** la selección anterior se descarta, el stock y los movimientos dejan de asociarse a ese producto y se exige una nueva selección

#### Scenario: Movimiento con producto válido
- **GIVEN** un producto seleccionado desde los resultados y cantidad o motivo válidos según corresponda
- **WHEN** se registra una entrada o un ajuste
- **THEN** la solicitud incluye el `id` interno del producto y se aplican las reglas existentes de stock, idempotencia y auditoría

### Requirement: Rotulado visible de Stock

La interfaz SHALL mostrar el nombre «Stock» en el menú lateral y en el título de la página que hoy rotula «Inventario». SHALL conservar la ruta `#/inventory`, los endpoints `/api/inventory`, los nombres de archivos, modelos y servicios y el tag OpenAPI `Inventario`.

#### Scenario: Navegación visible
- **GIVEN** la shell de la aplicación con la ruta `#/inventory`
- **WHEN** se inspecciona el menú lateral y el encabezado de la página
- **THEN** ambos muestran «Stock» y la ruta sigue siendo `#/inventory`

#### Scenario: Contratos de API inalterados por el rotulado
- **GIVEN** los cuatro endpoints de inventario documentados
- **WHEN** se cambia solo el rotulado visible
- **THEN** las rutas, operaciones, parámetros y tag OpenAPI permanecen iguales
