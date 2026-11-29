# Spec Delta

## ADDED Requirements

### Requirement: Filtros de categoría y proveedor en la pantalla Productos

La pantalla «Productos» SHALL poblar sus selectores «Categoría» y «Proveedor» al abrirse, usando los listados paginados existentes y sin truncar opciones por el máximo de 100 elementos por página. La selección SHALL enviarse al backend junto con los filtros de nombre y estado vigentes, y SHALL conservar el comportamiento paginado y los contadores del envelope. La opción vacía de cada selector SHALL eliminar únicamente su propio parámetro.

#### Scenario: F18-S01 — opciones cargadas al abrir la pantalla
- **GIVEN** categorías y proveedores persistidos y un usuario con sesión válida
- **WHEN** se abre `MiniMarket → Productos` sin abrir ningún modal
- **THEN** el selector «Categoría» muestra una opción por categoría junto a «Todas las categorías» y el selector «Proveedor» muestra una opción por proveedor junto a «Todos los proveedores»

#### Scenario: F18-S02 — todas las páginas de opciones
- **GIVEN** más de 100 categorías o más de 100 proveedores disponibles
- **WHEN** la pantalla carga los filtros
- **THEN** solicita páginas sucesivas hasta agotar `totalPages` y muestra todas las opciones, sin reducir el conjunto al primer bloque de 100

#### Scenario: F18-S03 — filtro de categoría en el backend
- **GIVEN** varios productos en categorías distintas
- **WHEN** se selecciona una categoría
- **THEN** se emite una consulta al listado o búsqueda de productos con ese `categoryId`, la página vuelve a 1 y la tabla muestra solo los productos de esa categoría según el total calculado por el backend

#### Scenario: F18-S04 — filtro de proveedor sobre `suppliers`
- **GIVEN** productos asociados a distintos proveedores, incluida una relación conservada con un proveedor inactivo
- **WHEN** se selecciona ese proveedor
- **THEN** se emite una consulta con ese `supplierId` y aparecen los productos cuya lista `suppliers` lo contiene, sin limitarse a `primarySupplier`

#### Scenario: F18-S05 — combinación de filtros
- **GIVEN** texto de búsqueda, categoría, proveedor y estado seleccionados
- **WHEN** se carga el listado
- **THEN** una sola petición a `/api/products/search` envía `q`, `categoryId`, `supplierId`, `isActive`, `page: 1` y `limit`, y el backend aplica todos los criterios con AND

#### Scenario: F18-S06 — eliminación individual
- **GIVEN** categoría, proveedor y estado seleccionados
- **WHEN** se elige «Todas las categorías» y después «Todos los proveedores»
- **THEN** cada acción omite solo el parámetro correspondiente de la query y conserva los demás filtros activos

#### Scenario: F18-S07 — paginación y contadores del conjunto filtrado
- **GIVEN** un filtro con resultados en varias páginas
- **WHEN** se avanza de página y luego se cambia un filtro
- **THEN** los contadores `total` y `totalPages` son los devueltos por el backend para ese filtro y cualquier cambio de filtro vuelve a la página 1, sin filtrar localmente la página ya recibida

#### Scenario: F18-S08 — sin coincidencias
- **GIVEN** una combinación de filtros sin productos que la cumplan
- **WHEN** responde el backend con `items: []`
- **THEN** la tabla muestra el estado vacío «No hay productos que coincidan con los filtros» y la paginación refleja `total: 0`

#### Scenario: F18-S09 — error al cargar opciones
- **GIVEN** una respuesta fallida al listar categorías o proveedores
- **WHEN** se abre la pantalla
- **THEN** se notifica ese error, el otro selector conserva sus opciones si se cargaron y el listado de productos se renderiza con normalidad

#### Scenario: F18-S10 — regresión de altas, ediciones y cambios de estado
- **GIVEN** la pantalla con los filtros ya poblados
- **WHEN** se crea, edita o cambia el estado de un producto
- **THEN** los payloads, `expectedVersion`, control de versión y servicios utilizados permanecen iguales que antes de este cambio
