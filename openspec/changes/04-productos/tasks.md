# Tareas: Productos y cálculo de precios

## Implementación
- [ ] Modelo Product e índices barcode único incluso inactivos.
- [ ] Categoría activa; proveedores múltiples y principal asociado.
- [ ] ARS centavos, costo opcional, % opcional con costo; precio venta manual o calculado.
- [ ] Recalcular venta al cambiar costo si hay %, testear redondeo.
- [ ] No permitir PATCH directo de stock; búsqueda nombre parcial y barcode exacto.
- [ ] Dejar bloqueo de desactivación por pedido pendiente integrable en 08.
- [ ] Swagger y tests.
- [ ] No acepta barcode duplicado incluso inactivo.
- [ ] Si cambia barcode, historia de venta no se altera.
- [ ] Cambia costo y recalcula precio solo con porcentaje.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/productos-precios/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/04-productos.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
