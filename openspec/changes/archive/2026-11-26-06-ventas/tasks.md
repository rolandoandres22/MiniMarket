# Tareas: Ventas, descuentos y cancelaciones

## 1. Convenciones

- Las 60 tareas se ejecutaron con autorización expresa por incremento entre I1 e I6. Una casilla solo se marcó con evidencia de ejecución real; la planificación original se conserva.
- Cada tarea termina en un resultado verificable (archivo, prueba, esquema o comando con salida observada). No se declaran pruebas aprobadas sin ejecutarlas.
- Los incrementos son secuenciales: I1 → I2 → I3 → I4 → I5 → I6. Cada uno se inició solo tras autorización expresa.
- Las referencias `Rxx-Sxx` corresponden a los requisitos y escenarios de `specs/ventas-cancelaciones/spec.md`; las referencias `§n` corresponden a `design.md`.
- No se modifica `withTransaction`, no se instalan dependencias, no se aumenta concurrencia y no se archiva 04 ni 05.

## 2. I1 — Modelos, contadores, revisiones y utilidades puras

Estado observable al cerrar I1 el 2026-11-22: solo sus 15 casillas estaban marcadas e I2–I6 permanecían sin ejecutar. Posteriormente I2–I6 se ejecutaron con autorización expresa por incremento; el estado vigente es 60/60 con evidencia en `modules/06-ventas.md`. La documentación Swagger del token quedó cubierta en I3.5 y auditada en I6.

- [x] I1.1 Crear el esquema `Sale` con renglones embebidos, campos públicos e internos de §2.1 y proyección que omita `confirmation`; resultado: test de modelo que verifica la forma JSON y la ausencia del campo interno.
- [x] I1.2 Definir índices `{ saleNumber: 1 }` único, `{ sellerId: 1, createdAt: -1 }` y `{ createdAt: -1 }`; resultado: test que comprueba los índices declarados y rechaza un `saleNumber` duplicado.
- [x] I1.3 Crear el esquema `Counter` con índice único sobre `key`, `sequence` y la inicialización idempotente `updateOne(... $setOnInsert ... { upsert: true })` separada de la transacción; resultado: test de unicidad, de relectura ante `E11000` de inicialización y carrera real de N inicializaciones concurrentes (R01-S02).
- [x] I1.4 Agregar `Product.priceRevision` técnico, seguro, oculto y con default `0` según §3; resultado: test de modelo y de invisibilidad en JSON/OpenAPI (cambio mínimo previsto en 04, sin tocar `version` ni `updatedAt`).
- [x] I1.5 Rechazar `priceRevision` como campo desconocido en altas, ediciones y `/status` de productos; resultado: test HTTP de `400 VALIDATION_ERROR` con detalle.
- [x] I1.6 Calcular el cambio efectivo de precio después de resolver ADR-004/035 y aplicar `$inc { version: 1, priceRevision: 1 }` solo si `salePriceCents` difiere; resultado: tests de no-op, MANUAL, CALCULATED, transición de modalidad y PATCH mixto nombre+precio.
- [x] I1.7 Implementar la condición atómica con `expectedVersion` y `$or` de existencia/`< MAX_SAFE_INTEGER` para documentos legacy; resultado: test con un producto sin `priceRevision` persistido que confirma `$inc` a `1`.
- [x] I1.8 Implementar control de overflow con `Number.isSafeInteger(actual)` y `Number.isSafeInteger(actual + 1)`; resultado: test de `500 INTERNAL_ERROR` sin escrituras al alcanzar el límite.
- [x] I1.9 A→B→A: dos ediciones efectivas incrementan `0→1→2`; resultado: test que rechaza un token con revisión `0` aunque el precio actual vuelva a A (R03-S01).
- [x] I1.10 Implementar la calculadora monetaria con `BigInt`, half-up único y validación de todos los límites de §6; resultado: tests de medio centavo, cero, máximos, descuento porcentual y fijo, y rechazo de descuento > subtotal (R06).
- [x] I1.11 Verificar que un descuento elevado no oculte un subtotal intermedio fuera de rango; resultado: test de `400` por subtotal antes del descuento (R06-S03).
- [x] I1.12 Implementar canonicalización y `requestFingerprint` con `fingerprintVersion` explícito y orden canónico por `productId`; resultado: tests de equivalencia ante distinto orden del payload y de sensibilidad a token alterado (R02-S03, R04).
- [x] I1.13 Validar renglones: duplicados → `400`, cantidades `1..999999999`, `items.length 1..100`, enums y campos desconocidos; resultado: tests de R13-S01 a R13-S03.
- [x] I1.14 Crear el codec de `revisionToken` (B64URL + exp + HMAC-SHA256, `timingSafeEqual`, clave derivada de `JWT_SECRET`), documentando que la firma da integridad/autenticidad según la clave y **no cifra** el payload; resultado: tests de integridad, canonicidad, expiración, `v`/`op`/`sub`, rotación y legibilidad del payload sin exponer contadores como JSON (R02-S02, R03-S03).
- [x] I1.15 Registrar el TTL de 10 minutos y el formato del token en utilidades y constantes; resultado: test de `exp - iat === 600000` y documento Swagger preparado en I6.

