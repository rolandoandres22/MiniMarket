# Tareas: Ventas, descuentos y cancelaciones

## Implementación
- [ ] Modelo Sale: número atómico, ítems snapshot, seller, descuentos, pago, estado.
- [ ] POST preview informativo sin escribir, retorna versiones de precio/stock.
- [ ] Confirmar con validación de precio/stock actual; 409 si cambios desde preview.
- [ ] Advertencia stock insuficiente previo y aceptación explícita por ambos roles.
- [ ] Transacción para venta, delta stock y movimientos; idempotencia.
- [ ] Cancelar una sola vez: admin todas, seller propias; compensar exactamente cantidades.
- [ ] Snapshot de ajustes y datos del negocio al confirmar (si settings aún no existe, resolver integración módulo 07 sin inventar defaults).
- [ ] Swagger y tests concurrencia.
- [ ] Cambio de stock/precio exige revisar.
- [ ] Dos confirmaciones con misma key no duplican venta.
- [ ] Segunda cancelación es 409 y no modifica stock.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/ventas-cancelaciones/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/06-ventas.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
