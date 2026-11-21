# Módulo 05 — Movimientos auditables e idempotencia

**Estado:** pendiente | **Objetivo:** Entradas, ajustes, stock negativo y seguridad concurrente.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Modelo append-only StockMovement + referencias origen.
- [ ] Ingresos y ajustes por admin/seller; motivo ajuste obligatorio.
- [ ] Actualizar saldo y movimiento atómicamente; no lost updates.
- [ ] Crear IdempotencyRecord / estrategia de key+fingerprint y documentarla.
- [ ] Saldo negativo permitido y compensación por nuevo movimiento.
- [ ] Probar reintentos y concurrencia.

## Pruebas de aceptación
- [ ] -5 +10 = 5 con único movimiento +10.
- [ ] Reintento misma key/payload no vuelve a sumar.
- [ ] Movimientos nunca se borran para corregir.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