## 3. I2 — BusinessSettings y snapshot comercial

I2 se ejecutó y verificó el 2026-11-22 tras autorización expresa. El proveedor de snapshot queda listo para que I4 lo invoque con la sesión de la confirmación; no se inserta `Sale`, no se mueve stock y no se generan tickets.

- [x] I2.1 Crear el esquema `BusinessSettings` como documento único con `name`, `address`, `phone` obligatorios y `footer?` opcional, sin defaults comerciales; resultado: test de modelo y de validación de límites derivados de ADR-029/036.
- [x] I2.2 Exponer `GET /api/business-settings` autenticado y `PATCH /api/business-settings` solo admin con CSRF; resultado: tests HTTP de `200/400/401/403` y de rechazo de campos desconocidos.
- [x] I2.3 Implementar el proveedor de snapshot fail-closed que lee con la sesión y copia a `Sale.businessSnapshot`; resultado: test de que la lectura usa la sesión de la transacción y que el snapshot queda congelado (R09-S01).
- [x] I2.4 Hacer fallar la confirmación con `409 CONFLICT` y sin escrituras si falta el documento o algún campo obligatorio; resultado: test de R09-S02 con conteo de documentos antes y después.
- [x] I2.5 Documentar que 07 reutilizará este componente y no añadir endpoint de ticket ni generador PDF; resultado: revisión del diff y ausencia de rutas de ticket (R09-S03).

## 4. I3 — Preview y token firmado

- [x] I3.1 Implementar `POST /api/sales/preview` con validación, búsqueda de productos existentes y activos, y orden canónico; resultado: tests de R08-S01, R08-S04 y R02-S03.
- [x] I3.2 Calcular importes y las magnitudes `stockResultante = stockActual − cantidadSolicitada`, `deficitFinal = max(0, −stockResultante)`, `deficitInicial = max(0, −stockActual)`, `incrementoDeficit = deficitFinal − deficitInicial` y `requiereAceptacionNegativo = stockResultante < 0` con `BigInt` y conversión exacta a entero seguro, sin usar `minStock` para la aceptación; resultado: tests de los casos A–E (incluido C con stock inicial negativo), de desglose y de rango de importes (R06, R07-S01).
- [x] I3.3 Emitir el `revisionToken` con todos los claims de §4 —`priceRevision` y `stockRevision` dentro del payload firmado, `deficitFinal` por renglón y `acceptsNegativeStock`, sin duplicar `deficitInicial`/`incrementoDeficit`— y `previewFingerprint`; resultado: test de emisión y verificación round-trip y de que el preview publica déficit final e incremento pero no contadores (R02-S02).
- [x] I3.4 Asegurar cero escrituras y no publicar contadores: la respuesta trae datos comerciales y el token, sin `priceRevision` ni `stockRevision`; resultado: test que compara conteos y revisiones antes/después y valida la forma de la respuesta (R02-S01, R14-S03).
- [x] I3.5 Documentar el token y el TTL de 10 minutos en OpenAPI; resultado: validación del esquema de request/response de preview.

