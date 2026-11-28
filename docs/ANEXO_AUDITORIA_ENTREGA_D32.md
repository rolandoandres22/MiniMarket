# Anexo de auditoría de Entrega — D32 (2026-11-27)

**Alcance autorizado:** cierre de `GET /api/sales` y formalización de permisos de Ventas. No se iniciaron D33–D35, no se archivó ningún change, no se reescribió el change archivado de Ventas ni la spec normativa base, no se modificaron dependencias, Tickets funcionales, modelos ajenos ni specs base. No se hicieron operaciones Git de escritura.

## 1. Estado inicial y respaldo

- **Rama / HEAD:** `main` / `245bc7329bbd69e64ae64eb7e146f61df43e751d`.
- **`git status --porcelain=v1` inicial:** 220 entradas (30 `M`, 20 `D`, 170 `??`, 0 staging).
- **OpenSpec inicial:** `10-entrega 3/15`, `07-tickets 31/32`, 8 changes archivados y 8 specs base.
- **Respaldo creado antes de cualquier edición:** `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D31-PRE-D32-BACKUP-20261127`.
- **Contenido:** 337 archivos; `MANIFEST.sha256` con SHA-256 `ce43735a91dea4fdc41c7e956b0c1bb5d780af93dad7e450feeab867a6d8eddb`.
- **Verificación previa:** 337/337 hashes coincidentes, 0 ausentes, 0 extras, 0 `.env` real, 0 logs y 0 `node_modules`. Se conservaron los 47 respaldos anteriores (48 en total tras la creación).
- **Confirmación adicional:** inmediatamente antes de editar se repitió la comparación: 337/337, 0 diferencias. Los únicos extras frente al manifiesto D31 eran el anexo D31 y la prueba de `TRUST_PROXY`, ambos legítimos de D31.

## 2. Correspondencia requisito → diseño → tareas → pruebas

| Nivel | Fuente y contenido |
|---|---|
| Requisito | `reference/03-contratos-api.md:29` (`POST/GET /api/sales`), `reference/01-requisitos.md:15` (vendedor consulta todas las ventas, no reportes) y `reference/03-contratos-api.md:30-32` (operaciones separadas). |
| Diseño | `openspec/changes/archive/2026-11-26-06-ventas/design.md:43`: envelope, defaults, límite, orden y solo lectura; `openspec/specs/ventas-cancelaciones/spec.md:271-274`: cobertura OpenAPI. |
| Decisión | D32 en `reference/07-registro-de-decisiones.md`: listado general para admin/seller; detalle, ticket y cancelación ajenos siguen prohibidos para seller por D9/D16. Sin ADR nuevo. |
| Tareas | T1 (auditoría), T2 (Swagger), T9 (sin funcionalidad nueva no acordada) y T11 (documentación ya marcada). T10 queda pendiente por instalación limpia. |
| Pruebas | D32-01…D32-10 en validador, servicio, router y contratos OpenAPI; ajuste de dos aserciones históricas y adaptación de un doble de router. |

## 3. Implementación

| Archivo | Cambio |
|---|---|
| `src/validators/saleListing.validator.js` | Nuevo. Solo `page`/`limit`, notación decimal canónica, defaults `1`/`20`, máximo `100`, errores ADR-008 y rechazo de parámetros desconocidos. |
| `src/services/saleListingService.js` | Nuevo. `countDocuments` + `find` con proyección allowlist, orden `createdAt DESC, _id DESC`, `skip` seguro con `BigInt`, envelope y reconstrucción pública campo por campo. |
| `src/services/index.js` | Crea e inyecta `saleListingService` sobre el mismo `SaleModel`; sin transacciones ni idempotencia nuevas. |
| `src/controllers/sale.controller.js` | Nuevo handler `list` que valida `req.query` y devuelve el envelope. |
| `src/routes/sale.routes.js` | `router.get('/', saleController.list)` antes de `/:id`, tras `authenticate` y `authorize('admin','seller')`, sin CSRF. |
| `src/app.js` | Pasa `saleListingService` al controlador de Ventas. |

No se cambiaron `src/models/sale.model.js`, `src/services/saleCancellationService.js`, `src/controllers/ticket.controller.js`, `withTransaction`, la numeración, los movimientos de stock ni los registros de idempotencia.

## 4. Proyección, paginación y ausencia de escrituras

