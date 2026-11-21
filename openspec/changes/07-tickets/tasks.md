# Tareas: Configuración del comercio y tickets históricos

## Implementación
- [ ] BusinessSettings singleton editable admin.
- [ ] Integrar snapshot comercial atómico al confirmar Sale.
- [ ] PDF no fiscal de ancho térmico (ej. 80 mm), con detalle y pagos.
- [ ] GET ticket usa exclusivamente snapshot de Sale, no live settings/product.
- [ ] Swagger, tests content type y cambios posteriores.
- [ ] PDF histórico no cambia al modificar el comercio.
- [ ] No se etiqueta factura fiscal.
- [ ] Usuario autenticado descarga ticket existente.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/tickets-comercio/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/07-tickets.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