## 5. I4 — Confirmación, transacciones e idempotencia

- [x] I4.1 Implementar el orden obligatorio de §5: validación sintáctica → fingerprint → consulta de IdempotencyRecord → replay/409 → validación de token solo en operación nueva → confirmación; resultado: test de orden mediante dobles instrumentados (R03-S04, R04).
- [x] I4.2 Construir el `requestFingerprint` desde el DTO validado, tratando el token como valor opaco; resultado: test de que no se decodifica el token antes de la consulta de idempotencia.
- [x] I4.3 Consultar y escribir `IdempotencyRecord` con `scope = sales.confirm:<userId>`, índice único y sin TTL; resultado: test de persistencia sin `expiresAt` y de aislamiento por usuario.
- [x] I4.4 Devolver status y cuerpo originales cuando clave y fingerprint coinciden, sin validar token ni estado comercial; resultado: tests de replay con token vencido y con producto desactivado (R04-S01, R08-S03).
- [x] I4.5 Responder `409 CONFLICT` si la misma clave se usa con distinto fingerprint; resultado: test de R04-S02.
- [x] I4.6 Manejar clave reclamada sin resultado visible con reintento acotado y relectura en sesión nueva, sin reejecutar; resultado: test de R04-S03.
- [x] I4.7 Releer productos con la sesión y comparar `priceRevision`, `stockRevision`, `unitPriceCents` e `isActive`; resultado: tests de R03-S01, R03-S02, R08-S02 y de multiproducto con un solo 409.
- [x] I4.8 Verificar descuento, pago, `deficitFinal` firmado, Bandera de negativo y `requiereAceptacionNegativo` recalculado con la sesión contra el token, conservando `409` si difiere `priceRevision` o `stockRevision`; resultado: tests de R03-S01, R03-S02, R06-S04, R07-S01 y R07-S02.
- [x] I4.9 Obtener `saleNumber` con `$inc` sobre el documento ya existente, sin `upsert` en la transacción; un `E11000` inesperado aborta y responde `500`, nunca se reintenta como transitorio; resultado: tests de R01-S01 y R01-S02, unicidad, rollback y carrera de inicialización.
- [x] I4.10 Insertar `Sale` con snapshots de producto y comercio en la misma transacción; resultado: test de coexistencia de Sale, movimientos, contador e IdempotencyRecord en un solo commit.
- [x] I4.11 Abortar todo ante cualquier error intermedio; resultado: test de R05-S01 con verificación de ausencia de efectos.
- [x] I4.12 Implementar `applyStockVariations` con sesión externa obligatoria, agrupación por `productId`, sin IdempotencyRecord propio y sin control de transacción; resultado: tests de R05-S02 y R05-S03 (extensión controlada de 05).
- [x] I4.13 Ampliar el enum de `StockMovement` con `sale` y `saleCancellation` y usar `originRef` `sales.confirm:<saleId>`; resultado: test de modelo y de historial (R14-S01).
- [x] I4.14 Verificar que `registerEntry`, `registerAdjustment`, `getStock` y `listMovements` permanecen intactos; resultado: regresión de 05 (R14-S02).

## 6. I5 — Cancelación, concurrencia y pruebas Atlas opt-in

