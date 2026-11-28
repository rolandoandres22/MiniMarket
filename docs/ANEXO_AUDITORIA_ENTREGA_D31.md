# Anexo de auditoría de Entrega — D31 (2026-11-27)

**Alcance autorizado:** remediación mínima de H1 (`TRUST_PROXY`) y H2 (seguridad OpenAPI), con auditoría exclusivamente documental de H3 (`GET /api/sales`) y H4 (visibilidad de ventas del seller). No se implementó `GET /api/sales`, no se ampliaron permisos, no se modificaron contratos normativos ni ADR, no se archivó ningún change y no se ejecutó la regresión general.

## 1. Estado inicial y hallazgos confirmados

| Elemento | Valor observado |
|---|---|
| Rama / HEAD | `main` / `245bc7329bbd69e64ae64eb7e146f61df43e751d` |
| `git status --porcelain=v1` | 216 entradas: 27 M, 20 D, 169 `??`, 0 staging |
| `openspec list` | `10-entrega 1/15`; `07-tickets 31/32` |
| Changes archivados / specs base | 8 / 8 |
| Diferencias desde D30 | `README.md`, `GUIA_WINDOWS.md`, `modules/10-entrega.md`, `openspec/changes/10-entrega/tasks.md`; todas autorizadas en D30 |

Hallazgos confirmados:

- **H1:** `src/config/env.js` convertía `TRUST_PROXY` en booleano y `src/app.js` entregaba ese valor a `app.set('trust proxy', ...)`. Con `true`, Express aceptaba `X-Forwarded-For` del cliente; la prueba D30 mostró 200/200 con XFF distintos y 200/429 con XFF repetido (`rateLimitMax=1`). No se confirmó HTTP 500: `express-rate-limit` emitió `ERR_ERL_PERMISSIVE_TRUST_PROXY`.
- **H2:** `src/docs/openapi.js:29` definía `sessionAndCsrfSecurity = [{sessionCookie: []}, {csrfToken: []}]`, es decir OR. El runtime exige cookie **y** CSRF en mutaciones protegidas.
- **H3:** `reference/03-contratos-api.md:29` exige `POST/GET /api/sales`; `openspec/specs/ventas-cancelaciones/spec.md:274` exige documentarlo; el router real no lo monta.
- **H4:** `reference/01-requisitos.md:15` dice que el vendedor consulta todas las ventas; D9/D16 y el código restringen a ventas propias para cancelación, detalle y ticket.

## 2. Respaldo externo D31

- Ruta: `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D30-PRE-D31-BACKUP-20261127`.
- Creado después de D30 y antes de cualquier edición.
- Incluye archivos rastreados presentes y sin seguimiento elegibles: `src/`, `tests/`, OpenSpec, documentación, configuración y `.env.example`. Excluye `.git`, `node_modules`, `coverage`, `dist`, logs, temporales y `.env` real. No se excluyó código por palabras como `password`, `token`, `auth`, `session` o `secret`.
- 335 archivos; `MANIFEST.sha256` SHA-256: `1ea7ce7ba4d7d78f3e264348a2dda28e3b622a717ced6b211c1765c8ddc636e5`.
- Verificación hash por hash: 335 revisados, 0 ausentes, 0 diferencias, 0 extraños, 0 `.env` real.
- Respaldos previos preservados: 47 directorios de respaldo tras la creación (46 antes).

## 3. H1 — causa raíz y corrección exacta

### 3.1 Causa raíz

`parseBoolean(rawEnv.TRUST_PROXY, false, ...)` aceptaba `'true'` y devolvía `true`. `createApp` hacía `app.set('trust proxy', true)`. En Express, esa configuración significa confiar en cualquier encabezado `X-Forwarded-For`, también cuando la solicitud llega directamente del cliente. `req.ip` pasa a ser elegido por el atacante y tanto el limitador global (`src/app.js:105-122`) como el de login (`src/middlewares/loginLimiter.js:7-25`) cuentan por una identidad falsa.

### 3.2 Política implementada

`TRUST_PROXY` ya no es booleano:

- `false` o vacío: no confiar en proxies; valor por defecto.
- Lista separada por comas de IP o CIDR IPv4/IPv6 válidos: confiar solo en esos pares. Se valida cada dirección con `node:net.isIP`, se exige prefijo `1..32` para IPv4 o `1..128` para IPv6, se rechazan entradas vacías y se deduplican.
- Se rechazan `true`, los saltos numéricos (`1`, `2`, …), los rangos con nombre (`loopback`, `uniquelocal`), los prefijos `0` o fuera de rango y cualquier valor no textual.

