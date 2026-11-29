## ADDED Requirements

### Requirement: Lectura agregada del vendedor autenticado

El sistema SHALL ofrecer una operación de solo lectura para el rol `seller` que devuelva, en una sola respuesta, el resumen de su actividad del día y sus últimas cinco ventas. La identidad del vendedor SHALL tomarse exclusivamente de la sesión autenticada; la operación SHALL NOT aceptar parámetros de consulta, en particular `sellerId`, `from`, `to`, `status`, `page` ni `limit`. Un parámetro presente SHALL ser rechazado con `400 VALIDATION_ERROR` sin revelar ventas.

#### Scenario: Seller obtiene sus propias cifras y ventas

- **GIVEN** un seller autenticado con ventas confirmadas propias y ajenas
- **WHEN** solicita la lectura agregada individual
- **THEN** la respuesta contiene únicamente sus ventas y un resumen calculado solo sobre sus ventas confirmadas del día actual en `America/Argentina/Buenos_Aires`

#### Scenario: No se puede consultar la identidad ajena

- **GIVEN** un seller autenticado
- **WHEN** envía cualquier parámetro de consulta, incluido `sellerId` con el identificador de otro usuario
- **THEN** el sistema responde `400 VALIDATION_ERROR` sin ejecutar consultas sobre el identificador manipulado

#### Scenario: Comparación BSON del vendedor en la agregación

- **GIVEN** un seller autenticado cuyo identificador de sesión es una cadena hexadecimal y cuyas ventas tienen `sellerId` persistido como BSON `ObjectId`
- **WHEN** se ejecuta la agregación individual
- **THEN** el `$match` contiene un `ObjectId` válido construido a partir de la sesión, no la cadena, de modo que las ventas propias aparecen igual que en `GET /api/sales`
- **AND** una identidad que no sea un `ObjectId` hexadecimal de 24 caracteres se rechaza sin ejecutar la agregación

### Requirement: Resumen del día en hora argentina

El resumen SHALL contar solo las ventas confirmadas del vendedor durante el día actual en `America/Argentina/Buenos_Aires` y SHALL sumar sus `totalCents` persistidos. Los límites los calcula el servidor, sin depender del navegador ni de parámetros. Los importes SHALL ser centavos enteros; sin ventas, conteo e importe SHALL ser cero.

#### Scenario: Conteo y facturación de ventas confirmadas del día

- **GIVEN** ventas confirmadas propias dentro del día argentino y una venta confirmada propia de otro día
- **WHEN** el seller consulta su resumen
- **THEN** el conteo y la facturación incluyen solo las ventas del día y excluyen la venta anterior

#### Scenario: Criterio de inclusion en los limites del dia

- **GIVEN** ventas propias inmediatamente antes del inicio y exactamente en el inicio del día argentino
- **WHEN** se calcula el resumen
- **THEN** la venta anterior al inicio se excluye y la del instante inicial se incluye

#### Scenario: Ventas canceladas

- **GIVEN** una venta propia cancelada durante el día actual
- **WHEN** se calcula el resumen
- **THEN** esa venta NO se cuenta ni suma a la facturación, conforme a las reglas vigentes para ventas canceladas

#### Scenario: Sin ventas

- **GIVEN** un seller sin ventas propias
- **WHEN** consulta su resumen
- **THEN** el conteo y la facturación son cero y el listado de últimas ventas está vacío

### Requirement: Ultimas ventas propias

La operación individual SHALL devolver como máximo cinco ventas del vendedor autenticado de cualquier día, ordenadas por `createdAt DESC, _id DESC`. El listado SHALL usar la misma proyección pública del listado general: nunca expondrá `confirmation`, tokens, claves de idempotencia ni revisiones técnicas. Las ventas canceladas SHALL incluirse con su estado y auditoría de cancelación para que el frontend pueda mostrar el badge correspondiente.

#### Scenario: Ultimas cinco ventas de varios dias

- **GIVEN** más de cinco ventas propias repartidas en varios días, con al menos una cancelada
- **WHEN** el seller consulta la operación individual
- **THEN** recibe exactamente las cinco más recientes por `createdAt DESC, _id DESC`, con el estado real de cada una

