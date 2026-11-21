# Módulo 04 — Productos, proveedores y precios

**Estado:** pendiente | **Objetivo:** Modelos comerciales, código único, costo opcional, ganancia, búsqueda.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Modelo Product e índices barcode único incluso inactivos.
- [ ] Categoría activa; proveedores múltiples y principal asociado.
- [ ] ARS centavos, costo opcional, % opcional con costo; precio venta manual o calculado.
- [ ] Recalcular venta al cambiar costo si hay %, testear redondeo.
- [ ] No permitir PATCH directo de stock; búsqueda nombre parcial y barcode exacto.
- [ ] Dejar bloqueo de desactivación por pedido pendiente integrable en 08.
- [ ] Swagger y tests.

## Pruebas de aceptación
- [ ] No acepta barcode duplicado incluso inactivo.
- [ ] Si cambia barcode, historia de venta no se altera.
- [ ] Cambia costo y recalcula precio solo con porcentaje.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
