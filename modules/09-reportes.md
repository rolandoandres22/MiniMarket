# Módulo 09 — Consultas administrativas

**Estado:** pendiente | **Objetivo:** Reportes por fechas, ranking de productos y stock bajo.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Reportes admin-only con `req.query` fechas paginadas/validadas.
- [ ] Exclusión de ventas canceladas de ingresos y ranking.
- [ ] Aggregation MongoDB para cantidad de productos más vendidos.
- [ ] Stock real y pendiente de recibir visibles por separado.
- [ ] Swagger y tests permisos/fechas.

## Pruebas de aceptación
- [ ] Seller recibe 403.
- [ ] Cancelaciones no inflan ingresos.
- [ ] Pedidos pendientes no aumentan stock disponible.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