`createApp` aplica una segunda barrera: `resolveTrustedProxies` acepta solo `false` o una lista no vacía de cadenas y lanza `TypeError` ante `true`, números u otros valores. Por tanto, `app.set('trust proxy', true)` es imposible tanto por configuración como por inyección directa en la fábrica.

### 3.3 Topología y riesgos restantes

- D31 no dispone de una topología de producción verificada; por eso **no admite saltos numéricos**. Un número fijo de saltos solo sería seguro si la topología completa y todas las rutas de acceso al backend estuvieran controladas.
- La lista CIDR debe contener únicamente el par del proxy inverso real. Ejemplo local: `TRUST_PROXY=127.0.0.1/32`.
- Aun con CIDR, si un cliente puede llegar al backend directamente desde una IP incluida en la lista, puede falsificar `X-Forwarded-For`. La documentación advierte que el backend debe ser inalcanzable por esa ruta directa.
- No se desactivaron las validaciones de `express-rate-limit`. Con `trust proxy=false` y XFF presente, la librería emite `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` en stderr; es una advertencia de configuración, no un 500. No se silenció.

## 4. H1 — resultados HTTP y de rate limiting

| Escenario | Antes (D30, `trustProxy=true`, máx. 1) | Después (D31) |
|---|---|---|
| XFF distintos | 200 / 200 → contadores separados | `trustProxy=false`: 200 / 200 / 429 → misma identidad de socket |
| XFF repetido | 200 / 429 | `trustProxy=false`: 429 al tercer intento desde el mismo socket |
| Proxy confiable simulado | No probado de forma controlada | `['127.0.0.1/32']`: XFF A → 200, A → 429, XFF B → 200 |
| Login limiter | Misma evasión potencial | Sin proxy: 401 / 401 / 429; con CIDR: 401 / 429 / 401 |

Las pruebas no usaron credenciales reales, MongoDB ni servicios externos. El limitador de login se probó en una app Express mínima con middleware real `createLoginLimiter`, sin base de datos.

## 5. H2 — causa raíz, diff y pruebas

### 5.1 Causa raíz

En OpenAPI, cada objeto dentro de `security` es una alternativa (OR); dentro de un mismo objeto, todas las claves son simultáneas (AND). La definición original era:

```js
const sessionAndCsrfSecurity = [{ sessionCookie: [] }, { csrfToken: [] }];
```

Eso documentaba «cookie **o** token». El runtime exige «cookie **y** token» en las mutaciones protegidas.

### 5.2 Diff aplicado

```js
const sessionSecurity = [{ sessionCookie: [] }];
// Un único objeto de requisitos expresa AND en OpenAPI: cookie y CSRF son
// simultáneamente obligatorios en las mutaciones protegidas.
const sessionAndCsrfSecurity = [{ sessionCookie: [], csrfToken: [] }];
```

La constante se usa en 20 operaciones; otras 8 ya tenían la forma AND literal. Total: **28 mutaciones protegidas** con `{sessionCookie: [], csrfToken: []}`. GET, `/api/health` y `POST /api/auth/login` siguen sin CSRF.

### 5.3 Pruebas añadidas

`tests/unit/openapiContracts.test.js` incorpora D31-01…D31-05:

1. Esquemas `sessionCookie` y `csrfToken` válidos y completos.
2. AND exacto en las 28 mutaciones protegidas; ninguna seguridad dividida en opciones OR.
3. Ausencia de CSRF en todos los GET, en login y en health.
4. Conservación de 52 operaciones, 40 paths y resolución de todos los `$ref`; `/api/docs` y `/api/docs.json` siguen fuera del documento.
5. Coherencia de pares GET/mutación, ausencia de cuerpo en ticket GET y conservación del cuerpo obligatorio de confirmación.

No se modificaron cuerpos, respuestas, ejemplos, `operationId`, `tags`, esquemas comerciales ni `$ref`. No se agregaron paths de documentación: decisión de alcance pendiente de **T2**.

## 6. H3 — diagnóstico contractual de `GET /api/sales`

### 6.1 Textos literales y ubicaciones

