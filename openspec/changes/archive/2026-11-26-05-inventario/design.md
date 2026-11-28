# Diseño: Inventario, ingresos y ajustes

## Contexto

`04-productos` entregó `Product.stock` como entero persistido sin `min: 0`, con saldo inicial de alta (`0..999999999`, default `0`) que no genera movimientos (ADR-036). `PATCH` comercial y `PATCH /status` prohíben `stock`. `createServices` expone modelos, `connection` y puertos inyectables. `withTransaction` reintenta transacciones completas y traduce solo WriteConflict identificado (ADR-032/033). La seguridad (JWT en cookie, roles, CSRF de doble envío) y el sobre de errores de ADR-008 están implementados. Ver `proposal.md` y `specs/inventario-movimientos/spec.md`.

Las decisiones ADR-002 (parcial stock) y ADR-003 (idempotencia manual de inventario) fueron ratificadas documentalmente el 2026-11-22 en `reference/07-registro-de-decisiones.md`. **No se implementa código en esta ronda.**

## Objetivos / No objetivos

**Objetivos:** cuatro contratos HTTP aprobados; `InventoryService` como único propietario de escrituras post-alta de `Product.stock` y `StockMovement`; operaciones internas autorizadas reutilizables por 06/08 en transacción compartida; registro append-only; transacción atómica con `$inc`; idempotencia sin TTL; stockRevision aprobado conceptualmente; OpenAPI y pruebas unitarias, HTTP e integración Atlas.

**No objetivos:** ventas, `preview`, descuentos/cancelaciones (06); PDF, tickets, `BusinessSettings` (07); pedidos/recepciones/reposición (08); editar datos comerciales de Product; reescribir snapshots históricos; modificar `withTransaction`; agregar `stockRevision` al modelo en esta ronda; implementar 06/08; cerrar la parte de precio/`revisionToken` de ADR-002.

## Decisiones ratificadas

### D1. Propiedad de inventario y contrato interno transaccional

- **Único propietario:** `InventoryService` modifica `Product.stock` y crea `StockMovement` después del alta inicial. Ningún otro módulo escribe estos campos directamente.
- **Adaptadores HTTP:** los controladores/rutas de `/api/inventory/*` validan HTTP, autenticación, CSRF y delegan al servicio.
- **Operaciones internas autorizadas:** expuestas por el servicio para uso futuro de 06/08 (p. ej. `applyStockDelta`, `registerEntry`, `registerAdjustment` o nombres equivalentes aprobados en implementación). No se implementan en esta ronda.
- **Sesión participante:** si la operación recibe `session` externa, SHALL NOT iniciar, confirmar ni abortar la transacción del llamador; SHALL usar esa sesión para todas las lecturas/escrituras. Si no recibe sesión, el servicio puede usar `withTransaction`.
- **Prohibición:** no hay llamadas HTTP internas entre módulos para modificar stock.
- **Auditoría:** toda variación confirmada genera exactamente un `StockMovement`; no duplicaciones.
- **originRef:** operaciones manuales usan `inventory.entries` o `inventory.adjustments`; 06 usa el suyo propio. Extensión mínima autorizada en P5 de 08: las recepciones usan `purchaseOrders.receipt:<orderId>:<receiptId>`, generado por el servidor y persistido en la recepción, sin cambiar los `originRef` manuales ni el contrato HTTP de 05.

### D2. ADR-003 — Idempotencia (aprobado)

- `IdempotencyRecord` sin TTL ni expiración automática.
- Índice único `{ scope: 1, key: 1 }`.
- `scope = <operación>:<userIdAutenticado>`; operaciones manuales: `inventory.entry:<userId>`, `inventory.adjustment:<userId>`.
- `Idempotency-Key` obligatoria en ambos POST. Clave string 1..255, `[A-Za-z0-9._:-]`.
- `requestFingerprint = SHA-256` sobre DTO validado y canonicalizado, con `fingerprintVersion` explícita.
- **Canonicalización:** orden estable de propiedades, tipos JSON preservados, normalización de campos definida por contrato, representación canónica de números, campos opcionales incluidos/excluidos según contrato; no depende del orden del JSON recibido.
- Defaults aplicados antes del fingerprint solo cuando el contrato los define. No equiparar automáticamente omisión con `null`.
- Misma clave + carga equivalente: replay del resultado original, mismo status HTTP y mismo cuerpo.
- Misma clave + carga diferente: `409 CONFLICT`.
- Saldo, `StockMovement` e `IdempotencyRecord` confirmado en la misma transacción.
- **E11000:** identificar específicamente el índice único de idempotencia. Si el registro ajeno no es visible por commit pendiente, aplicar reintento acotado y relectura en sesión nueva; no asumir inexistencia por ausencia temporal. Distinguir `E11000` de idempotencia de otros índices únicos.
- **Commit ambiguo:** no reejecutar ciegamente la mutación. El cliente conserva la misma clave y recupera la respuesta confirmada.
- **Logs:** no guardar claves completas ni secretos.