- [x] I5.1 Implementar la transición condicional `confirmed → cancelled` con permisos por rol; resultado: tests de R10-S01 y R12-S01.
- [x] I5.2 Reponer exactamente los deltas de `Sale.items` con `saleCancellation` y `stockRevision` en la misma transacción; resultado: test de R10-S01 y de que nunca se restaura `previousStock` histórico.
- [x] I5.3 Responder `409 CONFLICT` a la segunda cancelación y a la cancelación concurrente perdedora; resultado: tests de R10-S02 y R10-S03.
- [x] I5.4 Abortar sin stock parcial si falla la compensación; resultado: test de R10-S04.
- [x] I5.5 No agregar `Idempotency-Key` obligatoria ni crear IdempotencyRecord en cancelación; resultado: revisión del diff y test de segunda cancelación con 409.
- [x] I5.6 Definir commit ambiguo: `500 INTERNAL_ERROR` con orientación a `GET /api/sales/:id`, sin presentar el GET como replay y sin reejecutar; resultado: test de R11-S01 y de ausencia de segunda reposición.
- [x] I5.7 Propagar WriteConflict: reintento completo vía `withTransaction`, `409` solo si se identifica con certeza y `500` para infraestructura; resultado: test unitario de R11-S02.
- [x] I5.8 Ejecutar carreras reales con `SALES_ATLAS_TESTS=1` sobre `minimarket_test_06_sales_atlas`: inicialización concurrente del `Counter` (un documento), N ventas con números únicos, misma clave, misma clave/distinto payload, venta frente a ajuste de stock, venta frente a edición de precio y dos cancelaciones; resultado: salida registrada o limitación honesta si no hay replica set.
- [x] I5.9 Verificar que cada reintento relee estado, permisos y deltas; resultado: test con WriteConflict inyectado.
- [x] I5.10 Confirmar que `priceRevision` y `stockRevision` no aumentan en replay, validaciones fallidas ni rollbacks; resultado: test de conteo de revisiones.
- [x] I5.11 Cerrar R13.2 de 05 con el test de inmutabilidad de R01-S03; resultado: matriz de 05 actualizada el 2026-11-22 tras ejecutar y aprobar la prueba sobre base aislada (39 verificados, 1 parcial, 0 pendientes, 0 diferidos).

## 7. I6 — OpenAPI, regresión, matriz de evidencia y cierre técnico local

- [x] I6.1 Documentar `POST /api/sales/preview`, `POST/GET /api/sales`, `GET /api/sales/:id` y `PATCH /api/sales/:id/cancel` con bodies, respuestas 2xx/4xx/5xx, cookies, CSRF y autorización; resultado: validación del contrato OpenAPI (10/10 el 2026-11-22, 29 paths y 6 operaciones de 06).
- [x] I6.2 Documentar `GET/PATCH /api/business-settings`, `Sale`, `Counter`, `BusinessSettings` y los tipos nuevos de `StockMovement`; resultado: validación de esquemas y de ausencia de campos técnicos (R14-S03, R14-S04); se agregaron los esquemas `Sale` y `Counter` que faltaban y `Counter` no se expone en operaciones.
- [x] I6.3 Actualizar README con flujo preview→confirmar→cancelar, TTL del token, uso de `Idempotency-Key`, bases aisladas y comando opt-in; resultado: revisión documental.
- [x] I6.4 Actualizar `.env.example` solo si aparece una variable nueva; resultado: diff revisado; el TTL es constante, por lo que no se espera cambio.
- [x] I6.5 Ejecutar `npm test` completo con concurrencia 1 y registrar conteo exacto de aprobadas, fallidas y omitidas; resultado: salida guardada en la ficha del módulo.
- [x] I6.6 Ejecutar `openspec validate 06-ventas --strict`, `openspec validate --specs` y `openspec instructions apply --change 06-ventas --json`; resultado: salidas registradas.
- [x] I6.7 Completar la ficha `modules/06-ventas.md` con fecha, archivos, comandos, resultados y limitaciones reales; resultado: evidencia honesta, sin casillas marcadas sin ejecución.
- [x] I6.8 Registrar en `reference/07-registro-de-decisiones.md` los ADR nuevos que surjan de la codificación, sin reabrir los aprobados; resultado: diff revisado.
- [x] I6.9 Revisar `git diff --check` y `git status`; resultado: sin errores de whitespace sustantivos y inventario claro de archivos.
- [x] I6.10 Declarar cierre técnico local **solo si** todas las tareas ejecutadas están verificadas; no archivar 04 ni 05 ni 06; resultado: ficha actualizada y estado OpenSpec sincronizado.

