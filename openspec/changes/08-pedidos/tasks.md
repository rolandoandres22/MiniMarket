# Tareas: Sugerencias, pedidos y recepciones

## Implementación
- [ ] Modelo PurchaseOrder: draft/pending/received/cancelled y closureOutcome complete/short/none.
- [ ] Sugerencias agrupan proveedor principal, pendiente por recibir, stock real y faltante; no inferir pedido auto.
- [ ] Si proveedor principal inactivo, advertir y dejar elegir alternativo activo asociado.
- [ ] Editar pedido pendiente solo antes de recepciones; cantidades admin manuales.
- [ ] Recepciones parciales, sucesivas y excedentes con trazabilidad, transacción e idempotencia.
- [ ] Cierre manual por admin con cero unidades y motivo obligatorio; no confundir con recepción física.
- [ ] No cancelar si ya tuvo recepciones; bloquear desactivación de producto en pending.
- [ ] Swagger, pruebas de estados.
- [ ] Pedido 20 recibido 25 conserva ambos números.
- [ ] Pedido cero recibido cerrado tiene outcome none.
- [ ] Producto con pedido pendiente no se desactiva.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/pedidos-reposicion/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/08-pedidos.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