### D3. ADR-002 — stockRevision (aprobado parcialmente)

- Campo técnico `stockRevision` en `Product`: número entero seguro, inicial `0`.
- Incremento exactamente una vez por variación de stock confirmada, atómico con `$inc` de stock y en la misma transacción que el `StockMovement`.
- Movimientos compensatorios incrementan. Reintentos idempotentes, fallos, validaciones y rollbacks no incrementan.
- Oculto en JSON y OpenAPI. No editable por endpoints comerciales. `Product.version` y `Product.updatedAt` intactos.
- Compatibilidad con productos preexistentes sin backfill obligatorio, sujeta a verificación.
- Prevención de desbordamiento: verificar `Number.isSafeInteger` para `stockRevision` resultante; rechazar/abortar antes de persistir si no es seguro.
- **Pendiente de ADR-002 completo:** revisión/fingerprint de precio, detección de cambios de precio entre preview y confirmación, formato de `revisionToken`, coordinación transaccional con 06, criterio sobre cambios comerciales revertidos. `stockRevision` por sí sola no verifica la validez completa del preview.

### D4. Concurrencia y algoritmo transaccional

**Estrategia aprobada:** transacción MongoDB, `$inc` atómico, movimiento e idempotencia en el mismo commit, reintentos completos ante transitorios identificados, rollback total, sin lost updates. `withTransaction` no se modifica.

**Algoritmo propuesto (operación HTTP con idempotencia):**

1. **Validar HTTP/DTO**: auth, rol, CSRF (POST), `Idempotency-Key`, `productId`, cantidad/motivo, campos desconocidos. Rechazar antes de transacción.
2. **Normalizar y canonicalizar**: trim de `reason`; defaults solo si el contrato los define; construir DTO canónico y `fingerprint` SHA-256 con `fingerprintVersion`.
3. **Calcular scope**: `<operación>:<userId>`.
4. **Ejecutar en transacción** (propietaria o participante según sesión externa):
   4.1. **Reclamar idempotencia**: insertar/asegurar `IdempotencyRecord` por `scope+key`. Si `E11000` del índice de idempotencia, abortar intento actual, reabrir sesión nueva, relectura acotada; fingerprint igual → replay mismo status/cuerpo; distinto → `409 CONFLICT`; si no visible tras espera acotada, devolver error transitorio controlado sin duplicar (no asumir inexistencia).
   4.2. **Releer Product** por `_id` en sesión. Inexistente → `404`. Producto inactivo permitido para operaciones autorizadas de inventario.
   4.3. **Calcular delta**: entries `+quantity`; adjustments `quantityChange` relativo. Rechazar cero.
   4.4. **Validar coherencia**: `previousStock` leído; `newStock = previousStock + delta`; `newStockRevision = previousStockRevision + 1` (o `0+1` si ausente, sujeto a verificación). Verificar `Number.isSafeInteger(newStock)` y `Number.isSafeInteger(newStockRevision)`. La validación previa no sustituye la atomicidad: la escritura real usa `$inc`.
   4.5. **Actualizar atómicamente**: `findOneAndUpdate({_id}, {$inc:{stock:delta, stockRevision:1}}, {new:true, session, timestamps:false})`. Obtener `newStock` real; `previousStock = newStock - delta`.
   4.6. **Crear StockMovement** append-only con campos aprobados, `originRef` manual correspondiente, timestamp ISO UTC.
   4.7. **Confirmar IdempotencyRecord** con resultado congelado (status, cuerpo, movimiento/producto/saldos) en la misma transacción.
5. **Commit**. Ante resultado ambiguo, no reejecutar: el cliente reintenta con la misma clave.
6. **Errores**: transitorio identificado → reintento completo con relectura; WriteConflict agotado identificado → `409 CONFLICT`; conflicto semántico (fingerprint distinto, clave inválida) → `409/400` según corresponda; infraestructura no identificada → `500` ADR-008; nunca traducir infraestructura incierta a conflicto de negocio.

