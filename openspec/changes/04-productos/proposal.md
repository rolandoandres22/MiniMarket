# Propuesta: Productos y cálculo de precios

## Por qué
Implementar el módulo 04 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Modelo Product e índices barcode único incluso inactivos.
- Categoría activa; proveedores múltiples y principal asociado.
- ARS centavos, costo opcional, % opcional con costo; precio venta manual o calculado.
- Recalcular venta al cambiar costo si hay %, testear redondeo.
- No permitir PATCH directo de stock; búsqueda nombre parcial y barcode exacto.
- Dejar bloqueo de desactivación por pedido pendiente integrable en 08.
- Swagger y tests.
- No acepta barcode duplicado incluso inactivo.
- Si cambia barcode, historia de venta no se altera.
- Cambia costo y recalcula precio solo con porcentaje.

## Impacto
- Capacidad OpenSpec: `productos-precios`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/04-productos.md`.
- Dependencia previa: `03-catalogos` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
