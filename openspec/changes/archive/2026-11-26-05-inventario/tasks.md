# Tareas: Inventario, ingresos y ajustes

Plan formal ratificado para revisión. Las decisiones ADR-002 (parcial stock), ADR-003 y contratos HTTP de 05 fueron ratificadas documentalmente. Estado vigente tras D16: 49/49 tareas marcadas contra evidencia ejecutada, con revisión formal registrada en `reference/07-registro-de-decisiones.md`; el change permanece sin archivar.

## 1. Modelos y validadores

- [x] 1.1 Definir el esquema `StockMovement` con los campos aprobados en `reference/04-datos-y-reglas.md`; verificar con prueba unitaria que expone `productId`, `type`, `quantityChange` con signo, `previousStock`, `newStock`, `userId`, `reason`, `originRef` y timestamp.
- [x] 1.2 Definir los índices del historial por producto y fecha (`productId`, `timestamp DESC`, `_id DESC`) y los necesarios para consultas; verificar con prueba unitaria del índice y orden estable.
- [x] 1.3 Definir el esquema `IdempotencyRecord` con índice único `{scope,key}`, `scope`, `key`, `requestFingerprint`, `fingerprintVersion`, referencia/resultado confirmado y `createdAt`, sin TTL; verificar con prueba de unicidad y ausencia de expiración automática.
- [x] 1.4 Verificar que el esquema persistido de `Product` admita `stock` negativo sin modificar artefactos de 04; comprobar con prueba que guarda `-5`. `stockRevision` técnico fue agregado de forma controlada por ADR-002 parcial (autorizado Inc 1) y verificado sin impacto comercial.
- [x] 1.5 Implementar validadores de `productId`, `quantity` entero 1..999999999 para entries, `quantityChange` entero ≠0 magnitud <=999999999 para adjustments, y rechazo de campos desconocidos; verificar `400 VALIDATION_ERROR` con detalle por campo.
- [x] 1.6 Implementar validador de `reason` obligatorio en ajustes: `trim`, longitud 1..500 puntos de código Unicode; verificar rechazo de motivo ausente y cadena vacía.
- [x] 1.7 Implementar validadores de consultas: `productId` obligatorio en stock/movements, `page` default 1, `limit` default 20 max 100, enteros seguros; verificar rechazo de paginación extrema/ inválida con `400` y sin desplazamientos inseguros.

## 2. Operaciones transaccionales

- [x] 2.1 Implementar `registerEntry` en `InventoryService` con actualización atómica `$inc` de saldo y creación de `StockMovement` en la misma transacción; verificar con doble de sesión que la operación participante no inicia/confirma/aborta la transacción del llamador.
- [x] 2.2 Implementar `registerAdjustment` con delta relativo, motivo normalizado y movimiento en la misma transacción; verificar con prueba unitaria del servicio.
- [x] 2.3 Verificar el caso aprobado `-5 + 10 = 5`: saldo final `5`, un único movimiento `+10`, `previousStock: -5` y `newStock: 5`.
- [x] 2.4 Verificar la corrección compensatoria: el ajuste erróneo permanece intacto y el nuevo movimiento deja el saldo en el valor previo al error.
- [x] 2.5 Verificar rollback total: un fallo al persistir movimiento o registro idempotente no deja saldo modificado, ni movimiento, ni registro confirmado.
- [x] 2.6 Verificar reintento transaccional completo ante conflicto transitorio identificado: relee producto/clave, recalcula delta, no duplica incremento ni movimiento.

## 3. Idempotencia (ADR-003 aprobado)

- [x] 3.1 Implementar unicidad `scope+key` con scope `inventory.entry:<userId>` y `inventory.adjustment:<userId>`; verificar que dos inserciones iguales no generan dos registros.
- [x] 3.2 Implementar canonicalización/fingerprint SHA-256 con `fingerprintVersion`, orden estable, tipos JSON, normalización, representación canónica de números y tratamiento de opcionales; defaults solo si el contrato los define; omisión y null no equiparados automáticamente.
- [x] 3.3 Verificar replay idéntico: misma clave y carga equivalente devuelve mismo status HTTP y mismo cuerpo original, sin cambiar saldo ni agregar movimiento.
- [x] 3.4 Verificar misma clave con carga distinta responde `409 CONFLICT` sin escrituras.
- [x] 3.5 Verificar carrera misma clave: capturar `E11000` del índice de idempotencia, relectura en sesión nueva con reintento acotado; no asumir inexistencia por visibilidad diferida; distinguir `E11000` de otros índices.
- [x] 3.6 Verificar commit ambiguo: no reejecutar ciegamente; el cliente recupera respuesta confirmada con la misma clave. Verificar que no se registran claves completas ni secretos en logs.

## 4. Consultas de stock y movimientos