**Coherencia validación previa / `$inc`:** la verificación de `isSafeInteger` usa el saldo leído en la misma transacción/sesión; el `$inc` es la mutación real. Si una carrera cambia el saldo entre lectura y escritura dentro de la misma transacción, MongoDB detecta conflicto transitorio y se reintenta desde cero con relectura. No se usa escritura ciega sin validación de rango seguro.

## Contratos HTTP aprobados

| Método y ruta | Rol | CSRF | Request | Éxito | Errores | Idempotencia | Servicio |
|---|---|---|---|---|---|---|---|
| `POST /api/inventory/entries` | admin,seller | `X-CSRF-Token` | `{productId, quantity}`; `Idempotency-Key` | `201 {productId, previousStock, newStock, movement}` | 400,401,403,404,409,500 | Obligatoria | `inventoryService.registerEntry` |
| `POST /api/inventory/adjustments` | admin,seller | `X-CSRF-Token` | `{productId, quantityChange, reason}`; `Idempotency-Key` | `201 {productId, previousStock, newStock, movement}` | 400,401,403,404,409,500 | Obligatoria | `inventoryService.registerAdjustment` |
| `GET /api/inventory/stock` | admin,seller | Exento | query `productId` obligatorio | `200 {productId, stock}` | 400,401,404,500 | No | `inventoryService.getStock` |
| `GET /api/inventory/movements` | admin,seller | Exento | query `productId` obligatorio, `page` default 1, `limit` default 20 max 100 | `200 {items,page,limit,total,totalPages}` | 400,401,404,500 | No | `inventoryService.listMovements` |

**Reglas aprobadas:** quantity 1..999999999 entero; quantityChange entero ≠0 magnitud <=999999999, ajuste relativo; reason trim 1..500 puntos de código; no cantidad cero; saldo resultante entero seguro admitiendo negativos; productos inactivos permitidos en operaciones autorizadas; `originRef` manual `inventory.entries`/`inventory.adjustments`; orden `timestamp DESC, _id DESC`; paginación extrema con precaución numérica segura; sobre ADR-008; sin 422; sin 429 comercial propio sin contrato aprobado.

## Extensión mínima autorizada para 08-P5 (2026-11-23)

Previo consentimiento explícito del usuario, se agregó `purchaseOrderReceipt` al enum de `StockMovement` y se amplió `applyStockVariations` para aceptarlo junto a `sale`/`saleCancellation`. La operación participante:

- exige `session` externa y la usa en todas las lecturas y escrituras;
- no inicia, confirma ni aborta la transacción, no llama a `endSession` y no crea `IdempotencyRecord`; 08 posee la idempotencia y el commit;
- actualiza `Product.stock` y `stockRevision` con `$inc` atómico y `timestamps: false`, y crea un movimiento por producto;
- no migró ni reinterpretó movimientos históricos: los tipos `entry`, `adjustment`, `sale` y `saleCancellation` conservan su significado;
- conserva los cuatro endpoints y el contrato HTTP de 05; no agrega variables de entorno.

Verificación: `tests/unit/applyStockVariations.test.js` y la suite real de recepciones de 08 con `PURCHASE_ORDER_RECEIPT_RACE_TESTS=1`. Esta extensión no cierra formalmente 05 ni habilita otros usos del nuevo tipo.

## Riesgos / Mitigaciones

- **E11000 por índice equivocado** → inspeccionar metadatos del error y solo tratar como idempotencia el índice `scope+key`.
- **Registro no visible por commit pendiente** → reintento acotado + relectura en sesión nueva; nunca asumir inexistencia.
- **Commit ambiguo** → no reejecutar; cliente reutiliza misma clave.
- **Desbordamiento de stockRevision** → `Number.isSafeInteger` y rechazo controlado.
- **Paginación extrema** → validar page/limit como enteros seguros y calcular skip con precaución, como en 04.
- **Falta de Atlas** → no declarar aprobada atomicidad/concurrencia; registrar limitación.

## Open Questions

- Ninguna para iniciar la planificación; quedan pendientes de implementación/verificación: compatibilidad real de `stockRevision` sin backfill, comportamiento observado de `E11000` bajo transacción, y límites de reintento acotado ante visibilidad diferida. La parte de precio/`revisionToken` de ADR-002 sigue fuera de 05.