- Proyección permitida: `_id` (solo para derivar `id`), `saleNumber`, `sellerId`, `items`, `discount`, `totalCents`, `paymentMethod`, `status`, `businessSnapshot`, `cancellation`, `createdAt` y `updatedAt`.
- `confirmation`, `__v`, revisiones, tokens, `resultBody`, `requestFingerprint` y claves de idempotencia no se piden ni se publican. Aun si un doble devuelve campos extra, el mapeador allowlist los descarta.
- `items` se limita a `productId`, `name`, `barcode`, `quantity`, `unitPriceCents` y `subtotalCents`; `discount` a `type`, `value` y `amountCents`; `businessSnapshot` a `name`, `address`, `phone` y `footer?`; `cancellation.deltas` a `productId` y `quantity`.
- `totalPages = 0` si `total = 0`; si `page > totalPages`, se devuelve `items: []` sin consultar documentos y sin `skip` inseguro.
- No se instrumentó ninguna escritura en el servicio: solo `countDocuments` y `find`. Las pruebas unitarias capturan la proyección, el filtro `{}`, el sort, el skip y el limit.

## 5. Permisos y frontera seller

- Admin y seller pueden ejecutar `GET /api/sales`; un rol distinto recibe `403` y una solicitud sin sesión `401`.
- El listado no filtra por `sellerId`: el seller ve todas las ventas, conforme a `reference/01-requisitos.md:15`.
- Ese derecho no altera `GET /api/sales/:id`, el ticket ni la cancelación: `saleCancellationService.getById` y `cancel` siguen aplicando `assertPermission`, y `createTicketController` reutiliza `getById`. La prueba D32-07 verifica `403` para seller ajeno en detalle, ticket y cancelación, y `200` para admin, sin renderizar PDF ajeno.
- D32 no habilita los reportes de `09` para seller.

## 6. OpenAPI y D31 preservado

- `/api/sales` tiene dos operaciones: el `post` histórico y el nuevo `get` con `operationId: listSales`.
- Total: **53 operaciones en 40 paths**; esquema nuevo `SaleList` con `items`, `page`, `limit`, `total` y `totalPages`, sin campos técnicos.
- `get` usa `sessionSecurity` (`[{sessionCookie: []}]`), sin CSRF, y documenta `200/400/401/403/429/500`, ambos roles, el listado general, el orden y la ausencia de escrituras.
- `sessionAndCsrfSecurity` sigue siendo `[{ sessionCookie: [], csrfToken: [] }]`; las 28 mutaciones protegidas conservan AND. GET, health y login siguen sin CSRF.
- `/api/docs` y `/api/docs.json` no se agregan como paths: son auxiliares y no hay obligación literal en el contrato. Criterio de alcance queda para T2.
- Se actualizaron `I1-01` (52→53), `D31-04` (`.get` pasa a existir y usa solo sesión) y la lista de esquemas obligatorios. No se debilitó ninguna aserción: la de `.get` se sustituye por comprobaciones más estrictas.

## 7. Pruebas ejecutadas

**Comando focal principal:**

```sh
MONGODB_URI= node --test --test-concurrency=1 \
  tests/unit/saleListingValidator.test.js \
  tests/unit/saleListingService.test.js \
  tests/unit/saleListingRoutes.test.js \
  tests/unit/openapiContracts.test.js \
  tests/unit/ticketRoutes.test.js \
  tests/unit/saleCancellationService.test.js \
  tests/unit/servicesContainer.test.js \
  tests/integration/salePreviewRoutes.test.js \
  tests/integration/businessSettingsRoutes.test.js
```

**Resultado:** 79 pruebas, **77 pasadas, 0 fallidas, 2 omitidas**, EXIT 0. Las dos omisiones son las suites HTTP de integración que requieren `MONGODB_URI`; no se usó base productiva ni Atlas.

**Verificación de preservación D31:**

```sh
node --test --test-concurrency=1 \
  tests/unit/env.test.js \
  tests/unit/openapiContracts.test.js \
  tests/integration/trustProxySecurity.test.js
```

**Resultado:** **72/72**, EXIT 0. Los avisos `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` aparecen en stderr con `trust proxy=false`; son diagnósticos de configuración, no fallos. H1 y H2 siguen vigentes.

**Asignación de cobertura:**

| Prueba | Hecho verificado |
|---|---|
| D32-01/02/03 | Defaults, canonicalidad, límites, rechazo de filtros y sobre ADR-008. |
| D32-04 | Proyección allowlist, `toJSON`, auditoría de cancelación y ausencia de internales. |
| D32-05/06 | Orden, skip/limit, página posterior, lista vacía y error interno sin detalles. |
| D32-07 | Listado general del seller frente a detalle/ticket/cancelación ajenos. |
| D32-08 | Roles HTTP, anónimo, ausencia de CSRF en GET y permanencia de las demás rutas. |
| D32-09/10 | 53 operaciones, 40 paths, contrato de `GET`, esquema `SaleList` y sin docs auxiliares. |

## 8. Ajustes de pruebas históricas

