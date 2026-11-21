# Propuesta: Configuración del comercio y tickets históricos

## Por qué
Implementar el módulo 07 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- BusinessSettings singleton editable admin.
- Integrar snapshot comercial atómico al confirmar Sale.
- PDF no fiscal de ancho térmico (ej. 80 mm), con detalle y pagos.
- GET ticket usa exclusivamente snapshot de Sale, no live settings/product.
- Swagger, tests content type y cambios posteriores.
- PDF histórico no cambia al modificar el comercio.
- No se etiqueta factura fiscal.
- Usuario autenticado descarga ticket existente.

## Impacto
- Capacidad OpenSpec: `tickets-comercio`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/07-tickets.md`.
- Dependencia previa: `06-ventas` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
