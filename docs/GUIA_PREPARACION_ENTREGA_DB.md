# Preparación segura de la base de Entrega

Guía operativa para `scripts/prepareEntregaDb.js`. Prepara la base aislada **`minimarket_entrega_test`** para verificar el arranque real del backend y, solo con evidencia, completar T7 y T10 de `10-entrega`. No es una funcionalidad comercial: no cambia modelos, servicios ni contratos.

## Precondiciones que debe garantizar el operador

1. Proyecto Atlas de **prueba**, con una base dedicada `minimarket_entrega_test` sin datos de usuarios ni comercio.
2. Usuario de MongoDB con roles **`readWrite`** únicamente sobre esa base. No se aceptan roles `dbOwner`, `dbAdmin`, `userAdmin`, `*AnyDatabase` ni roles en `admin`/otras bases: el script los rechaza usando `connectionStatus`.
3. Replica set con nodo primario (necesario para las transacciones de ventas y pedidos).
4. Network Access configurado por el operador. El script no crea usuarios ni modifica reglas de acceso.
5. La URI debe incluir **explícitamente** la ruta `/minimarket_entrega_test`. No se acepta una uri sin base, otra base ni un parámetro `dbName` que la sobrescriba.

El script **no lee `.env`**, no usa `dotenv`, no ejecuta `seedAdmin`, no inserta documentos, no crea usuarios y no realiza `dropDatabase`, `dropCollection`, `deleteMany` ni `syncIndexes`.

## Configuración local sin compartir secretos

Exporte las variables solo en la sesión de la terminal; no las escriba en `.env.example`, README ni ningún archivo versionado.

**PowerShell:**

```powershell
$env:ENTREGA_MONGODB_URI = '<uri de prueba provista por el operador>/minimarket_entrega_test?retryWrites=true&w=majority&authSource=admin'
$env:ENTREGA_DB_CONFIRM = 'prepare'
npm run db:prepare-entrega
```

**bash:**

```bash
export ENTREGA_MONGODB_URI='<uri de prueba provista por el operador>/minimarket_entrega_test?retryWrites=true&w=majority&authSource=admin'
export ENTREGA_DB_CONFIRM='prepare'
npm run db:prepare-entrega
```

Si falta la confirmación, la URI o el destino, el comando termina con código 1 e imprime solo un mensaje seguro, sin URI, usuario ni contraseña.

## Qué hace el script

1. Valida `ENTREGA_DB_CONFIRM=prepare` y la URI (esquema `mongodb`/`mongodb+srv`, una sola base, nombre exacto).
2. Conecta con `autoIndex: false` para que Mongoose no escriba índices antes de las comprobaciones.
3. Ejecuta `ping` y `connectionStatus`; verifica roles limitados a la base de pruebas.
4. Lista colecciones y cuenta documentos. Si hay una colección no declarada o cualquier documento, **se detiene sin escribir**.
5. Crea únicamente las colecciones ausentes de los **12 modelos existentes** y ejecuta `createIndexes()` sobre sus esquemas. Es idempotente: una segunda ejecución no crea nada nuevo.
6. Verifica colecciones e índices finales, cierra la conexión en `finally` e imprime solo nombres y resultados.

Colecciones derivadas de los modelos: `adminintegrities`, `businesssettings`, `categories`, `counters`, `idempotencyrecords`, `products`, `purchaseorders`, `sales`, `sessions`, `stockmovements`, `suppliers`, `users`.

Índices declarados además de `_id_`: `categories.nameNormalized`; `counters.key`; `idempotencyrecords.scope+key`; `products.categoryId`, `barcodeNormalized`, `isActive+name`; `purchaseorders.orderNumber`, `supplierId+status`, `status+createdAt`, `items.productId+status`; `sales.saleNumber`, `sellerId+createdAt`, `createdAt`; `sessions.jti`, `userId+revokedAt`, `expiresAt`; `stockmovements.productId+timestamp+_id`; `suppliers.cuit` (parcial); `users.email`.

La salida es JSON con `event`, `database`, `ping`, `rolesVerified`, `collectionsBefore`, `collections` e `indexes`. **No incluye URI, host, usuario ni contraseña.**

## Verificación posterior (solo con la misma configuración segura)

La preparación de colecciones **no demuestra por sí sola** el arranque. Para completar T7/T10 el operador debe, en la misma copia aislada:

1. Exportar las variables de aplicación necesarias (`MONGODB_URI` apuntando a `minimarket_entrega_test`, `JWT_SECRET`, `CORS_ORIGINS`, etc.) sin usar el `.env` real.
2. Ejecutar `npm start` y registrar inicio y cierre limpio (`SIGINT`/`SIGTERM`).
3. Consultar `GET /api/health` y `GET /api/docs.json` por HTTP; esperar `200`, `dbState: connected` y 53 operaciones en 40 paths.
4. Confirmar que no se modificaron otras bases.
5. Solo entonces marcar T7 y T10 con esa evidencia y proponer el archivado de `10-entrega`.

No se ejecutan automáticamente todas las suites Atlas ni escrituras de prueba adicionales, y no se toca `07-tickets`.

## Estado verificado (2026-11-28)

- Pruebas unitarias: `node --test --test-concurrency=1 tests/unit/prepareEntregaDb.test.js` → **13/13, EXIT 0**.
- Ejecución real: `npm run db:prepare-entrega` → **EXIT 0** contra `minimarket_entrega_test`, con `ping: ok`, rol `readWrite` exclusivo, 12 colecciones de los modelos y sus índices. No se insertaron documentos ni se ejecutaron operaciones destructivas.
- Arranque: `npm start` en copia aislada sin `.env`, `.git` ni `node_modules` heredados → `GET /api/health` 200 con `dbState: connected`, `GET /api/docs.json` 200 con 53 operaciones en 40 paths y `GET /api/sales` presente. Cierre ordenado con exit 0.
- Con esta evidencia T7 y T10 quedaron completados (15/15) y se archivó `10-entrega`. `07-tickets` sigue 31/32 por la prueba física de impresora.
