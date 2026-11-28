# Módulo 07 — Ticket térmico histórico no fiscal

**Estado:** I2 corregido, I3 verificado, I4 implementado y verificado; I5 integración/regresión/trazabilidad completadas, checklist físico pendiente | **Dependencia:** cierre técnico local aprobado de `06-ventas`, sin archivado.

## Fuentes y autoridad

- Funcional original: `reference/01-requisitos.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md` y `reference/05-criterios-aceptacion.md`.
- Decisiones previas: ADR-001, ADR-005–008, ADR-016/017, D5, D13 y cierre técnico local de 06 en `reference/07-registro-de-decisiones.md`.
- Diseño operativo: `openspec/changes/07-tickets/design.md` y delta `specs/tickets-comercio/spec.md` (R15–R20).
- No existe `reference/specs/`; no se usa como fuente. No se alteran `reference/01`–`06`, 04, 05 ni 06.

## Diseño resumido

- **Endpoint único:** `GET /api/sales/:id/ticket`; JWT válido y no revocado; admin cualquier venta, seller solo propias; GET sin CSRF; `200 application/pdf` con `Content-Disposition: inline` y filename seguro desde `saleNumber`; errores JSON ADR-008 `400/401/403/404/500`, sin `422`.
- **Historicidad:** contenido solo desde la proyección de `Sale` reutilizando `GET /api/sales/:id`. No se consulta `Product`, `User` ni `BusinessSettings` vigente; no se recalculan importes; no se crea otro snapshot. Vendedor omitido por falta de nombre congelado.
- **Contenido:** comercio, número, fecha, ítems, cantidades, precios, subtotales, descuento, total, pago y «Comprobante no fiscal». Sin CUIT, CAE, ARCA, impuestos, logo, campos técnicos ni auditoría.
- **Canceladas:** `200` con «CANCELADA», motivo/fecha de `Sale.cancellation` y valores originales sin inversión; sin reposición de stock ni nueva cancelación.
- **PDF:** bajo demanda y en memoria con `pdf-lib@1.17.1` (instalada en I3); contenido comercial puro → `buildTicketLayout` → `renderPdf`, sin disco, DB, HTTP ni USB; mismo `Sale` → mismo contenido comercial, sin determinismo byte a byte. Helvetica/WinAnsi cubre acentos, ñ y símbolos; los glifos no cubiertos se rechazan.
- **Hardware:** Global TP-POS58-USB THERMAL PRINTER, térmica directa, USB, papel 58 mm, cliente Windows. Página de 58 mm físicos (`≈164.4094 pt`), altura dinámica, monocromo, márgenes/ancho útil configurables y provisionales, texto envolvente, pie reservado y paginación segura. Sin A4 ni escalado automático.
- **Impresión:** backend → GET del PDF → cliente Windows → visor/diálogo → controlador → USB. Sin acceso USB desde Node.js; impresión silenciosa, ESC/POS, corte, Bluetooth y cajón de dinero fuera de alcance y no asumidos.
- **R09-S03:** verificado por integración real el 2026-11-23 con preview/confirmación, snapshots, cambios vigentes por contrato, extracción del PDF y cero escrituras. La actualización `P → V` en `06-ventas` se propone, no se ejecuta sin autorización separada.

## Tareas de implementación

- [x] I2: contenido comercial puro, formato de centavos, cancelación, envolvente y pruebas unitarias.
- [x] I3: geometría 58 mm, layout, adaptador `pdf-lib`, metadata, paginación y pruebas de PDF.
- [x] I4: ruta, controlador, errores, OpenAPI binario y pruebas HTTP.
- [x] I5: R09-S03, extracción, regresión, trazabilidad y revisión previa al archivado.
- [ ] I5: checklist físico con la TP-POS58-USB; sin acceso real a la impresora en esta ejecución.
- [ ] Archivado: requiere autorización separada; 06 permanece abierto.

## Pruebas de aceptación previstas