- `tests/integration/salePreviewRoutes.test.js`: el caso que esperaba `404` para `GET /api/sales` ahora verifica envelope `200`, proyección sin `confirmation`, y mantiene `404` para detalle/ticket inexistentes, `400` de validación en cancelación y confirmación sin clave.
- `tests/integration/businessSettingsRoutes.test.js`: el caso equivalente verifica `200` y envelope para admin, y conserva `404` del ticket y `400` de la confirmación sin `Idempotency-Key`.
- `tests/unit/ticketRoutes.test.js`: se agregó un doble `list` al controlador de prueba para que la creación del router no cambie la cobertura de Tickets. No se modificó código funcional de Tickets.
- No se eliminaron pruebas ni se redujeron aserciones preexistentes.

## 9. Documentación y tareas

- `README.md`: nueva fila de `GET /api/sales` y párrafo con parámetros, envelope, orden, proyección y frontera de permisos.
- `reference/07-registro-de-decisiones.md`: sección D32 nueva; historial intacto.
- `modules/10-entrega.md`: evidencia D32 y marcado solo de T1, T2 y T9.
- `openspec/changes/10-entrega/tasks.md`: T1, T2 y T9 pasan a `[x]`; T3, T5 y T11 se conservan; T10 queda sin marcar.
- `.env.example`: sin cambios porque D32 no introduce variables sensibles ni de configuración.

## 10. Validaciones SDD y comandos

| Comando | Resultado |
|---|---|
| `openspec validate 10-entrega --strict` | `Change '10-entrega' is valid`, EXIT 0 |
| `openspec validate 07-tickets --strict` | `Change '07-tickets' is valid`, EXIT 0 |
| `openspec validate --specs` | 8/8, 0 fallos, EXIT 0 |
| `openspec validate --archived` | 8/8, 0 fallos, EXIT 0 |
| `openspec instructions apply --change 10-entrega --json` | 15 tareas, 6 completadas, 9 pendientes, `state: ready`, EXIT 0 |
| `openspec doctor --json` | `healthy: true`, `status: []`, EXIT 0 |
| `git diff --check` | Sin errores de whitespace; solo avisos LF→CRLF preexistentes |
| `git status --porcelain=v1` | Sin cambios en staging |

**Comparación SHA-256 final contra el respaldo D32:** 337 archivos del manifiesto, **13 diferencias**, **0 ausentes**. Las 13 diferencias son exactamente los archivos autorizados: `README.md`, `modules/10-entrega.md`, `openspec/changes/10-entrega/tasks.md`, `reference/07-registro-de-decisiones.md`, `src/app.js`, `src/controllers/sale.controller.js`, `src/docs/openapi.js`, `src/routes/sale.routes.js`, `src/services/index.js`, `tests/integration/businessSettingsRoutes.test.js`, `tests/integration/salePreviewRoutes.test.js`, `tests/unit/openapiContracts.test.js` y `tests/unit/ticketRoutes.test.js`. Los 6 archivos nuevos de D32 son `docs/ANEXO_AUDITORIA_ENTREGA_D32.md`, `src/services/saleListingService.js`, `src/validators/saleListing.validator.js`, `tests/unit/saleListingValidator.test.js`, `tests/unit/saleListingService.test.js` y `tests/unit/saleListingRoutes.test.js`. No hay extras nuevos además de `.env` y `atlas-i6-final.log`: sus fechas de modificación son 2026-11-21 y 2026-11-22, por lo que son artefactos preexistentes deliberadamente excluidos del respaldo (sin secretos, logs ni `node_modules` en él); no fueron editados ni se leyó su contenido.

Estado final de `10-entrega`: **6/15** (T1, T2, T3, T5, T9, T11). Estado final de `07-tickets`: **31/32**. `git status --porcelain=v1` final: 225 entradas (30 `M`, 20 `D`, 175 `??`, 0 staging). Tras corregir una línea en blanco añadida al final de `modules/10-entrega.md`, `git diff --check` terminó sin errores de whitespace (solo avisos LF→CRLF preexistentes).

## 11. Bloqueos y límites reales

- **T10 no se marca:** no se ejecutó una instalación limpia verificada; no hay evidencia para afirmar instalación desde cero.
- No se ejecutó la regresión global de 1.066 pruebas ni las suites Atlas opt-in; se reutiliza como evidencia histórica la regresión D9.
- Las pruebas HTTP de integración afectadas se cargaron con `MONGODB_URI=` y quedaron omitidas: no se usó base productiva ni de Atlas.
- No se probó HTTPS real, dominios registrables distintos, despliegue multi-instancia, impresora física ni rendimiento.
- `/api/docs` y `/api/docs.json` permanecen fuera del documento OpenAPI por decisión de alcance; T2 podrá decidirlo por separado.
- No se hicieron commits, staging, archivado OpenSpec ni operaciones Git de escritura. No se imprimieron secretos.

## 12. Plan posterior (no iniciado)

D33–D35 quedan para revisión separada. D32 no continúa automáticamente con instalación limpia, regresión global, archivado de `10-entrega`, decisión final de paths de documentación ni cierre de la prueba física de Tickets.
