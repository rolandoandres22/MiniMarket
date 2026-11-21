# Propuesta: Sugerencias, pedidos y recepciones

## Por qué
Implementar el módulo 08 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Modelo PurchaseOrder: draft/pending/received/cancelled y closureOutcome complete/short/none.
- Sugerencias agrupan proveedor principal, pendiente por recibir, stock real y faltante; no inferir pedido auto.
- Si proveedor principal inactivo, advertir y dejar elegir alternativo activo asociado.
- Editar pedido pendiente solo antes de recepciones; cantidades admin manuales.
- Recepciones parciales, sucesivas y excedentes con trazabilidad, transacción e idempotencia.
- Cierre manual por admin con cero unidades y motivo obligatorio; no confundir con recepción física.
- No cancelar si ya tuvo recepciones; bloquear desactivación de producto en pending.
- Swagger, pruebas de estados.
- Pedido 20 recibido 25 conserva ambos números.
- Pedido cero recibido cerrado tiene outcome none.

## Impacto
- Capacidad OpenSpec: `pedidos-reposicion`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/08-pedidos.md`.
- Dependencia previa: `07-tickets` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