- [x] PDF histórico idéntico en contenido tras cambiar catálogo y comercio (R09-S03, integración real).
- [x] Sin etiqueta fiscal, ARCA, campos técnicos ni nombre de vendedor.
- [x] 200 PDF para admin y seller propio; 400/401/403/404/500 según contrato; sin CSRF.
- [x] Venta cancelada con leyenda visible y valores originales.
- [x] Cero escrituras en `Sale`, `Product`, `StockMovement`, `Counter` e `IdempotencyRecord`.
- [x] Ancho 58 mm, altura dinámica, acentos/ñ, nombres largos, pie y tickets extensos sin recorte.
- [ ] Checklist físico real con Windows y Global TP-POS58-USB por USB; sin declarar compatibilidad antes de ejecutarlo.

## Evidencia de verificación

### Ronda de formalización documental (2026-11-22)

- Archivos documentales editados: `openspec/changes/07-tickets/proposal.md`, `design.md`, `tasks.md`, `specs/tickets-comercio/spec.md`, este archivo y el registro de decisiones.
- Comandos y resultados (2026-11-22):
  - `openspec validate 07-tickets --strict` → `Change '07-tickets' is valid`.
  - `openspec validate --specs` → `Totals: 3 passed, 0 failed (3 items)`.
  - `openspec instructions apply --change 07-tickets --json` → esquema `spec-driven`, `state: ready`, `7/32` tareas completadas al registrar; 25 pendientes.
  - `openspec list` → `07-tickets 7/32 tasks`; `06-ventas ✓ Complete`; `05-inventario 48/49`; `04-productos 127/140`; sin archivado.
  - `git diff --check` → sin errores de whitespace; solo advertencias `LF will be replaced by CRLF` en archivos preexistentes y en los cinco documentos de 07.
  - `git status --short` → 31 archivos rastreados modificados (incluye los cinco documentos nuevos de 07), 90 sin seguimiento; sin commits, add ni push.
- Pruebas ejecutadas: ninguna; no se implementó código, no se generó PDF, no se instalaron dependencias y no se imprimió.
- Desviaciones/ADR: ver nota nueva de decisiones de 07 en `reference/07-registro-de-decisiones.md`; ADR anteriores no modificados.
- Pendiente: implementación por incrementos I2–I5 y validación física con la impresora indicada.

### Incremento 2 — contenido comercial puro (2026-11-22)

- **Archivos nuevos:**
  - `src/utils/ticketContent.js`: `buildTicketContent(saleProjection, { lineChars })` y estructura `commerce` / `sale` / `items` / `totals` / `cancellation` / `sections` / `lines`.
  - `src/utils/ticketText.js`: utilidades puras `formatArsMoney`, `formatTicketPercentage`, `parseTicketDate`, `formatTicketDate`, `splitTicketTextIntoLines`, `validateTicketText`, `validateTicketMoneyCents` y constantes `TICKET_LEGEND`, `CANCELLED_LABEL`, `DEFAULT_TICKET_LINE_CHARS`.
  - `tests/unit/ticketContent.test.js` y `tests/unit/ticketText.test.js`: 28 pruebas unitarias de I2.