**Evidencia I6.3–I6.10 (2026-11-22):** README revisado con flujo, TTL, `Idempotency-Key`, bases derivadas y comandos opt-in; `.env.example` sin diff; `npm test` → 503/500/0/3, `duration_ms 258477.4501`, salida 0; validaciones OpenSpec → `06-ventas` válido, specs 3/3; ficha con matriz 14/45 (40 V, 4 S, 1 P); `reference/07-registro-de-decisiones.md` con nota de cierre y sin ADR nuevo; `git diff --check` sin errores sustantivos y `git status --short` con inventario revisado; cierre técnico local sin archivado de 04, 05 ni 06. Detalle en `modules/06-ventas.md`, sección «Evidencia de verificación (I6)».

## 8. Plan de pruebas previstas

- Unitarias puras: I1.1 a I1.15 e I4.1 a I4.7; sin base de datos.
- HTTP con base aislada `minimarket_test_06_sales`: I2.2, I2.4, I3.1 a I3.4, I4.4, I4.5, I5.1 a I5.7.
- Contrato OpenAPI: I3.5, I4.13, I6.1, I6.2.
- Atlas opt-in: I5.8 e I5.9; si no hay replica set o disponibilidad, se informa la limitación sin declarar aprobado.
- Regresión general: I4.14 e I6.5, con concurrencia 1.

## 9. Resultados verificables y evidencia

La evidencia se registra en `modules/06-ventas.md` con fecha, archivos cambiados, comandos ejecutados y salida relevante, pruebas pasadas/fallidas/no ejecutadas, desviaciones y pendientes. No se marcan tareas por expectativa: solo por salida observada.

## 10. Dependencias y límites

- Previo funcional: cierre técnico local de 05 e integración por contratos internos; **no** archivado de 05.
- 04 permanece abierto; el único cambio previsto es `priceRevision` (I1.4 a I1.9).
- R13.2 de 05 quedó verificado por I5.11 el 2026-11-22; la matriz de 05 se actualizó sin marcar tareas canónicas nuevas.
- Fuera de alcance: PDF, tickets, pedidos, reportes, frontend y cambios en `withTransaction`.

## 11. Conteos preliminares

Las cifras de la planificación anterior (12 requisitos, 30 escenarios y ~65 tareas) son **referencias preliminares, no obligatorias**. La versión formal cubre 14 requisitos, 45 escenarios y 60 tareas verificables; la cobertura se juzga por la matriz siguiente y no por el conteo.

## 12. Matriz de trazabilidad

