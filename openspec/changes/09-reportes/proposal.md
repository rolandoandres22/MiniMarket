# Propuesta: Reportes comerciales

## Por qué
Implementar el módulo 09 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Reportes admin-only con `req.query` fechas paginadas/validadas.
- Exclusión de ventas canceladas de ingresos y ranking.
- Aggregation MongoDB para cantidad de productos más vendidos.
- Stock real y pendiente de recibir visibles por separado.
- Swagger y tests permisos/fechas.
- Seller recibe 403.
- Cancelaciones no inflan ingresos.
- Pedidos pendientes no aumentan stock disponible.

## Impacto
- Capacidad OpenSpec: `reportes`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/09-reportes.md`.
- Dependencia previa: `08-pedidos` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
