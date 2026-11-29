# Propuesta: Dashboard individual del vendedor

## Por qué

El Dashboard del seller muestra el total histórico de todas las ventas, una facturación fija en `$0,00` y un listado que no se ha verificado que pertenezca al vendedor autenticado. La causa está en el frontend: `dashboard.js` consulta `GET /api/sales` y espera un `summary` que ese contrato nunca devuelve; mientras que el backend sí dispone de `Sale.sellerId`, `totalCents` y `createdAt` para producir las cifras correctas sin descargar el historial completo.

Además, `GET /api/sales` hoy devuelve todas las ventas a cualquier seller, según D32. El usuario aprobó superar esa parte del acuerdo para cumplir el requisito de no exponer ventas ajenas por API.

## Qué cambia

- **Nueva operación** `GET /api/sales/mine`, restringida a `seller`, sin parámetros de consulta: la identidad del vendedor se toma de la sesión autenticada, nunca del cliente.
- La operación devuelve en una sola respuesta el `summary` del día en `America/Argentina/Buenos_Aires` (ventas confirmadas y facturación real en centavos) y las últimas cinco ventas propias de cualquier día, ordenadas `createdAt DESC, _id DESC`.
- **BREAKING (parcial):** `GET /api/sales` pasa a filtrar por `sellerId` cuando lo consulta un seller; el admin conserva el listado general. La página `/ventas` del seller también queda limitada a sus operaciones.
- El Dashboard del seller usa la nueva operación y rotula las tarjetas como «Mis ventas de hoy», «Mi facturación de hoy» y «Mis últimas ventas», con cero y estado vacío cuando corresponde.
- Las ventas canceladas siguen mostrándose en el historial con su badge, pero no cuentan en las tarjetas diarias. Las ventas confirmadas y sus importes persistidos no se modifican.
- Se documenta el contrato en OpenAPI, `.env.example`, README y `reference/07-registro-de-decisiones.md` (ADR-038), y se agregan pruebas de regresión.

## Capabilities

### Modified Capabilities

- `ventas-cancelaciones`: agrega la lectura agregada individual del seller y acota el listado general para ese rol.

### New Capabilities

- Ninguna.

## Impacto

- Frontend: `frontend/js/pages/dashboard.js`, `frontend/js/services/salesService.js` y la suite del Dashboard.
- Backend: ruta, controlador, servicio, validador, wiring y documentación de `GET /api/sales` y `GET /api/sales/mine`.
- Permisos: solo se estrecha la lectura del seller; no cambian la autenticación, la emisión de tickets, las cancelaciones ni los permisos del admin.
- El Dashboard admin, las tarjetas de stock y catálogo, la configuración, Vercel y los módulos de inventario, precios y pagos quedan fuera del alcance.
- Dependencias: ninguna nueva; requiere MongoDB con índice compuesto `sellerId` + `createdAt` ya presente en el modelo de ventas.

## Corrección posterior a la verificación (2026-11-29)

La prueba en navegador detectó que el listado general mostraba ventas propias y `/sales/mine` devolvía cero. Se añade el casteo explícito a `ObjectId` en la agregación y se fija el reloj de 24 h en el formateador de fechas. No se crea otro change: la corrección cierra este mismo `12-dashboard-seller`, que sigue sin archivarse. El detalle, comandos y resultados están en `design.md`, `tasks.md`, `reference/07-registro-de-decisiones.md` y `modules/10-entrega.md`.
