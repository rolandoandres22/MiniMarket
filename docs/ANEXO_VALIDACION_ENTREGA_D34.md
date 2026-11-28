# Anexo de validación de Entrega — D34 (2026-11-27)

**Alcance autorizado:** corregir la expectativa obsoleta de `tests/integration/productOpenApi.test.js`, ejecutar esa suite de forma aislada, una sola regresión general y comprobar si existe MongoDB segura para arranque real. No se agregaron funcionalidades, no se refactorizó, no se modificaron producción, OpenAPI, contratos normativos, dependencias, cambios archivados ni Tickets. No se hicieron operaciones Git de escritura ni se archivó ningún change.

## 1. Estado heredado, seguridad y respaldo

- **Estado D33 verificado:** rama `main`, HEAD `245bc7329bbd69e64ae64eb7e146f61df43e751d`; `git status --porcelain=v1` = 225 entradas (30 `M`, 20 `D`, 175 `??`, 0 staging); `10-entrega` 9/15; `07-tickets` 31/32; 8 changes archivados y 8 specs base.
- **Comparación contra el respaldo D33:** 2 diferencias autorizadas (`modules/10-entrega.md`, `openspec/changes/10-entrega/tasks.md`) y 1 extra autorizado (`docs/ANEXO_PRUEBAS_ENTREGA_D33.md`); 0 ausentes y 0 cambios inexplicables.
- **Variables sensibles:** no se expusieron secretos. Existe un `.env` real en el repositorio original, pero **no se leyó, copió ni cargó**. Diez flags opt-in estaban apagados: `INVENTORY_ATLAS_TESTS`, `PRODUCT_INVENTORY_INTEGRATION_TESTS`, `PRODUCT_RACE_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `PURCHASE_ORDER_SNAPSHOT_TESTS`, `REPORTS_LOW_STOCK_ATLAS_TESTS`, `REPORTS_SALES_ATLAS_TESTS`, `REPORTS_TOP_PRODUCTS_ATLAS_TESTS` y `SALES_ATLAS_TESTS`.
- **Respaldo D34 previo a cualquier edición:** `C:/Users/MaxPower117/Desktop/Backend/TP-FINAL-POS-D33-PRE-D34-BACKUP-20261127`.
- **Contenido:** 344 archivos elegibles; incluye `src/`, `tests/`, `openspec/`, `docs/` y `.env.example`. Excluye `.git`, `node_modules`, `.env` real, logs, temporales, `coverage`, `.cache`, `Thumbs.db`, `Desktop.ini` y archivos de claves/certificados.
- **Manifiesto:** `MANIFEST.sha256` con SHA-256 `b3a7f5649e35a68deff6b242d491a0ea8925982f34fa544ec63fe2bb2927d4bc`.
- **Verificación:** 344/344 hashes coincidentes con el árbol previo a D34, 0 ausentes, 0 extras dentro del respaldo. Se conservaron los 49 respaldos anteriores (50 en total).

## 2. Corrección exacta del test

- **Archivo:** `tests/integration/productOpenApi.test.js`, línea 13.
- **Antes:** `const MUTATION_SECURITY = [{ sessionCookie: [] }, { csrfToken: [] }];`
- **Después:** `const MUTATION_SECURITY = [{ sessionCookie: [], csrfToken: [] }];`
- **Diff contra el respaldo D34:** exactamente una línea. El resto de la suite, sus once pruebas y todas sus aserciones permanecen intactas.
- La nueva constante representa el AND cookie+CSRF vigente desde D31. No se cambiaron permisos reales, OpenAPI, código de producción ni otras expectativas válidas.

## 3. Copia aislada y suite focal

- **Copia:** `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d34-isolated`, construida desde el árbol ya corregido, fuera del repositorio. Sin `.git`, `node_modules`, `.env` real, logs ni secretos.
- **Instalación en la copia:** `npm ci` → **EXIT 0**, 146 paquetes, auditoría de 147 paquetes, **0 vulnerabilidades**. `npm ls --depth=0` → **EXIT 0**. Log: `d34-npm-ci.log`.
- **Entorno:** Node `v24.14.0`, npm `11.6.0`; sin `.env`, sin `MONGODB_URI`, sin `JWT_SECRET` externo y con los diez flags opt-in apagados.
- **Comando exacto:** `node --test --test-concurrency=1 tests/integration/productOpenApi.test.js`.
- **Log:** `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d34-focused-productOpenApi.log`.
- **Resultado:** **11 pruebas, 11 aprobadas, 0 fallidas, 0 canceladas, 0 omitidas, 865.6058 ms, EXIT 0**.

## 4. Regresión general única

- **Fecha de inicio registrada:** `2026-11-27T22:45:11Z`.
- **Comando exacto:** `npm test` en la copia aislada. El script `test` de `package.json` ya ejecuta `node --test --test-concurrency=1`.
- **Condiciones previas:** sin `.env`, sin `MONGODB_URI` ni `JWT_SECRET` externos, diez flags opt-in apagados, Node `v24.14.0`.
- **Log:** `C:/Users/MaxPower117/AppData/Local/Temp/opencode/d34-npmtest.log`, fuera del repositorio.

| Métrica | Valor real |
|---|---|
| Total de pruebas | **814** |
| Suites | **10** |
| Aprobadas | **788** |
| Fallidas | **0** |
| Canceladas | **0** |
| Omitidas | **26** |
| Duración | **53884.606 ms** |
| EXIT | **0** |

**Motivo de las 26 omisiones:** integraciones HTTP y de base de módulos 02–09 y Tickets que requieren `MONGODB_URI`, más suites opt-in desactivadas (`PRODUCT_RACE_TESTS`, `INVENTORY_ATLAS_TESTS`, `SALES_ATLAS_TESTS`, `PURCHASE_ORDER_RACE_TESTS`, `PURCHASE_ORDER_RECEIPT_RACE_TESTS`, `PURCHASE_ORDER_SNAPSHOT_TESTS`, `PRODUCT_INVENTORY_INTEGRATION_TESTS` y las tres suites Atlas de reportes). No se declaran aprobadas. El total de 1066 de D9 no se asume: aquella regresión contó con MongoDB real y flags activos.

No se repitió la regresión: el resultado fue EXIT 0 y no apareció ningún `not ok`.

## 5. MongoDB, arranque real e integraciones

- `mongod`, `mongosh` y Docker no están disponibles; una conexión TCP a `127.0.0.1:27017` quedó cerrada.
- No hay `MONGODB_URI` en el entorno; el host de `.env.example` ya había fallado por DNS en D33. No se usó el `.env` real del repositorio.
- No se demostró base exclusiva de pruebas, nombre/destino verificados sin credenciales, permisos, aislamiento ni replica set. Por exigencia de seguridad, **no se ejecutaron pruebas que escriban datos**, seeds destructivos ni suites opt-in.
- **No se completó arranque real de `src/server.js` con configuración válida y MongoDB.** La comprobación HTTP `createApp` sin DB registrada en D33 (`health` 200 con `dbState: disconnected`, `docs.json` 200 con 53 operaciones y 40 paths) se mantiene como evidencia parcial, **no como arranque completo**.
- Integraciones ejecutadas en D34: ninguna contra MongoDB. Integraciones omitidas: todas las que requieren URI o flags. No se reclama concurrencia natural ni cobertura Atlas nueva.

## 6. Escenarios contractuales y tareas

- **Escenario 1 — instalación desde repositorio limpio y `.env.example`, con inicio válido:** sigue **parcial**. Instalación limpia, configuración inválida y dependencias quedaron demostrados en D33/D34; falta arranque con base aislada.
- **Escenario 2 — Swagger coherente con requests, respuestas, errores y roles:** **satisfecho** con D31/D32, la comprobación HTTP de D33 y las suites D31/D32 y la suite focal de productos aprobadas en D34.
- **T7 y T10 permanecen pendientes**; por eso `openspec/changes/10-entrega/tasks.md` no se modificó en D34.
- Se conservan las nueve tareas completadas (T1, T2, T3, T4, T5, T8, T9, T11 y T12). T6, T13, T14 y T15 siguen sin tocarse. `10-entrega` continúa **9/15** y `07-tickets` **31/32**.

## 7. Archivos modificados en D34

- `tests/integration/productOpenApi.test.js`: una línea, la constante `MUTATION_SECURITY`.
- `modules/10-entrega.md`: nueva sección de evidencia D34.
- `docs/ANEXO_VALIDACION_ENTREGA_D34.md`: este documento, nuevo.

No se modificaron `openspec/changes/10-entrega/tasks.md`, producción, otros tests, OpenAPI, dependencias, specs base, cambios archivados ni Tickets.

## 8. Validaciones finales

Todas las comprobaciones se ejecutaron sobre el árbol definitivo de D34 y terminaron con **EXIT 0**:

| Comando | Resultado |
|---|---|
| `openspec validate 10-entrega --strict` | `Change '10-entrega' is valid` |
| `openspec validate 07-tickets --strict` | `Change '07-tickets' is valid` |
| `openspec validate --specs` | **8/8** specs base válidas |
| `openspec validate --archived` | **8/8** changes archivados válidos |
| `openspec instructions apply --change 10-entrega --json` | 15 tareas, **9 completadas**, 6 restantes, estado `ready` |
| `openspec doctor --json` | `healthy: true` |
| `git diff --check` | Sin errores de whitespace; solo avisos LF→CRLF preexistentes |
| `git status --porcelain=v1` | 225 entradas (30 `M`, 20 `D`, 175 `??`, **0 staging**) |

**Comparación SHA-256 contra el respaldo D34:** 344 archivos en el manifiesto; **2 diferencias autorizadas** (`modules/10-entrega.md`, `tests/integration/productOpenApi.test.js`), **1 extra autorizado** (`docs/ANEXO_VALIDACION_ENTREGA_D34.md`), **0 ausentes**, **0 extras en el respaldo**. `openspec/changes/10-entrega/tasks.md` quedó idéntico al respaldo porque T7/T10 no se cumplieron. HEAD sigue en `245bc7329bbd69e64ae64eb7e146f61df43e751d`, sin commits nuevos ni staging; 8 changes archivados y 8 specs base permanecen intactos; `07-tickets` sigue 31/32. No se expusieron secretos.
