# Propuesta: Reportes comerciales

## Por qué
Implementar el módulo 09 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Reportes admin-only con `req.query` fechas paginadas/validadas.
- Exclusión de ventas canceladas de ingresos y ranking.
- Aggregation MongoDB para cantidad de productos más vendidos.
- Stock real y pendiente de recibir visibles por separado.
- Swagger y tests permisos/fechas.
- Seller recibe 403.
- Cancelaciones no inflan ingresos.
- Pedidos pendientes no aumentan stock disponible.

## Impacto
- Capacidad OpenSpec: `reportes`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/09-reportes.md`.
- Dependencia previa (P09-00, corrección documental del 2026-11-23): `08-pedidos` tiene **cierre técnico local aprobado, 54/54 tareas completas y no está archivado**. No se requiere archivarlo para comenzar `09-reportes`. Se conserva el precedente de D11/D15/P08-13: el cierre técnico local, no el archivado, habilita al módulo siguiente.
- Estado actual (I4, 2026-11-24): los tres endpoints están implementados, verificados con MongoDB real y auditados localmente; las 14 casillas canónicas quedan satisfechas. **No archivar**: el cambio permanece abierto hasta la aprobación expresa del usuario y `10-entrega` no se inicia.
- Nota I0 (2026-11-23): esta ronda solo formalizó decisiones y contratos; no implementó endpoints, servicios ni pruebas, y las 14 casillas permanecieron pendientes.