- `reference/03-contratos-api.md:29`: `| POST/GET | \`/api/sales\` | autenticado | confirma idempotente / lista |`.
- `openspec/specs/ventas-cancelaciones/spec.md:274`: el escenario R14-S04 exige que el contrato documente `POST/GET /api/sales`.
- `openspec/changes/archive/2026-11-26-06-ventas/design.md:43`: «`GET /api/sales` reutiliza el envelope `{ items, page, limit, total, totalPages }` de ADR-028 con `page=1`, `limit<=100`, orden `createdAt DESC, _id DESC`, sin escribir.»
- `openspec/changes/archive/2026-11-26-06-ventas/tasks.md:82`: I6.1 marca como documentado `POST/GET /api/sales`.
- `src/routes/sale.routes.js:14-18`: solo `POST /preview`, `POST /`, `GET /:id/ticket`, `GET /:id` y `PATCH /:id/cancel`.
- `src/docs/openapi.js`: `/api/sales` solo contiene `post`.
- `tests/integration/businessSettingsRoutes.test.js:236-240` y `tests/integration/salePreviewRoutes.test.js:421-430`: afirman `404` para `GET /api/sales` como alcance de I3/I4.

### 6.2 Determinación

El requisito **no fue sustituido por ninguna decisión o ADR aprobada**. D9 y D16 tratan cancelación y ticket; no eliminan el listado. Las pruebas que esperan `404` registran una decisión de alcance incremental («I3/I4 no montan listado»), no una modificación del contrato normativo. No existe endpoint equivalente: `GET /api/reports/sales` es un reporte agregado de admin, no un listado de ventas con envelope paginado, y `GET /api/sales/:id` es detalle de una venta.

Contrato esperado según fuentes: operación autenticada `GET /api/sales`; envelope `{items, page, limit, total, totalPages}`; `page=1`, `limit<=100`; orden `createdAt DESC, _id DESC`; sin escrituras; proyección pública de `Sale` sin campos técnicos. El design no especifica filtros adicionales ni define explícitamente el rol sobre el conjunto completo, lo que conecta con H4. En D31 **no se implementa ni se modifica el contrato**.

## 7. H4 — diagnóstico de visibilidad del seller

### 7.1 Textos en conflicto

- `reference/01-requisitos.md:15`: «Vendedor puede consultar todas las ventas, pero no reportes.»
- `reference/01-requisitos.md:23`: «Cancelar venta propia: Sí; Cancelar venta de otro empleado: No.»
- `reference/07-registro-de-decisiones.md:141` (D9): «admin sobre cualquier venta y seller solo sobre las propias» para cancelación.
- `reference/07-registro-de-decisiones.md:184` (D16): `GET /api/sales/:id/ticket` con «admin sobre cualquier venta, seller solo sobre las propias».
- `openspec/changes/07-tickets/design.md:18`: reutiliza `GET /api/sales/:id` con «admin cualquier venta / seller solo propias».
- `openspec/specs/ventas-cancelaciones/spec.md:217-223` (R12): «seller solo cancela ventas propias, admin cancela cualquiera».
- `openspec/specs/reportes/spec.md:92-95`: vendedor recibe 403 en los tres reportes.
- `src/services/saleCancellationService.js:64-79`: `assertPermission` aplica la restricción de propiedad a detalle, ticket y cancelación.

### 7.2 Criterio efectivo y contradicción

El criterio **efectivamente implementado y respaldado por decisiones posteriores** es el de menor privilegio: seller ve y cancela solo sus ventas en detalle, ticket y cancelación. La contradicción permanece para la consulta general: la frase de `01-requisitos.md:15` no fue modificada por D9/D16, que se refieren a operaciones específicas, ni por un ADR que declare la precedencia de esas decisiones sobre el requisito original. Según `AGENTS.md`, en conflicto se prioriza `reference/01` y `reference/04` antes que decisiones posteriores, pero esa prioridad no puede aplicarse unilateralmente sin registro formal en `reference/07`; D31 no lo hace.

### 7.3 Alternativas (sin elegir)

1. **Cumplir `01-requisitos.md:15` literalmente:** implementar `GET /api/sales` para admin y seller sobre todas las ventas. Consecuencia: el vendedor vería datos de ventas de otros vendedores; requiere aceptar el cambio de privacidad, actualizar spec/contrato/ADR y pruebas.
2. **Conservar menor privilegio:** mantener seller solo sobre las propias y Formalizar una decisión/ADR que declare `01-requisitos.md:15` limitada a una futura consulta filtrada o supersedida por D9/D16. Consecuencia: el texto original quedaría modificado por decisión aprobada, no por interpretación unilateral.
3. **Separar alcances:** `GET /api/sales` solo admin y formalizar una operación filtrada para las ventas propias del seller. Consecuencia: añade una ruta/permiso no autorizado hoy y exige contrato, spec y pruebas nuevas.