- [x] 4.1 Implementar `getStock` con query `productId` obligatorio devolviendo `200 {productId, stock}`; verificar `-5`, `404` inexistente y `400` id inválido.
- [x] 4.2 Implementar `listMovements` con `productId` obligatorio, paginación `page=1, limit=20, max 100`, orden `timestamp DESC,_id DESC`, envelope `{items,page,limit,total,totalPages}`; verificar con dos movimientos.
- [x] 4.3 Verificar que repetir consultas GET no modifica saldo ni historial.
- [x] 4.4 Verificar `401 UNAUTHORIZED` en las cuatro rutas sin sesión válida.
- [x] 4.5 Verificar paginación extrema segura (enteros seguros, sin overflow de skip/cálculo) y respuesta `200` con `items: []` cuando corresponda según convención aprobada.

## 5. HTTP, seguridad y errores

- [x] 5.1 Crear `inventory.routes.js` montado en `/api/inventory` con `authenticate` y `authorize('admin','seller')`; verificar acceso de ambos roles.
- [x] 5.2 Aplicar CSRF de ADR-001 a `POST /entries` y `POST /adjustments`; verificar `403 FORBIDDEN` sin cabecera o token inválido. GET exentos.
- [x] 5.3 Implementar controladores delgados que delegan en `InventoryService`; verificar con pruebas unitarias de controlador.
- [x] 5.4 Verificar sobre ADR-008 con `details` arreglo para `400`, `401`, `403`, `404`, `409` y `500`, sin `422` ni `429` comercial propio de inventario, y sin secretos.
- [x] 5.5 Integrar modelos y servicios en `createServices` sin importaciones cruzadas con 06/08; verificar contrato interno para sesión participante.
- [x] 5.6 Verificar que operaciones autorizadas de inventario permiten productos inactivos; verificar `404` solo para inexistentes y política aprobada.
- [x] 5.7 Verificar que mutaciones no alteran `version`, `updatedAt`, precios, datos comerciales ni snapshots históricos; verificar que `stockRevision` (cuando se implemente) quede oculto y no editable comercialmente.

## 6. Swagger / OpenAPI

- [x] 6.1 Definir esquemas para movimiento, entrada, ajuste, saldo, respuesta de historial, idempotencia y errores; verificar con prueba del documento OpenAPI.
- [x] 6.2 Documentar los cuatro endpoints con parámetros, cuerpo, respuestas 2xx/4xx/5xx, cookies, autorización, CSRF y `Idempotency-Key`; verificar `/api/docs.json`.
- [x] 6.3 Verificar que no se documentan campos técnicos ocultos (`stockRevision`, `pendingOrderGuardRevision`, etc.) ni endpoints de 06/08.
- [x] 6.4 Documentar la semántica de replay, commit ambiguo y misma clave con carga distinta, sin exponer claves ni secretos.

## 7. Pruebas Atlas y concurrencia

- [x] 7.1 Crear helper de base aislada derivada de `MONGODB_URI` (p. ej. `minimarket_test_05_inventory`) con verificación de replica set; verificar que no toca la base de desarrollo.
- [x] 7.2 Preparar flag opt-in para carreras reales, ausente de `npm test`; verificar omisión informada cuando no está activo.
- [x] 7.3 Verificar en Atlas dos entradas concurrentes de `10` y `5` sobre saldo `0`: saldo `15` y dos movimientos.
- [x] 7.4 Verificar en Atlas dos ajustes concurrentes y una entrada con un ajuste, sin pérdida de actualizaciones.
- [x] 7.5 Verificar reintento ante `TransientTransactionError`/WriteConflict identificado sin duplicar saldo ni movimiento; relectura por intento.
- [x] 7.6 Verificar aborto entre cálculo, actualización de saldo y creación del movimiento sin cambios parciales.
- [x] 7.7 Verificar en Atlas dos solicitudes simultáneas con la misma `Idempotency-Key`: una sola confirmación y replay del mismo resultado.
- [x] 7.8 Si Atlas no está disponible, omitir y registrar la limitación real sin marcar estas pruebas como aprobadas.

## 8. Documentación y cierre

- [x] 8.1 Completar la evidencia de `modules/05-inventario.md` con fecha, archivos, comandos y resultados reales, sin marcar casillas sin prueba.
- [x] 8.2 Registrar en la ficha desviaciones/interpretaciones y mantener trazabilidad con ADR-002 parcial y ADR-003 aprobados; no crear ADR duplicados ni cerrar la parte de precio/preview de ADR-002.
- [x] 8.3 Actualizar `README.md` y `.env.example` solo con cambios aprobados e implementados; verificar ausencia de secretos y de flags no aprobados.
- [x] 8.4 Revisar el diff aislado de 05 y verificar que no modifica artefactos de 04, specs principales ni módulos archivados.
- [x] 8.5 Ejecutar `openspec validate 05-inventario --strict` e `openspec instructions apply --change 05-inventario --json`; informar conteos reales de requisitos, escenarios y tareas.
- [x] 8.6 Solicitar revisión formal antes de archivar; no archivar mientras 04, 06 y 08 tengan dependencias pendientes.
