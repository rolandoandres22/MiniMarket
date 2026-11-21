# Propuesta: Ventas, descuentos y cancelaciones

## Por qué
Implementar el módulo 06 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Modelo Sale: número atómico, ítems snapshot, seller, descuentos, pago, estado.
- POST preview informativo sin escribir, retorna versiones de precio/stock.
- Confirmar con validación de precio/stock actual; 409 si cambios desde preview.
- Advertencia stock insuficiente previo y aceptación explícita por ambos roles.
- Transacción para venta, delta stock y movimientos; idempotencia.
- Cancelar una sola vez: admin todas, seller propias; compensar exactamente cantidades.
- Snapshot de ajustes y datos del negocio al confirmar (si settings aún no existe, resolver integración módulo 07 sin inventar defaults).
- Swagger y tests concurrencia.
- Cambio de stock/precio exige revisar.
- Dos confirmaciones con misma key no duplican venta.

## Impacto
- Capacidad OpenSpec: `ventas-cancelaciones`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/06-ventas.md`.
- Dependencia previa: `05-inventario` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
