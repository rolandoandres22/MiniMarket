# Anexo de pruebas de Entrega — D33 (2026-11-27)

**Alcance autorizado:** instalación limpia, una sola regresión general y evidencia real de pruebas para `10-entrega`. No se agregaron funcionalidades, no se refactorizó, no se modificaron `src/`, `tests/`, OpenAPI, dependencias, specs base, contratos ni Tickets. No se archivó ningún change ni se hicieron operaciones Git de escritura.

## 1. Respaldo D33 y verificación

- **Estado heredado:** rama `main`, HEAD `245bc7329bbd69e64ae64eb7e146f61df43e751d`; `git status --porcelain=v1` = 225 entradas (30 `M`, 20 `D`, 175 `??`, 0 staging); `10-entrega` 6/15; `07-tickets` 31/32; 8 changes archivados y 8 specs base.
- **Respaldo previo a cualquier edición:** `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D32-PRE-D33-BACKUP-20261127`.
- **Contenido:** 343 archivos elegibles; `MANIFEST.sha256` con SHA-256 `d418ae9b268906676f3344ec96eee04e51da9b67307d9f129894881a41177276`.
- **Exclusiones deliberadas:** `.git`, `node_modules`, `.env` real, logs, temporales, `coverage`, `.cache`, `Thumbs.db`, `Desktop.ini` y archivos de claves/certificados. `.env.example` sí se incluyó.
- **Verificación:** 343/343 hashes coincidentes con el árbol previo a D33, 0 ausentes, 0 extras dentro del respaldo, 0 secretos impresos. Se conservaron los 48 respaldos anteriores (49 en total).

## 2. Preparación y seguridad previa

