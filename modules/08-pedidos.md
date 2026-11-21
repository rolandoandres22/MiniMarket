# Módulo 08 — Pedidos, reposición y recepciones

**Estado:** pendiente | **Objetivo:** Sugerencias agrupadas y pedidos con diferencias de entrega.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Modelo PurchaseOrder: draft/pending/received/cancelled y closureOutcome complete/short/none.
- [ ] Sugerencias agrupan proveedor principal, pendiente por recibir, stock real y faltante; no inferir pedido auto.
- [ ] Si proveedor principal inactivo, advertir y dejar elegir alternativo activo asociado.
- [ ] Editar pedido pendiente solo antes de recepciones; cantidades admin manuales.
- [ ] Recepciones parciales, sucesivas y excedentes con trazabilidad, transacción e idempotencia.
- [ ] Cierre manual por admin con cero unidades y motivo obligatorio; no confundir con recepción física.
- [ ] No cancelar si ya tuvo recepciones; bloquear desactivación de producto en pending.
- [ ] Swagger, pruebas de estados.

## Pruebas de aceptación
- [ ] Pedido 20 recibido 25 conserva ambos números.
- [ ] Pedido cero recibido cerrado tiene outcome none.
- [ ] Producto con pedido pendiente no se desactiva.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
