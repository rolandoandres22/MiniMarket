# Spec Delta

## MODIFIED Requirements

### Requirement: Reportes comerciales
The system SHALL provide reportes comerciales conforme a `modules/09-reportes.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — reportes
- **GIVEN** vendedor autenticado
- **WHEN** solicita reportes
- **THEN** se rechaza con 403

#### Scenario: 2 — reportes
- **GIVEN** un período con ventas canceladas
- **WHEN** se calcula ingreso
- **THEN** aplica la política documentada para exclusiones

#### Scenario: 3 — ventas confirmadas dentro del rango
- **GIVEN** ventas confirmadas y canceladas con `createdAt` dentro y fuera de un rango ISO 8601 válido con zona explícita
- **WHEN** se solicita `GET /api/reports/sales` con `from` y `to`
- **THEN** `salesCount` y `revenueCents` incluyen únicamente las ventas con `status: 'confirmed'` y `createdAt` en `[from, to)`

#### Scenario: 4 — ventas canceladas excluidas
- **GIVEN** una venta cancelada que conserva `totalCents` y `items` con unidades
- **WHEN** se calculan ingresos, cantidades vendidas y ranking de productos
- **THEN** esa venta no aporta `revenueCents`, `salesCount` ni `unitsSold`, y ningún ingreso se deriva de `StockMovement`

#### Scenario: 5 — ingresos netos en centavos enteros
- **GIVEN** ventas confirmadas con `totalCents` 15000 y 500
- **WHEN** se consulta `GET /api/reports/sales`
- **THEN** `summary.revenueCents` es el entero 15500, sin decimales, redondeos ni conversión a moneda flotante

#### Scenario: 6 — descuentos y neto frente a bruto
- **GIVEN** una venta confirmada con `items.subtotalCents` 20000 en total, `discount.amountCents` 2000 y `totalCents` 18000
- **WHEN** se consultan `/sales` y `/top-products` para la misma venta
- **THEN** `summary.revenueCents` es 18000, `grossLineAmountCents` del producto es 20000 denominado importe bruto por líneas, y el descuento no se prorratea entre productos

#### Scenario: 7 — agrupación por día UTC
- **GIVEN** ventas confirmadas en dos días UTC distintos
- **WHEN** se consulta `GET /api/reports/sales`
- **THEN** `items` contiene una fila por día UTC con `date` en `YYYY-MM-DD` y sus propios `salesCount` y `revenueCents`, sin usar el horario local del ticket

#### Scenario: 8 — límites de fecha, zona y rango máximo
- **GIVEN** `from=2026-11-23T03:00:00-03:00` (06:00Z) y `to=2026-11-24T03:00:00-03:00` (06:00Z del 24), una venta a las `02:59:59-03:00` del 23, otra exactamente en `to`, un rango con `from` igual o posterior a `to`, un rango de 366 días exactos y otro de 366 días más un milisegundo
- **WHEN** se consulta `/sales` con cada uno de esos rangos
- **THEN** las dos ventas quedan excluidas por el intervalo semicerrado `[from, to)` y la agrupación es UTC, los rangos invertido y superior a 366 días responden `400 VALIDATION_ERROR` con detalle por campo, y el de 366 días exactos se acepta

#### Scenario: 9 — resumen independiente de la paginación
- **GIVEN** un período con más días que el `limit` solicitado
- **WHEN** se consulta `/sales` con `page=2`
- **THEN** `summary` sigue cubriendo todo el período, solo `items` se pagina, y `total` y `totalPages` permanecen iguales que en `page=1`

#### Scenario: 10 — ranking por unidades vendidas
- **GIVEN** productos con 3 y 5 unidades vendidas en ventas confirmadas
- **WHEN** se consulta `GET /api/reports/top-products`
- **THEN** el producto con 5 unidades aparece primero y `unitsSold` es la suma de `items.quantity`

#### Scenario: 11 — desempate determinista
- **GIVEN** dos productos con el mismo `unitsSold`
- **WHEN** se consulta `/top-products`
- **THEN** se ordenan por `productId` ascendente y repetir la consulta no cambia el orden ni la paginación

#### Scenario: 12 — producto histórico desactivado
- **GIVEN** una venta confirmada de un producto que después se desactivó y se renombró
- **WHEN** se consulta `/top-products`
- **THEN** `name` y `barcode` se toman del snapshot de `Sale.items` y el ranking no depende del `Product` actual

#### Scenario: 13 — stock negativo en stock bajo
- **GIVEN** un producto activo con `stock` -5 y `minStock` 10
- **WHEN** se consulta `GET /api/reports/low-stock`
- **THEN** `stock` se muestra como -5 y `shortage` es 15, sin acotar el saldo negativo

#### Scenario: 14 — pendientes de varios pedidos
- **GIVEN** un producto con pendientes de 2 y 3 unidades en dos pedidos distintos con `status: 'pending'`
- **WHEN** se consulta `/low-stock`
- **THEN** `pendingInOrder` es 5 en un campo independiente, sin sumarlo a `stock` ni descontarlo de `shortage`

#### Scenario: 15 — pedidos terminales fuera del pendiente
- **GIVEN** pedidos `draft`, `received` y `cancelled` con unidades sin recibir y ningún pedido `pending`
- **WHEN** se consulta `/low-stock`
- **THEN** esos pedidos no aportan a `pendingInOrder`, que es 0, aunque sus cantidades sigan pendientes en el pedido

#### Scenario: 16 — administrador autorizado
- **GIVEN** un administrador autenticado con cookie JWT vigente, usuario activo y sesión no revocada
- **WHEN** consulta los tres endpoints de reportes
- **THEN** obtiene `200` con el envelope `{ items, page, limit, total, totalPages }` y el resumen correspondiente, sin exigir cabecera CSRF

#### Scenario: 17 — vendedor rechazado
- **GIVEN** un vendedor autenticado con sesión vigente
- **WHEN** solicita cualquiera de los tres reportes
- **THEN** recibe `403 FORBIDDEN` sin cuerpo de datos de reporte

#### Scenario: 18 — solicitante anónimo rechazado
- **GIVEN** una solicitud sin cookie de sesión válida
- **WHEN** consulta un reporte
- **THEN** recibe `401 UNAUTHORIZED` sobre el sobre de ADR-008, sin datos

#### Scenario: 19 — sesión revocada rechazada
- **GIVEN** una cookie JWT cuyo `jti` fue revocada en servidor
- **WHEN** consulta un reporte
- **THEN** recibe `401 UNAUTHORIZED`, aunque el token no haya vencido

#### Scenario: 20 — GET sin CSRF
- **GIVEN** un administrador autenticado que consulta por `GET` sin cabecera `X-CSRF-Token`
- **WHEN** solicita un reporte
- **THEN** la petición se acepta porque CSRF protege mutaciones autenticadas por cookie, no lecturas `GET`

#### Scenario: 21 — parámetros inválidos
- **GIVEN** parámetros desconocidos, repetidos, en notación exponencial, fechas sin zona explícita o `limit` mayor que 100
- **WHEN** se consulta cualquier reporte
- **THEN** responde `400 VALIDATION_ERROR` con `details[]` por campo, sin conversión silenciosa a defaults, sin `422` y sin resultados parciales

#### Scenario: 22 — ausencia de escrituras
- **GIVEN** cualquier consulta válida a los tres reportes
- **WHEN** se ejecuta sobre MongoDB
- **THEN** no escribe en `Sale`, `Product`, `PurchaseOrder`, `StockMovement`, contadores ni sesiones, y no usa `$out`, `$merge`, transacciones ni claves de idempotencia

#### Scenario: 23 — criterio de pertenencia del reporte de stock bajo
- **GIVEN** productos activos con pares stock/mínimo 5/2, 6/3, 9/3, 3/3, 2/3, 0/3 y -5/3, y un producto inactivo con 0/99
- **WHEN** se consulta `GET /api/reports/low-stock`
- **THEN** se incluyen los productos con stock menor, igual, cero y negativo respecto del mínimo
- **AND** se excluyen los productos con stock superior al mínimo y el producto inactivo

#### Scenario: 24 — faltante y pendiente se conservan sobre el conjunto filtrado
- **GIVEN** un producto incluido con `stock` 2 y `minStock` 5 y un pedido `pending` con 4 unidades ordenadas y 1 recibida
- **WHEN** se consulta `/low-stock`
- **THEN** `shortage` es 3 y `pendingInOrder` es 3, sin sumar el pendiente al stock ni descontarlo del faltante

#### Scenario: 25 — paginación posterior al filtrado
- **GIVEN** siete productos activos, cinco con `stock <= minStock` y dos con `stock > minStock`, y una consulta con `page=2` y `limit=2`
- **WHEN** se consulta `/low-stock`
- **THEN** `items` contiene solo dos filas del conjunto filtrado, en el orden vigente
- **AND** `total` es 5 y `totalPages` es 3, sin contar los productos excluidos

#### Scenario: 26 — resultado vacío
- **GIVEN** productos activos con `stock > minStock` o productos inactivos únicamente
- **WHEN** se consulta `/low-stock`
- **THEN** `items` es vacío, `total` y `totalPages` son 0
- **AND** la pantalla de Reportes muestra el estado vacío de stock bajo, no el estado de catálogo vacío