- **Archivos modificados:** este documento y `openspec/changes/07-tickets/tasks.md` (solo las 7 casillas de I2). No se tocó código de 04/05/06, modelos, servicios, OpenAPI, README ni `package.json`.
- **Diseño de la función:** pura; recibe la proyección pública de `GET /api/sales/:id`. Sin MongoDB, Mongoose, Express, PDF, filesystem, reloj actual ni mutación del argumento (verificado con proxy de solo lectura y `deepFreeze`). Errores de proyección inválida con sobre ADR-008 (`400 VALIDATION_ERROR` y `details` por campo).
- **Datos y reglas:** snapshot de comercio congelado; subtotal desde `items[].subtotalCents`; descuento fijo/porcentual y total desde valores persistidos; ARS con BigInt y separadores `es-AR` (`$ 9.999.999,99`), sin `Intl` en producción; fecha histórica presentada en hora de Argentina (corregido en I3); cancelada con «CANCELADA», motivo y fecha sin invertir importes; sin vendedor, auditoría, `_id`/`__v`, JWT, secretos ni datos fiscales/ARCA; nombres largos envueltos por puntos de código sin truncar y caracteres de control/reemplazo rechazados.
- **Comandos y resultados (2026-11-22):**
  - `node --test --test-concurrency=1 tests/unit/ticketText.test.js tests/unit/ticketContent.test.js` → `tests 28`, `pass 28`, `fail 0`, `skipped 0`, `duration_ms 119.3897`.
  - `npm test` (`node --test --test-concurrency=1`) → `tests 531`, `pass 528`, `fail 0`, `skipped 3`, `duration_ms 259964.4933`; sin `RangeError: Array buffer allocation failed` ni otros errores de recursos.
  - Regresión previa 503/500/0/3 → 531/528/0/3: +28 pruebas nuevas, todas aprobadas.
  - `openspec validate 07-tickets --strict` → `Change '07-tickets' is valid`.
  - `openspec validate --specs` → `Totals: 3 passed, 0 failed (3 items)`.
  - `openspec instructions apply --change 07-tickets --json` → `schemaName: spec-driven`, `state: ready`, `progress: 32 total / 14 complete / 18 remaining`.
  - `openspec list` → `07-tickets 14/32 tasks`; `06-ventas ✓ Complete`; `05-inventario 48/49`; `04-productos 127/140`; sin archivado.
  - `git diff --check` → sin errores de whitespace; solo advertencias `LF will be replaced by CRLF` en archivos preexistentes.
  - `git status --short` → 31 archivos rastreados modificados y 94 sin seguimiento (alta neta de 4 archivos de I2); sin commits, add ni push.
- **Riesgos resueltos en I3:** la envolvente lógica fue sustituida por medición tipográfica real; la fecha pasó de UTC a hora de Argentina; las invariantes monetarias se validan antes del render. R09-S03 sigue sin verificar y no se declara aprobada.
- **Compatibilidad con la impresora (ronda I2):** **no probada físicamente**; en esa ronda no se generó PDF, no se accedió a USB ni se ejecutó impresión alguna.

### Correcciones de I2 e incremento 3 — maquetación y render PDF (2026-11-23)

- **Correcciones de I2:**
  - `src/utils/ticketText.js`: `TICKET_TIME_ZONE = 'America/Argentina/Buenos_Aires'` y `formatTicketDate` con `Intl.DateTimeFormat('es-AR', { hourCycle: 'h23' })`, sin sufijo UTC. Instante persistido intacto.
  - `src/utils/ticketIntegrity.js` (nuevo): `TicketDataIntegrityError` (`500`, `TICKET_DATA_INTEGRITY_ERROR`) y `checkTicketMoneyIntegrity` con los invariantes de 06. No recalcula importes.
  - `src/utils/ticketContent.js`: separa errores `400` de forma de errores `500` de integridad; expone `timeZone`, `dateTimeText` y `atText`; corregidos los fixtures `2 × 1000 → 2000` y `12,5% de 2500 → 313`.
  - Pruebas nuevas: UTC→AR, cruce de día, independencia de `TZ` (procesos hijo), casos positivos/negativos de integridad y distinción 400/500.
