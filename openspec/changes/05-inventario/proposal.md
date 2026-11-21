# Propuesta: Inventario, ingresos y ajustes

## Por qué
Implementar el módulo 05 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Modelo append-only StockMovement + referencias origen.
- Ingresos y ajustes por admin/seller; motivo ajuste obligatorio.
- Actualizar saldo y movimiento atómicamente; no lost updates.
- Crear IdempotencyRecord / estrategia de key+fingerprint y documentarla.
- Saldo negativo permitido y compensación por nuevo movimiento.
- Probar reintentos y concurrencia.
- -5 +10 = 5 con único movimiento +10.
- Reintento misma key/payload no vuelve a sumar.
- Movimientos nunca se borran para corregir.

## Impacto
- Capacidad OpenSpec: `inventario-movimientos`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/05-inventario.md`.
- Dependencia previa: `04-productos` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