- Se leyeron `AGENTS.md`, `openspec/changes/10-entrega/tasks.md`, el delta `specs/documentacion-pruebas/spec.md`, `README.md`, `package.json`, `.env.example` y la documentación de pruebas.
- **Node:** `v24.14.0`, compatible con `engines.node >= 22.12.0`. **npm:** `11.6.0`.
- **Diez flags opt-in confirmados, todos apagados:** `INVENTORY_ATLAS_TESTS`, `PRODUCT_INVENTORY_INTEGRATION_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `PURCHASE_ORDER_SNAPSHOT_TESTS`, `REPORTS_LOW_STOCK_ATLAS_TESTS`, `REPORTS_SALES_ATLAS_TESTS`, `REPORTS_TOP_PRODUCTS_ATLAS_TESTS` y `SALES_ATLAS_TESTS`.
- **Variables sensibles:** `MONGODB_URI` y `JWT_SECRET` no estaban presentes en el entorno del agente. No se leyó ni se usó el `.env` real del repositorio original.
- **Aislamiento de pruebas:** `tests/helpers/buildAuthApp.js:18-27` deriva una base `minimarket_test_*` reemplazando el path de `MONGODB_URI`; sin URI las suites se omiten. Los flags son exclusivos de prueba y no se leen en la aplicación. No se ejecutó ninguna escritura contra una base de desarrollo o producción.

## 3. Instalación limpia en copia aislada

- **Copia:** `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d33-isolated`, construida desde el respaldo D33, fuera del repositorio original. Sin `.git`, sin `node_modules`, sin `.env` real y sin logs. Sí incluía archivos legítimos sin seguimiento.
- **Comando:** `npm ci` en la copia aislada, con `package-lock.json`.
- **Resultado:** **EXIT 0**, 146 paquetes instalados, auditoría de 147 paquetes, **0 vulnerabilidades**. Log: `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d33-npm-ci.log`.
- **Verificación posterior:** `npm ls --depth=0` → **EXIT 0**; todas las dependencias directas declaradas quedaron instaladas, incluido `supertest@7.3.2` como devDependency.
- **Copia de entorno:** `cp .env.example .env` ejecutado **solo dentro de la copia aislada**. No se completaron credenciales reales.

No se declaró instalación aprobada solo por `npm ci`: se verificaron además versiones, dependencias, validación de configuración y comportamiento HTTP.

## 4. Configuración inválida y arranque

| Comando en copia aislada | Resultado observado |
|---|---|
| `TRUST_PROXY=true node src/server.js` | **EXIT 1**; mensaje `[config]` que menciona `TRUST_PROXY`; sin URI ni secreto en stderr. |
| `JWT_SECRET=corto node src/server.js` | **EXIT 1**; mensaje `[config]` que menciona `JWT_SECRET`; sin URI ni secreto en stderr. |
| `node src/server.js` con `.env` copiado de `.env.example` | **EXIT 1**; evento `startup_failed`, causa `querySrv ENOTFOUND _mongodb._tcp.cluster0.example.mongodb.net`; sin `server_started`, sin URI ni secreto en el log. |

No hay `mongod`, `mongosh`, Docker ni otra base MongoDB aislada verificable en este entorno. Por eso no se completó el arranque real del servidor con configuración válida y base de prueba.

**Comprobación HTTP sin base (servidor efímero `createApp`, configuración de prueba local, sin secretos reales):**

- `GET /api/health` → **200**, cuerpo con `status`, `uptime`, `timestamp` y `dbState: "disconnected"`.
- `GET /api/docs.json` → **200**, `content-type: application/json`, OpenAPI `3.0.3`, **40 paths y 53 operaciones**.
- `/api/sales` expone `get` con seguridad `[{ sessionCookie: [] }]`.

Esta comprobación no equivale a arranque de `src/server.js` con MongoDB: verifica el app montado, no la conexión a datos.

## 5. Regresión general única

- **Fecha UTC:** `2026-11-27T22:36:44Z` (inicio de la preparación inmediata; ejecución siguiente en la misma sesión).
- **Comando exacto:** `npm test` en la copia aislada. El script de `package.json` ya aplica `node --test --test-concurrency=1`.
- **Entorno:** sin `.env` presente (se renombró a `.env.d33-install-check`), sin `MONGODB_URI`, sin `JWT_SECRET` externo y con los diez flags opt-in apagados.
- **Log:** `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d33-npmtest.log`, fuera del repositorio.
- **Node:** `v24.14.0`. **npm:** `11.6.0`.

| Métrica | Valor |
|---|---|
| Total de pruebas | **814** |
| Suites | **10** |
| Aprobadas | **787** |
| Fallidas | **1** |
| Canceladas | **0** |
| Omitidas | **26** |
| Duración | **51869.7282 ms** |
| EXIT | **1** |

**Único fallo:** `tests/integration/productOpenApi.test.js:100`, prueba «GET /api/docs.json publica las siete operaciones de productos». La aserción espera `MUTATION_SECURITY = [{sessionCookie: []}, {csrfToken: []}]` (OR, definido en `:13`), pero el contrato vigente desde D31 es un único objeto `{sessionCookie: [], csrfToken: []}` (AND). D31 actualizó `tests/unit/openapiContracts.test.js` y el OpenAPI, pero esta suite de integración histórica conservó la constante anterior. El fallo es de expectativa de prueba, no de ejecución de negocio: `D31-01…D31-05` pasaron en la misma corrida. No se corrigió porque modificar `tests/` queda fuera de D33; se solicita autorización separada.

**Motivo de las omisiones:** sin `MONGODB_URI` se omiten las integraciones HTTP y de base de 02–09; con los diez flags apagados se omiten además `PRODUCT_RACE_TESTS`, `INVENTORY_ATLAS_TESTS`, `SALES_ATLAS_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `PURCHASE_ORDER_SNAPSHOT_TESTS`, `PRODUCT_INVENTORY_INTEGRATION_TESTS` y las tres suites Atlas de reportes. No se reclaman como aprobadas. El total bajó frente a los 1066 de D9 porque esa regresión ejecutó los diez flags sobre MongoDB real; D33 no dispone de esa infraestructura y no asumió el total histórico.

No se repitió la regresión tras el fallo: se diagnosticó la causa y se detuvo la corrección por estar fuera de alcance.

## 6. Integraciones MongoDB

- Las dos suites omitidas en D32 (`salePreviewRoutes.test.js` y `businessSettingsRoutes.test.js`) volvieron a omitirse por falta de `MONGODB_URI`; no se repitieron contra Atlas.
- Ninguna suite opt-in se ejecutó en D33: no se demostró una MongoDB aislada con replica set y nodo primario, y el flagged `.env.example` apunta a un host de ejemplo no alcanzable.
- No se afirmó concurrencia natural ni cobertura Atlas nueva. Las ejecuciones reales históricas (D5–D9 y módulos 04–09) se conservan como antecedentes fechados, no como resultados de D33.