- **Archivos nuevos de I3:** `src/utils/ticketGeometry.js`, `src/utils/ticketLayout.js`, `src/utils/ticketPdf.js`, `tests/helpers/ticketFixture.js`, `tests/helpers/ticketPdfText.js`, `tests/unit/ticketGeometry.test.js`, `tests/unit/ticketLayout.test.js`, `tests/unit/ticketPdf.test.js`.
- **Archivos modificados de I3:** `package.json` y `package-lock.json` (solo `pdf-lib@^1.17.1`), `openspec/changes/07-tickets/tasks.md` (solo las 6 casillas de I3), `design.md`, `modules/07-tickets.md` y `reference/07-registro-de-decisiones.md` (nota nueva D23–D27). No se tocó `Sale.model.js`, `BusinessSettings`, 06, `InventoryService` ni `withTransaction`.
- **Arquitectura:** `createTicketGeometry` valida `anchoUtil <= 58 mm`; `buildTicketLayout` mide con `StandardFontEmbedder` (Helvetica/Helvetica-Bold), envuelve por palabras y grafemas sin pérdida, alinea importes a la derecha, calcula altura real y pagina con continuación y pie final; `renderPdf` devuelve `Uint8Array` en memoria, monocromo, con metadata estable y sin fechas volátiles.
- **Comandos y resultados (2026-11-23):**
  - `npm install pdf-lib@1.17.1 --save --no-audit --no-fund` → `added 5 packages in 4s`; versión `1.17.1`, sin módulos nativos.
  - `node --test --test-concurrency=1 tests/unit/ticketText.test.js tests/unit/ticketContent.test.js` → `tests 33`, `pass 33`, `fail 0`, `skipped 0`, `duration_ms 287.3824`.
  - `node --test --test-concurrency=1 tests/unit/ticketGeometry.test.js tests/unit/ticketLayout.test.js tests/unit/ticketPdf.test.js` → `tests 31`, `pass 31`, `fail 0`, `skipped 0`, `duration_ms 569.651`.
  - Pruebas focalizadas conjuntas → `tests 64`, `pass 64`, `fail 0`, `skipped 0`, `duration_ms 825.6207`.
  - `npm test` (`--test-concurrency=1`, ejecución final sobre el árbol definitivo) → `tests 567`, `pass 564`, `fail 0`, `skipped 3`, `duration_ms 258976.9276`, código de salida `0`. Regresión anterior 531/528/0/3 → +36 pruebas, todas aprobadas. No se instrumentó memoria pico; no hubo OOM ni `RangeError: Array buffer allocation failed`.
  - `openspec validate 07-tickets --strict` → `Change '07-tickets' is valid`.
  - `openspec validate --specs` → `Totals: 3 passed, 0 failed (3 items)`.
  - `openspec instructions apply --change 07-tickets --json` → `state: ready`, `progress 32 total / 25 complete / 7 remaining`.
  - `openspec list` → `07-tickets 25/32 tasks`; `06-ventas ✓ Complete`; sin archivado.
  - `git diff --check` → sin errores de whitespace; solo advertencias `LF will be replaced by CRLF` en archivos preexistentes.
  - `git status --short` → 32 archivos rastreados modificados y 103 sin seguimiento (alta neta: `package-lock.json` y 9 archivos nuevos); sin commits, add, push ni descartes.
- **Riesgos pendientes:** ancho imprimible real, márgenes y fuente de la TP-POS58-USB sin validar físicamente; comportamiento del controlador Windows ante páginas altas y corte desconocido; R09-S03 sigue sin verificar. No se declara compatibilidad física.

## Evidencia I4 (2026-11-22)

