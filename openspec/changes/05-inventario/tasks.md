# Tareas: Inventario, ingresos y ajustes

## Implementación
- [ ] Modelo append-only StockMovement + referencias origen.
- [ ] Ingresos y ajustes por admin/seller; motivo ajuste obligatorio.
- [ ] Actualizar saldo y movimiento atómicamente; no lost updates.
- [ ] Crear IdempotencyRecord / estrategia de key+fingerprint y documentarla.
- [ ] Saldo negativo permitido y compensación por nuevo movimiento.
- [ ] Probar reintentos y concurrencia.
- [ ] -5 +10 = 5 con único movimiento +10.
- [ ] Reintento misma key/payload no vuelve a sumar.
- [ ] Movimientos nunca se borran para corregir.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/inventario-movimientos/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/05-inventario.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