## 7. Escenarios contractuales de Entrega

| Escenario | Evidencia D33 | Estado |
|---|---|---|
| **1 — instalación desde repositorio limpio y `.env.example`, con inicio válido** | Copia aislada sin `.git`/`node_modules`/`.env`; `npm ci` EXIT 0; `npm ls` EXIT 0; `.env.example` copiado; configuración inválida rechazada sin secretos; health/docs 200 en app sin DB. Falta arranque de `src/server.js` con MongoDB aislada: el intento con `.env.example` falló por DNS. | **Parcial**; T7 y T10 siguen pendientes. |
| **2 — ruta publicada en Swagger con request, respuestas, errores y roles** | En la misma regresión pasaron `D31-01…D31-05` (AND cookie+CSRF en 28 mutaciones, GET sin CSRF, 53 operaciones/40 paths, $ref y coherencia) y `D32-09/D32-10` (GET `/api/sales`, esquema `SaleList`, 53/40, sin campos técnicos). El endpoint en vivo devolvió 53 operaciones, 40 paths y `sales.get` con solo `sessionCookie`. | **Satisfecho** con evidencia de D31, D32 y D33. |

Como el escenario 1 no está completo, **T10 no se marca**, aunque el escenario 2 sí esté demostrado.

## 8. Marcado real de tareas

| Tarea | Estado D33 | Evidencia |
|---|---|---|
| T4 — ejecutar suite y documentar resultados reales | **[x]** | Regresión única documentada arriba, EXIT 1 con resultados reales. |
| T7 — README permite instalación de cero | **[ ]** | `npm ci` y `.env.example` funcionan, pero falta el arranque con base válida aislada. |
| T8 — tests ejecutados con resultados reales | **[x]** | 814/787/1/26, duración y log registrados. |
| T10 — ambos escenarios de la spec | **[ ]** | Escenario 1 parcial; escenario 2 satisfecho. |
| T12 — ejecutar pruebas y registrar pasado/fallido/no ejecutado | **[x]** | Fallo único, omisiones y causas registradas. |

T1, T2, T3, T5, T9 y T11 permanecen completadas. No se tocaron T6, T13, T14 ni T15. `10-entrega` sigue en **9/15** y `07-tickets` en **31/32**.

## 9. Archivos modificados en D33

- `openspec/changes/10-entrega/tasks.md`: solo T4, T8 y T12 pasan a `[x]`.
- `modules/10-entrega.md`: nueva sección de evidencia D33 y casillas de ejecución/pruebas acordes al resultado real.
- `docs/ANEXO_PRUEBAS_ENTREGA_D33.md`: este documento, nuevo.

No se modificaron `README.md`, `GUIA_WINDOWS.md`, `.env.example`, `src/`, `tests/`, OpenAPI, dependencias, specs base ni decisiones históricas. Los logs quedaron fuera del repositorio.

## 10. Límites y bloqueos

- Sin MongoDB aislada no se completó el escenario 1 ni se ejecutaron integraciones que escriben datos.
- El único fallo de la regresión requiere corregir una aserción de prueba histórica fuera de D33; no se hizo.
- No se probó HTTPS real, despliegue multi-instancia ni impresora física. `07-tickets` sigue 31/32.
- No se hicieron commits, staging, archivado ni operaciones Git de escritura. No se expusieron secretos.

## 11. Propuesta concreta para D34 y D35

- **D34:** autorización separada para corregir únicamente `MUTATION_SECURITY` en `tests/integration/productOpenApi.test.js` al AND vigente de D31 y, si se proporciona una MongoDB de prueba aislada y verificable, ejecutar una sola regresión general con `MONGODB_URI` de prueba y los flags necesarios. Sin base, repetir solo la regresión sin URI para confirmar 814/814/0/0.
- **D35:** cierre documental de Entrega: con el arranque real demostrado, marcar T7 y T10; cursar T6, T13, T14 y T15 con su evidencia; decidir el archivado de `10-entrega`. La impresión física de Tickets y su última casilla quedan como ronda independiente, no dentro de D35.