- **Archivos:** `src/controllers/ticket.controller.js`, `src/routes/sale.routes.js`, `src/app.js`, `src/utils/ticketLayout.js`, `src/docs/openapi.js`, `tests/unit/{ticketLayout,ticketController,ticketRoutes,openapiContracts}.test.js` y `tests/integration/ticketRoutes.test.js`.
- **Frontera HTTP:** ruta `GET /api/sales/:id/ticket` antes de `/:id`, con autenticación JWT y roles `admin`/`seller`, sin CSRF; el controlador valida `saleId`, delega una sola lectura a `saleCancellationService.getById` y fija `Content-Type: application/pdf`, `Content-Disposition: inline` y filename seguro (`ticket.pdf` si `saleNumber` contiene caracteres fuera de `[A-Za-z0-9._-]`).
- **Errores:** 400 para id inválido; 401/403/404 del servicio de 06 se propagan intactos; cualquier fallo posterior a la lectura —proyección inválida, integridad monetaria, glifos, layout o render— se convierte en 500 `INTERNAL_ERROR` genérico, con `details: []` y log acotado. No se envían cabeceras ni bytes parciales cuando falla la generación.
- **Paginación:** corrección focalizada en `src/utils/ticketLayout.js`: pie y continuación se reservan solo en las páginas donde se emiten. Con 20 renglones y pie extenso, 60 mm pasó de 6 a 4 páginas y 40 mm de 17 a 6; se conserva ancho de 58 mm, tipografía, altura de seguridad, continuación desde la segunda página, pie solo en la última y ningún renglón perdido.
- **OpenAPI:** `GET /api/sales/{id}/ticket` documenta cookie JWT, operación GET sin CSRF, parámetro `id`, `200 application/pdf` con `type: string, format: binary`, cabecera `Content-Disposition`, historial confirmado/cancelado y errores 400/401/403/404/429/500; sin `422`. Se conservan 29 operaciones previas (30 en total) y todos los `$ref` resueltos.
- **Comandos y resultados:**
  - `node --test --test-concurrency=1 tests/unit/ticketLayout.test.js tests/unit/ticketController.test.js tests/unit/ticketRoutes.test.js tests/unit/openapiContracts.test.js tests/integration/ticketRoutes.test.js` → `tests 56`, `pass 56`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`.
  - `npm test` → `tests 605`, `pass 602`, `fail 0`, `cancelled 0`, `skipped 3`, `todo 0`; 38 pruebas más que la línea base 567/564/0/3 anterior a I4; sin OOM ni `RangeError`.
  - `openspec validate 07-tickets --strict` → `Change '07-tickets' is valid`.
  - `openspec validate --specs` → `Totals: 3 passed, 0 failed (3 items)`.
  - `openspec instructions apply --change 07-tickets --json` → `state: ready`, `progress 32 total / 25 complete / 7 remaining`; las 7 pendientes son I5 (R09-S03, extracción de texto, regresión/Atlas, ficha, checklist físico y revisión previa al archivado).
  - `openspec list` → `07-tickets 25/32 tasks`; `06-ventas ✓ Complete`; sin archivado.
  - `git diff --check` → sin errores de whitespace; solo advertencias `LF will be replaced by CRLF` en archivos preexistentes.
  - `git status --short` → 32 archivos rastreados modificados y 107 sin seguimiento (alta neta de I4: controlador y tres suites nuevas); sin commits, `git add`, push ni descartes.
- **Limitaciones reales:** no se realizó impresión física ni se verificó ancho útil, márgenes, fuente o corte del controlador Windows en la Global TP-POS58-USB; R09-S03 continúa sin verificar y no se declara compatibilidad física. La verificación HTTP usa MongoDB aislado (`minimarket_test_07_tickets`) y dobles unitarios; no sustituye una prueba de hardware.

## Evidencia I5 — integración, historicidad y cierre técnico local (2026-11-23)

- **Archivo nuevo:** `tests/integration/ticketHistory.test.js` (2 pruebas de integración real sobre `minimarket_test_07_tickets_history`).
- **Archivos modificados en I5:** `openspec/changes/07-tickets/tasks.md`, `openspec/changes/07-tickets/design.md`, este documento y `README.md`. No se modificaron servicios, modelos, rutas ni utilidades de producción de 07; el generador quedó intacto porque no apareció un defecto reproducible. No se tocó 04, 05, 06, `Sale.model.js`, `BusinessSettings`, `InventoryService`, `withTransaction`, los cuatro endpoints manuales de inventario, `.env.example` ni `package.json`.
- **R09-S03 ejecutado de verdad:** se crearon categoría/proveedor de prueba, dos productos por `POST /api/products` y la configuración por `PATCH /api/business-settings`; se hizo `POST /api/sales/preview` y `POST /api/sales` con `Idempotency-Key`; se guardaron el `Sale` devuelto y su `businessSnapshot`; después se cambiaron nombre, barcode y precio de un producto con `PATCH /api/products/:id` y la configuración con `PATCH /api/business-settings`. El `GET /api/sales/:id/ticket` devolvió el PDF histórico.
- **Evidencia de snapshots:** la prueba comprueba que cada `Sale.items[]` conserva exactamente `name`, `barcode`, `unitPriceCents` y `subtotalCents` del producto original, y que `businessSnapshot` conserva nombre, dirección, teléfono y pie originales. El texto extraído del PDF contiene esos valores y no contiene el nombre, barcode ni precio nuevos, ni la dirección, teléfono, nombre o pie vigentes.
- **Extracción sin dependencias nuevas:** se reutiliza `tests/helpers/ticketPdfText.js`: `PDFDocument.load(bytes, { updateMetadata: false })`, `page.node.Contents()`, `decodePDFRawStream`, tokens `Tj` hexadecimales decodificados con `TextDecoder('windows-1252')`. No se instalaron paquetes. La comparación se hace contra el PDF devuelto por HTTP, no contra la estructura previa a `renderPdf`.
- **Contenido comprobado en el PDF generado:** nombre/dirección/teléfono/pie históricos, número de venta, `DD/MM/AAAA HH:mm:ss` en `America/Argentina/Buenos_Aires`, nombres originales con acentos y `ñ`, cantidades, precios unitarios, subtotales por renglón, subtotal de venta, descuento porcentual y su importe, total, medio de pago, «Comprobante no fiscal» y, en la segunda prueba, `CANCELADA` con motivo y fecha de `Sale.cancellation`.
- **Cancelación real:** la segunda prueba cancela la venta por `PATCH /api/sales/:id/cancel`, verifica motivo/fecha históricos en el PDF, conserva importes originales sin signos invertidos y comprueba que no aparecen `userId`, `deltas`, `requestId`, `confirmation` ni `previewFingerprint`.
- **Cero escrituras:** antes y después de dos peticiones de ticket por prueba se compararon documentos completos de `Sale`, `Product`, `StockMovement`, `Counter`, `IdempotencyRecord` y `BusinessSettings`; además se instrumentaron `create`, `insertMany`, `updateOne`, `updateMany`, `findOneAndUpdate`, `findByIdAndUpdate`, `findOneAndReplace`, `replaceOne`, `findOneAndDelete`, `deleteOne`, `deleteMany` y `bulkWrite`. Estado idéntico y cero llamadas de escritura, tanto para la venta confirmada como para la cancelada.
- **Seguridad y contrato:** la suite I4 (22 pruebas) volvió a verificar admin, seller propio/ajeno, cookie ausente/revocada, id inválido, venta inexistente, cancelada, filename seguro, `Content-Type`, errores ADR-008 sin `422`, una sola lectura de `Sale`, ninguna lectura de `Product`/`BusinessSettings`/`User` durante el ticket y el sobre `500` ante datos inconsistentes o fallo de render.
- **Compatibilidad con 06:** sin cambios en preview, confirmación, cancelación, `GET /api/sales/:id`, `Sale.model.js`, snapshots, `BusinessSettings`, `InventoryService`, `withTransaction`, endpoints de productos ni los cuatro endpoints manuales de inventario. La ruta de ticket sigue siendo estrictamente de solo lectura.
- **OpenAPI y persistencia:** se conservan 30 operaciones, `200 application/pdf` con `type: string, format: binary`, `Content-Disposition`, errores `400/401/403/404/429/500`, sin `422`, sin campos técnicos y con todos los `$ref` resueltos. No se persiste el PDF en MongoDB, disco ni caché.
- **Comandos y resultados (2026-11-23):**
  - `node --test --test-concurrency=1 tests/integration/ticketHistory.test.js` → `tests 2`, `pass 2`, `fail 0`, `skipped 0`, `duration_ms 11780.3196`.
  - `node --test --test-concurrency=1 tests/unit/ticketText.test.js tests/unit/ticketContent.test.js tests/unit/ticketGeometry.test.js tests/unit/ticketLayout.test.js tests/unit/ticketPdf.test.js tests/unit/ticketController.test.js tests/unit/ticketRoutes.test.js tests/unit/openapiContracts.test.js tests/integration/ticketRoutes.test.js tests/integration/ticketHistory.test.js` → `tests 114`, `pass 114`, `fail 0`, `skipped 0`, `duration_ms 45822.2519`.
  - `npm test` (`node --test --test-concurrency=1`) → `tests 607`, `pass 604`, `fail 0`, `cancelled 0`, `skipped 3`, `todo 0`, `suites 19`, `duration_ms 308074.4234`. Las 3 omitidas son las carreras opt-in existentes de 04/05/06; no existe suite Atlas opt-in de 07. Sin OOM ni `RangeError: Array buffer allocation failed`.
  - Regresión anterior 605/602/0/3 → 607/604/0/3: +2 pruebas, todas aprobadas.
- **Desviaciones:** la tarea I5.2 se marca en 07 porque la verificación real pasó, pero 06 no se edita: su matriz conserva R09-S03 como `P` hasta autorización separada. La recomendación concreta es cambiar esa casilla a `V` y registrar este comando/resultado. La tarea I5.6 (checklist físico) permanece pendiente.
- **Estado de dependencias:** `04-productos` y `05-inventario` siguen abiertos; `06-ventas` conserva su cierre técnico local 60/60 sin archivado. Ninguno fue modificado en I5.
- **Validación OpenSpec y Git tras la edición:** `openspec validate 07-tickets --strict` → `Change '07-tickets' is valid`; `openspec validate --specs` → 3/3; `openspec instructions apply --change 07-tickets --json` → 32 totales, 31 completas, 1 restante (checklist físico); `openspec list` → `07-tickets 31/32`, `06-ventas ✓ Complete`, sin archivado; `git diff --check` → sin errores de whitespace, solo advertencias LF→CRLF; `git status --short` → 32 archivos rastreados modificados y 108 sin seguimiento, conservando todo el trabajo previo; `git diff --stat` → 32 archivos rastreados, `7084 insertions(+), 451 deletions(-)` acumulados. No se ejecutaron `git add`, commit, push, stash, reset, clean ni restore.

### Matriz de trazabilidad R15–R20 (33 escenarios)

Clasificación: **Automático** = verificado por pruebas ejecutadas; **Parcial** = revisión documental sin hardware; **Diferido por hardware** = requiere la impresora real.

| Escenario | Estado | Evidencia |
|---|---|---|
| R15-S01 | Automático | Unitarias de contenido + `ticketHistory.test.js` I5.01 |
| R15-S02 | Automático | I4.12 + R09-S03 con configuración cambiada |
| R15-S03 | Automático | Unitarias de fecha/número + I5.01 |
| R15-S04 | Automático | Unitarias + I4.21 (sin lectura de `User`) |
| R15-S05 | Automático | I4.19/I4.20/I4.21 + cero escrituras de I5 |
| R16-S01 | Automático | I4.01 |
| R16-S02 | Automático | I4.02 |
| R16-S03 | Automático | I4.03 |
| R16-S04 | Automático | I4.04 e I4.05 |
| R16-S05 | Automático | I4.07 |
| R16-S06 | Automático | I4.06 |
| R16-S07 | Automático | I4.10 e I4.11 |
| R16-S08 | Automático | I4.22 y pruebas unitarias del controlador |
| R17-S01 | Automático | Unitarias de geometría y PDF |
| R17-S02 | Automático | Unitarias de altura dinámica |
| R17-S03 | Automático | Unitarias de márgenes/ancho útil; ancho efectivo físico pendiente |
| R17-S04 | Automático | Unitarias de alineación y margen |
| R17-S05 | Automático | Unitarias de envolvente por palabra/grafema |
| R17-S06 | Automático | Unitarias de acentos, `ñ`, símbolos y pie |
| R17-S07 | Automático | Unitarias de paginación y corrección de capacidad |
| R18-S01 | Automático | Unitarias + I4.08 + I5.02 |
| R18-S02 | Automático | Unitarias + I5.02 con cancelación real |
| R18-S03 | Automático | I5.02: ticket cancelado sin escrituras |
| R19-S01 | Automático | Pruebas OpenAPI; 30 operaciones, sin `422` |
| R19-S02 | Automático | I4.10 + extracción del PDF en I5 |
| R19-S03 | Automático | I4.19 + I5.01/I5.02 |
| R19-S04 | Automático | I5.01: R09-S03 completo |
| R19-S05 | Automático | Focalizadas 114/114 + regresión 607/604/0/3 |
| R20-S01 | Parcial | Documentación revisada; hardware no probado |
| R20-S02 | Automático | Generación sin USB, drivers ni impresora en todas las suites |
| R20-S03 | Diferido por hardware | Checklist Windows/USB no ejecutado |
| R20-S04 | Diferido por hardware | Checklist Windows/USB no ejecutado |
| R20-S05 | Parcial | Documentación no declara compatibilidad; requiere revisión manual continua |

Resumen: **29 automáticos, 0 físicos, 2 parciales, 0 pendientes genéricos y 2 diferidos por hardware**. Los escenarios R20-S03/S04 no se convierten en verificados por pasar el PDF.

### Checklist físico pendiente — Global TP-POS58-USB (Windows)

No ejecutado: esta sesión no tuvo acceso a la impresora ni al cliente Windows. No se instalaron drivers, no se accedió a USB y no se enviaron comandos ESC/POS. Procedimiento para la prueba futura; todas las casillas quedan sin marcar:

- [ ] 1. Conexión USB correcta y dispositivo visible en Windows.
- [ ] 2. Controlador instalado e impresora reconocida por el sistema.
- [ ] 3. Papel térmico de 58 mm colocado y configurado.
- [ ] 4. Tamaño de papel del controlador compatible con el PDF de 58 mm.
- [ ] 5. Impresión a tamaño real, sin ajuste automático de escala.
- [ ] 6. Ancho imprimible efectivo medido en papel.
- [ ] 7. Márgenes izquierdo y derecho reales verificados.
- [ ] 8. Legibilidad de la tipografía de 7 pt.
- [ ] 9. Acentos, `ñ`, `$`, `¿` y `¡` legibles.
- [ ] 10. Nombre de producto largo completo.
- [ ] 11. Importe total alineado y completo.
- [ ] 12. Ticket de un producto.
- [ ] 13. Ticket de varios productos.
- [ ] 14. Ticket cancelado con `CANCELADA`.
- [ ] 15. Ticket largo o multipágina.
- [ ] 16. Espaciado final y separación del papel.
- [ ] 17. Cortes o avance únicamente si el hardware real los soporta.

Flujo previsto: backend Express → `GET /api/sales/:id/ticket` → cliente Windows → visor/diálogo de impresión → controlador → USB → impresora. Sin impresión directa, silenciosa, ESC/POS, Bluetooth ni cajón de dinero.

### Limitaciones tipográficas y de hardware

- Helvetica/WinAnsi cubre acentos, `ñ`, `$`, `¡`, `¿`, `€` y `—`; un glifo no cubierto se rechaza con `500 INTERNAL_ERROR` antes de enviar bytes, sin sustitución invisible.
- Los valores `3 mm` de margen, `52 mm` útiles, `7/9 pt`, `6.5 pt` de pie y `200 mm` de altura máxima son provisionales y configurables; no se afirma que sean los reales de la TP-POS58-USB.
- No se verificó escalado del controlador Windows, ancho imprimible efectivo, corte, avance ni legibilidad física; por eso no se declara compatibilidad con la impresora.