| Fuente original | Requisito SHALL | Escenario | Decisión de diseño | Tarea | Prueba prevista |
|---|---|---|---|---|---|
| `05:11`, `01:12` preview sin persistir | R02 | R02-S01 | §7 preview sin escrituras y sin contadores públicos | I3.4 | Conteo de documentos y revisiones antes/después + forma de la respuesta sin `priceRevision`/`stockRevision` |
| `04:20`, ADR-002 A→B→A | R03 | R03-S01 | §3 monotonía de `priceRevision` | I1.9, I4.7 | Test de precio A→B→A con token viejo → 409 |
| `04:20` stock entre preview y confirmación | R03 | R03-S02 | §4 y §7 comparación de `stockRevision` | I4.7 | Test de 409 por revisión de stock |
| `04:20`, ADR-003 token vencido | R04 | R03-S04, R04-S01 | §5 idempotencia antes que token | I4.1, I4.4 | Tests casos A y B con token expirado |
| `03:28`, ADR-006 firma del token | R02 | R02-S02 | §4 HMAC integridad/autenticidad, no cifrado; revisiones legibles en Base64URL | I1.14, I3.3 | Test de payload canónico legible, `deficitFinal` firmado y contadores ausentes en JSON |
| `04:10` multiproducto | R01 | R01-S01 | §2.1 renglones embebidos | I1.1, I4.10 | Test de Sale con dos ítems y dos movimientos |
| `04:10` productos repetidos | R13 | R13-S01 | §2.1 rechazo, sin agrupación | I1.13 | Test HTTP de 400 con detalle por ítem |
| `01:12` descuentos y pagos | R06 | R06-S01, R06-S04 | §6 BigInt y half-up único | I1.10, I4.8 | Tests de medio centavo y cuatro medios de pago |
| `01:12` negativo aceptado | R07 | R07-S01, R07-S02 | §7 `deficitFinal`/`incrementoDeficit`, no déficit de mínimo | I3.2, I4.8 | Casos A–E (C con stock inicial negativo), negativo permitido y negativo nuevo → 409 |
| `01:11`, `04:21` faltante de reposición | R07 | R07-S01 | §7 distinción con `deficitFinal`/`requiereAceptacionNegativo` | I3.2 | Test de que `max(0, minStock − stockActual)` no dispara aceptación (caso A) |
| `01:10,12` producto inactivo | R08 | R08-S01, R08-S02, R08-S03 | §7 fail-closed salvo replay | I3.1, I4.7, I4.4 | Tests de preview, confirmación nueva y replay |
| `01:14`, `04:10,23` snapshots | R01, R09 | R01-S03, R09-S01 | §2.1 y §2.3 congelado | I2.3, I5.11 | Test de inmutabilidad tras editar catálogo y settings |
| `04:14` numeración | R01 | R01-S01, R01-S02 | §2.2 inicialización separada, `$inc` atómico y `E11000` no transitorio | I1.3, I4.9, I5.8 | Carrera de inicialización, N números únicos, rollback del `$inc` y `E11000` → `500` |
| `04:11,19` movimientos de venta | R05, R14 | R05-S01, R14-S01 | §8 tipos `sale`/`saleCancellation`, historial sin `stockRevision` | I4.12, I4.13 | Test de historial con campos públicos y de rollback multiproducto |
| `01:12,25-26` cancelación doble/concurrente | R10 | R10-S02, R10-S03 | §9 estado único, sin clave | I5.3 | Tests de 409 y de carrera con una sola reposición |
| ADR-003 / commit ambiguo | R11 | R11-S01 | §9 500 + GET como reconciliación | I5.6 | Test de incertidumbre sin reejecución |
| ADR-017, ADR-032 WriteConflict | R11 | R11-S02 | §9 reintento y traducción acotada | I5.7, I5.9 | Test con WriteConflict inyectado y carrera Atlas |
| ADR-008 errores | R12, R13, R14 | R13-S03, R14-S04 | §1 sobre uniforme, sin 422 | I1.13, I6.1 | Tests de 400/401/403/404/409/500 y contrato |
| ADR-001, ADR-016 JWT y CSRF | R12 | R12-S02, R12-S03 | §1 doble envío + sesión válida | I5.1, I6.1 | Tests de sesión revocada y CSRF inválido/ausente |
| ADR-002, ADR-032/033 campos técnicos | R14 | R14-S03 | §10 revisiones solo en el token firmado | I1.4, I1.5, I3.4, I6.2 | Test de proyecciones de Product/Sale/StockMovement/preview y esquemas sin contadores |
| `modules/05:20` integración | R05, R14 | R05-S02, R14-S02 | §8 interfaz interna y endpoints intactos | I4.12, I4.14 | Tests de agregación y regresión de los cuatro endpoints |
| `05` R13.2 verificado por I5.11 | R01 | R01-S03 | §2.1 inmutabilidad histórica | I5.11 | Test de venta vs. edición posterior de catálogo/settings, ejecutado y aprobado |
| `01:12`, `04:20` reintentos | R04 | R04-S02, R04-S03 | §5 fingerprint y visibilidad diferida | I4.5, I4.6 | Tests de clave reutilizada y reclamación sin resultado |
| `04:13` configuración comercial | R09 | R09-S02, R09-S03 | §2.3 fail-closed y reutilización por 07 | I2.1, I2.4, I2.5 | Tests de configuración ausente y revisión de rutas |
