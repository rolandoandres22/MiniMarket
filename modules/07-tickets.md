# Módulo 07 — Configuración comercial y PDF

**Estado:** pendiente | **Objetivo:** Datos del minimercado y ticket térmico histórico.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] BusinessSettings singleton editable admin.
- [ ] Integrar snapshot comercial atómico al confirmar Sale.
- [ ] PDF no fiscal de ancho térmico (ej. 80 mm), con detalle y pagos.
- [ ] GET ticket usa exclusivamente snapshot de Sale, no live settings/product.
- [ ] Swagger, tests content type y cambios posteriores.

## Pruebas de aceptación
- [ ] PDF histórico no cambia al modificar el comercio.
- [ ] No se etiqueta factura fiscal.
- [ ] Usuario autenticado descarga ticket existente.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