#### Scenario: Aislamiento entre vendedores

- **GIVEN** ventas del Seller A y del Seller B
- **WHEN** cada seller consulta la operación individual
- **THEN** cada respuesta contiene solo las ventas de quien consulta y una venta nueva del Seller B no modifica las cifras ni el listado del Seller A

### Requirement: Listado general con alcance por rol

`GET /api/sales` SHALL seguir disponible para `admin` y `seller` sin exigir CSRF, con paginación, orden `createdAt DESC, _id DESC` y la misma proyección pública. Cuando quien consulta es `seller`, el filtro de ventas SHALL restringirse a su propio `sellerId`; un `admin` SHALL seguir viendo el total general. El listado SHALL NOT aceptar filtros por vendedor ni por período enviados por el cliente.

#### Scenario: Seller consulta el listado general

- **GIVEN** un seller autenticado y ventas de varios vendedores
- **WHEN** consulta `GET /api/sales`
- **THEN** obtiene solo sus ventas, con el envelope `{ items, page, limit, total, totalPages }` y `total` acotado a su propio historial

#### Scenario: Admin conserva el listado general

- **GIVEN** un admin autenticado y ventas de varios vendedores
- **WHEN** consulta `GET /api/sales`
- **THEN** obtiene el mismo listado general, paginación y total histórico que antes de este cambio

### Requirement: Presentacion del Dashboard del vendedor

El Dashboard del seller SHALL mostrar «Mis ventas de hoy», «Mi facturación de hoy» y «Mis últimas ventas» con los datos de la operación individual. Las dos tarjetas diarias SHALL usar el resumen del servidor; el listado SHALL usar sus últimas ventas. El formato de moneda sigue siendo ARS con dos decimales a partir de centavos enteros. Si no hay resultados, SHALL mostrar cero en las tarjetas y un estado vacío apropiado en el listado.

#### Scenario: Render del seller

- **GIVEN** un seller con respuesta individual del servidor
- **WHEN** se renderiza el Dashboard
- **THEN** las etiquetas y los valores de las tres secciones provienen de esa respuesta y no del listado general ni de un filtrado en el navegador

#### Scenario: Render sin ventas

- **GIVEN** un seller sin ventas y una respuesta individual vacía
- **WHEN** se renderiza el Dashboard
- **THEN** las tarjetas muestran cero y el listado muestra un estado vacío

#### Scenario: Dashboard admin y tarjetas de catalogo intactos

- **GIVEN** un admin autenticado
- **WHEN** se renderiza el Dashboard
- **THEN** conserva sus cuatro tarjetas y reportes generales, al igual que las tarjetas de productos con stock bajo y productos en catálogo

### Requirement: Formato horario del historial de ventas

La fecha de una venta SHALL mostrarse con reloj de 24 horas y en `America/Argentina/Buenos_Aires`, sin depender de que el navegador use el formato de 12 horas de `es-AR`. La medianoche SHALL mostrarse como `00:xx`, nunca como `12:xx` sin indicador AM/PM.

#### Scenario: Medianoche de una venta confirmada

- **GIVEN** una venta confirmada con `createdAt` `2026-11-29T03:21:05.813Z` (00:21 hora argentina)
- **WHEN** se renderiza la tabla de Ventas
- **THEN** la fecha muestra `29/11/2026, 00:21:05` y no `29/11/2026, 12:21:05`

### Requirement: Contrato publico y regresion

El contrato OpenAPI SHALL documentar la nueva operación, su restricción de rol, la ausencia de parámetros y el envelope de respuesta, y SHALL actualizar la descripción de `GET /api/sales` con el alcance por rol. Las pruebas SHALL cubrir aislamiento entre sellers, conteo y facturación diarios, ventas fuera del día, últimas cinco multi-día, canceladas, límites ART, invisibilidad por API, rol admin y las tarjetas de stock/catálogo.

#### Scenario: Verificacion automatizada

- **GIVEN** las suites focales y la regresión completa del repositorio
- **WHEN** se ejecutan después del cambio
- **THEN** las pruebas nuevas y existentes pasan y no se inventan resultados de verificación no ejecutados
