# Módulo 06 — Ventas, descuentos y cancelación

**Estado:** pendiente | **Objetivo:** Vista previa, confirmación con control de versión, idempotencia y snapshots.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Modelo Sale: número atómico, ítems snapshot, seller, descuentos, pago, estado.
- [ ] POST preview informativo sin escribir, retorna versiones de precio/stock.
- [ ] Confirmar con validación de precio/stock actual; 409 si cambios desde preview.
- [ ] Advertencia stock insuficiente previo y aceptación explícita por ambos roles.
- [ ] Transacción para venta, delta stock y movimientos; idempotencia.
- [ ] Cancelar una sola vez: admin todas, seller propias; compensar exactamente cantidades.
- [ ] Snapshot de ajustes y datos del negocio al confirmar (si settings aún no existe, resolver integración módulo 07 sin inventar defaults).
- [ ] Swagger y tests concurrencia.

## Pruebas de aceptación
- [ ] Cambio de stock/precio exige revisar.
- [ ] Dos confirmaciones con misma key no duplican venta.
- [ ] Segunda cancelación es 409 y no modifica stock.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