D31 no amplió acceso ni seleccionó una interpretación.

## 8. Archivos, evidencia y marcado

### 8.1 Archivos modificados

`src/config/env.js`, `src/app.js`, `src/docs/openapi.js`, `tests/unit/env.test.js`, `tests/unit/openapiContracts.test.js`, `tests/integration/trustProxySecurity.test.js` (nuevo), `.env.example`, `README.md`, `GUIA_WINDOWS.md`, `modules/10-entrega.md`, `openspec/changes/10-entrega/tasks.md` y este anexo (nuevo).

### 8.2 Comandos y resultados

| Comando | Resultado |
|---|---|
| `node --test --test-concurrency=1 tests/unit/env.test.js tests/unit/openapiContracts.test.js tests/integration/trustProxySecurity.test.js` | 70 pruebas, 70 pasadas, 0 fallidas, `EXIT 0` |
| `openspec validate 10-entrega --strict` | válido, `EXIT 0` |
| `openspec validate 07-tickets --strict` | válido, `EXIT 0` |
| `openspec validate --specs` | 8/8, `EXIT 0` |
| `openspec validate --archived` | 8/8, `EXIT 0` |
| `openspec instructions apply --change 10-entrega --json` | `EXIT 0` |
| `openspec list` | `10-entrega 3/15`; `07-tickets 31/32`, `EXIT 0` |
| `openspec list --specs` | 8 specs listadas, `EXIT 0` |
| `openspec doctor --json` | `EXIT 0`, `status: []` |
| `git diff --check` | `EXIT 0`; solo advertencias heredadas LF→CRLF |
| `git status --porcelain=v1` | 220 entradas: 30 M, 20 D, 170 `??`, 0 staging |
| `git diff --stat` | 50 archivos, 7088 inserciones, 1181 borrados; `EXIT 0` |

### 8.3 Comparación SHA-256 contra el respaldo D31

Cambiaron exactamente 10 archivos presentes en el manifiesto: `.env.example`, `GUIA_WINDOWS.md`, `modules/10-entrega.md`, `openspec/changes/10-entrega/tasks.md`, `README.md`, `src/app.js`, `src/config/env.js`, `src/docs/openapi.js`, `tests/unit/env.test.js`, `tests/unit/openapiContracts.test.js`. Archivos nuevos: `tests/integration/trustProxySecurity.test.js` y `docs/ANEXO_AUDITORIA_ENTREGA_D31.md`. El resto de producción, otras pruebas, 8 specs base, 8 changes archivados, Tickets, `package.json`, lockfiles y dependencias quedaron idénticos al respaldo. No se expusieron secretos y no hubo Git de escritura ni staging.

### 8.4 Decisiones de marcado

| Tarea | Decisión | Motivo |
|---|---|---|
| T5 Revisar seguridad | **Marcada** | H1 remediado y verificado con pruebas focales; sin cambios en autenticación, permisos, sesiones ni CSRF. H3/H4 son discrepancias funcionales asignadas a T1/T9, no defectos de seguridad abiertos en lo implementado. |
| T11 Swagger/README/.env | **Marcada** | AND corregido y verificado; README y plantilla coherentes con la nueva política; `/api/docs` y `/api/docs.json` quedan explícitamente pendientes de T2. |
| T1 y T9 | **Sin marcar** | H3 y H4 permanecen sin resolución autorizada. |
| T3 | Ya marcada en D30 | Sin cambios que la invaliden. |

**Resultado real: 3/15.** No se marcaron T2, T4, T6, T7, T8, T10, T12, T13, T14 ni T15.

## 9. Límites

- No se ejecutó `npm test` completo ni la regresión general de 1.066 pruebas; la última registrada sigue siendo D9, `1066/1066`, `EXIT 0`.
- No se ejecutaron suites Atlas, instalación limpia ni pruebas de producción con HTTPS real.
- No se verificó una topología real de proxy; por eso no se habilitaron saltos numéricos.
- La prueba física de impresora sigue pendiente; `07-tickets` continúa 31/32.
- No se archivó ningún change, no se instalaron dependencias y no se borró ningún respaldo.
