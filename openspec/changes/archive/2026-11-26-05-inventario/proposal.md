# Propuesta: Inventario, ingresos y ajustes

## Por qué

`04-productos` entregó el saldo inicial del producto y dejó las modificaciones posteriores a este módulo. Sin ingresos, ajustes ni historial inmutable no se pueden auditar las variaciones de stock ni sostener las operaciones de `06-ventas` y `08-pedidos`.

## Qué cambia

- Modelo append-only `StockMovement` + referencias origen.
- Ingresos y ajustes por admin/seller; motivo ajuste obligatorio.
- Actualizar saldo y movimiento atómicamente; no lost updates.
- Crear `IdempotencyRecord` / estrategia de key+fingerprint y documentarla.
- Saldo negativo permitido y compensación por nuevo movimiento.
- Probar reintentos y concurrencia.
- -5 +10 = 5 con único movimiento +10.
- Reintento misma key/payload no vuelve a sumar.
- Movimientos nunca se borran para corregir.

Los enunciados anteriores se conservan como trazabilidad de la propuesta original. La planificación formal añade los cuatro contratos HTTP de `reference/03-contratos-api.md`, validación, errores de ADR-008, CSRF de ADR-001, cobertura OpenAPI y pruebas; no incorpora comportamiento nuevo fuera de las decisiones ratificadas abajo.

## Decisiones ratificadas (documentación, sin implementación)

1. **Arquitectura:** `InventoryService` es el único responsable de modificar `Product.stock` y registrar `StockMovement` después del alta inicial. Los endpoints HTTP son adaptadores delgados. 06 y 08 podrán reutilizar operaciones internas autorizadas dentro de sus propias transacciones. Una operación participante con sesión externa no inicia/confirma/aborta la transacción del llamador. Prohibidas llamadas HTTP internas entre módulos para modificar stock. Toda variación confirmada tiene un movimiento auditable correspondiente, sin duplicaciones.
2. **ADR-003 ratificado:** para POST manuales de inventario, `IdempotencyRecord` sin TTL; índice único `{scope,key}`; scope por operación y usuario autenticado; `Idempotency-Key` obligatoria; clave 1..255 `[A-Za-z0-9._:-]`; SHA-256 sobre DTO validado/canonicalizado con `fingerprintVersion`; defaults antes del fingerprint solo si el contrato los define; omisión != null automáticamente; replay mismo status/cuerpo; payload distinto 409; saldo/movimiento/registro en la misma transacción; manejo `E11000` específico del índice de idempotencia con reintento acotado y relectura en sesión nueva; commit ambiguo sin reejecución ciega. Ver `reference/07-registro-de-decisiones.md`.
3. **ADR-002 ratificado parcialmente (stock):** `stockRevision` entero seguro, inicial 0, oculto, no editable comercialmente, incremento atómico por variación confirmada, compensatorios incrementan, reintentos/fallos/rollback no, `Product.version`/`updatedAt` intactos, compatibilidad sin backfill sujeta a verificación, prevención de desbordamiento. Pendiente para preview de 06: revisión/fingerprint de precio, cambios de precio, formato `revisionToken`, coordinación transaccional y cambios comerciales revertidos. `stockRevision` no verifica por sí sola el preview completo.
4. **Concurrencia:** transacción MongoDB, `$inc` atómico, movimiento e idempotencia en mismo commit, saldos anterior/posterior exactos, relectura por intento, reintentos completos ante transitorios identificados, rollback total, `Number.isSafeInteger` para saldo resultante y `stockRevision`, sin lost updates. `withTransaction` no se modifica en esta ronda.
5. **Contratos HTTP aprobados:** entries `productId` + `quantity` 1..999999999 + `Idempotency-Key`; adjustments `productId` + `quantityChange` entero con signo ≠0 magnitud <=999999999 + `reason` trim 1..500 puntos de código + `Idempotency-Key`; ajustes relativos; GET stock `?productId` → `{productId,stock}`; GET movements `?productId,page,limit` default 1/20 max 100, orden `timestamp DESC,_id DESC`, envelope `{items,page,limit,total,totalPages}`. Operaciones autorizadas sobre productos inactivos; sin movimientos cantidad cero; saldo resultante entero seguro (negativo admitido); `originRef` manual `inventory.entries`/`inventory.adjustments`; admin/seller; JWT cookie; CSRF en POST; GET exento; errores ADR-008; sin 422; sin 429 comercial propio sin contrato aprobado. Paginación extrema con precaución numérica segura como en 04.

## Capabilities

### New Capabilities

- `inventario-movimientos`: saldo entero del producto, ingresos y ajustes auditables, historial append-only y respuesta idempotente ante reintentos.

### Modified Capabilities

Ninguna. `openspec/specs/` no contiene `inventario-movimientos`; las operaciones de stock posteriores al alta son la responsabilidad de este cambio.

## Impacto

- Capacidad OpenSpec: `inventario-movimientos` (`specs/inventario-movimientos/spec.md`).
- Fuentes de verdad: `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md`, `reference/06-plan.md`, `modules/05-inventario.md` y `modules/04-productos.md`.
- Dependencia previa: `04-productos` tiene **cierre técnico local aprobado** (127/140 tareas, OpenSpec estricto válido). El change **continúa abierto y no archivado** por dependencias con 05, 06 y 08. No se modifica ningún artefacto de 04.
- `Product.stock` ya existe como entero persistido sin `min: 0` (ADR-036): el alta informa saldo inicial `0..999999999` que **no crea movimiento**; las variaciones posteriores pertenecen a InventoryService/05. `PATCH` comercial y `PATCH /status` de 04 prohíben `stock`.
- `stockRevision` fue ratificado parcialmente en ADR-002; **no se agrega al modelo Product en esta ronda** ni se modifica código de 04.
- Fuera de alcance: ventas/preview/descuentos/cancelaciones (06), tickets/`BusinessSettings` (07), pedidos/recepciones/reposición (08), snapshots históricos y cualquier implementación de código.
- Este cambio **NO está implementado**. No archivar antes de ejecutar y verificar pruebas.
