# Diseño: Ventas, descuentos y cancelaciones

> Estado: diseño formalizado y ejecutado el 2026-11-22 en los Incrementos I1–I6; 06-ventas tiene cierre técnico local y permanece **sin archivar**. Las decisiones D1–D14 quedan ratificadas por este documento y por la evidencia de `modules/06-ventas.md`; los ADR aprobados no se modifican. Si una decisión entrara en conflicto con una fuente original, se documenta la contradicción y el punto queda pendiente en lugar de imponerse.

## 1. Arquitectura, fuentes y límites

- Node.js + JavaScript ESM + Express + Mongoose; capas rutas/controladores/servicios/modelos/middlewares, inyección de dependencias desde `createServices`.
- Prioridad de fuentes según `AGENTS.md`: `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, luego contratos (`reference/03-contratos-api.md`), luego prompts. Este diseño registra las decisiones técnicas nuevas en `reference/07-registro-de-decisiones.md`.
- Permisos: admin y seller pueden vender y confirmar con negativo; admin cancela cualquier venta, seller solo las propias (`01:17-28`). `GET` exento de CSRF; toda mutación autenticada por cookie exige el doble envío firmado de ADR-001 (`403` si falta, está alterada, expiró o es de otra sesión).
- Errores: sobre uniforme de ADR-008. Se usan `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` y `500 INTERNAL_ERROR`; **no se introduce `422`**. Los 500 nunca incluyen `stack`, mensajes crudos, tokens, cookies ni secretos.
- Transacciones: reutilizar `withTransaction` sin modificarlo, con `translateWriteConflict: true`. Cada reintento vuelve a leer estado, versiones, permisos y deltas. No se inicia una transacción nueva dentro de otra.
- Fuera de alcance: ticket PDF (07), pedidos (08), reportes (09), ARCA, facturación, pasarelas de pago, frontend. No se archiva 04 ni 05.

## 2. Modelo de datos

### 2.1 `Sale` (nueva colección)

Renglones embebidos: no existe colección `SaleItem`. El documento se escribe una sola vez; después del commit solo cambian `status` y `cancellation`.

| Campo | Tipo / regla | Visibilidad |
|---|---|---|
| `_id` | ObjectId | pública (`id` en JSON) |
| `saleNumber` | string, único, asignado por `Counter` | pública |
| `sellerId` | ObjectId del usuario autenticado | pública |
| `items[]` | snapshot de renglones, orden canónico | pública |
| `items[].productId` | ObjectId | pública |
| `items[].name` | string copiado del producto al confirmar | pública |
| `items[].barcode` | string normalizado copiado al confirmar | pública |
| `items[].quantity` | entero seguro `1..999999999` | pública |
| `items[].unitPriceCents` | entero `0..999999999` | pública |
| `items[].subtotalCents` | entero `0..999999999` | pública |
| `discount` | `{ type, value, amountCents }` | pública |
| `totalCents` | entero `0..999999999` | pública |
| `paymentMethod` | `cash` \| `debit` \| `credit` \| `transfer` | pública |
| `status` | `confirmed` \| `cancelled` | pública |
| `businessSnapshot` | `{ name, address, phone, footer? }` congelado | pública |
| `cancellation?` | `{ userId, at, reason, deltas[], requestId? }` | pública |
| `confirmation` | `{ previewFingerprint, priceRevisions, stockRevisions, acceptedNegativeStock, deficitFinalAtPreview, incrementoDeficitAtPreview }` | **interna**: se persiste como auditoría y se omite en JSON y OpenAPI; `deficitInicialAtPreview = deficitFinalAtPreview − incrementoDeficitAtPreview` se deriva, no se duplica |
| `createdAt`, `updatedAt` | timestamps | pública |

`cancellation.deltas[]` = `{ productId, quantity }` con las cantidades positivas repuestas, para auditoría exacta. `requestId` es solo diagnóstico opcional; no identifica ni prueba la solicitud de cancelación.

Índices: `{ saleNumber: 1 }` **único**; `{ sellerId: 1, createdAt: -1 }`; `{ createdAt: -1 }`. `GET /api/sales` reutiliza el envelope `{ items, page, limit, total, totalPages }` de ADR-028 con `page=1`, `limit<=100`, orden `createdAt DESC, _id DESC`, sin escribir.

**Inmutabilidad histórica:** `items`, importes, `paymentMethod`, `businessSnapshot`, `saleNumber` y `sellerId` nunca se recalculan ni se reescriben. Ediciones posteriores de nombre, precio o barcode en 04, de configuración en 07 o de stock en 05 no alteran una venta confirmada (R13.2 de 05).

### 2.2 `Counter` (nueva colección)

Documento `{ key: 'saleNumber', sequence }` con **índice único** sobre `key`. La garantía de unicidad es estructural: solo puede existir un documento para esa clave.

**Estrategia documentada (sin asumir reintentos automáticos para `E11000`):**

1. **Inicialización separada y idempotente.** Antes de la transacción de venta se asegura el documento con `updateOne({ key: 'saleNumber' }, { $setOnInsert: { sequence: 0 } }, { upsert: true })`. Si dos inicializaciones concurrentes compiten, el índice único hace que una reciba `E11000`; ese error se identifica específicamente como perteneciente al índice de `Counter.key`, se relee el documento para confirmar que ya existe y se continúa. No se reintenta a ciegas y no se crea un documento alternativo.
2. **Uso dentro de la transacción.** Una vez que el documento existe, la confirmación ejecuta `findOneAndUpdate({ key: 'saleNumber' }, { $inc: { sequence: 1 } }, { new: true, session })`, **sin `upsert`**. No hay inserción dentro de la transacción, por lo que desaparece la carrera de inicialización del camino crítico. El `$inc` atómico sobre el documento único produce números consecutivos sin duplicados.
3. **Qué se reintenta y qué no.** `withTransaction` (sin modificaciones) reintenta la transacción completa **solo** ante `TransientTransactionError` / WriteConflict:agotado; cada reintento vuelve a leer estado, permisos, revisiones y deltas. Un `E11000` **no** tiene esa etiqueta y **no** se traduce a `409`: si apareciera dentro de la transacción (por otro índice o por una condición inesperada), se aborta la transacción completa, se identifica el índice, se reporta `500 INTERNAL_ERROR` como fallo de infraestructura y se requiere intervención; nunca se convierte en un número alternativo ni se reintenta como si fuera transitorio.
4. **Doble barrera contra duplicados.** Índice único de `Counter.key` (un solo emisor) e índice único de `Sale.saleNumber` (si un número se repitiera por corrupción, el `E11000` aborta la transacción; no se reintenta ciegamente).
5. **Atomicidad.** El `$inc` que produce el número, el `Sale`, los movimientos y el `IdempotencyRecord` se confirman en la misma transacción. Una venta abortada revierte el `$inc`; un replay idempotente no lo ejecuta. La inicialización en `$setOnInsert` es infraestructura previa y no asigna ningún número.
6. **`saleNumber`** se deriva del `sequence` confirmado con formato estable acordado en la implementación; el formato literal es un detalle que no altera el contrato.

**Pruebas Atlas opt-in exigidas:** N inicializaciones concurrentes sobre una base vacía → exactamente un documento `Counter`, sin `E11000` no manejado; N ventas concurrentes → N números únicos y consecutivos; inyección de `E11000` en el camino del contador → abort y `500`, sin número duplicado ni reintento transitorio; venta abortada → `$inc` revertido; replay → contador intacto.

### 2.3 `BusinessSettings` (subcomponente mínimo en 06 — D5)

Documento único ya previsto en `04:13` y en `03:43-44`. Se implementa anticipadamente **solo** el subcomponente de configuración para poder congelar el snapshot al confirmar; **no se implementa el generador PDF ni la ruta de ticket**, que pertenecen a 07.

| Campo | Regla | Origen de la regla |
|---|---|---|
| `name` | string obligatorio, `1..150` puntos de código, `trim()` | límite ya aprobado para nombres en ADR-036 |
| `address` | string obligatorio, `1..200` | límite ya aprobado en ADR-029 |
| `phone` | string obligatorio, `1..30` | límite ya aprobado en ADR-029 |
| `footer` | string opcional, `0..500`, omitido si no se informa | límite análogo a descripción en ADR-036 |

No hay valores comerciales por defecto: no se inventan nombre, dirección ni teléfono. Si el documento no existe o falta alguno de los tres campos obligatorios, `POST /api/sales` responde `409 CONFLICT` «configuración del comercio no disponible» **antes de cualquier escritura** (fail-closed). Endpoints: `GET /api/business-settings` autenticado y `PATCH /api/business-settings` solo admin, con CSRF y `400` para campos desconocidos. 07 reutilizará este mismo documento y solo añadirá el PDF; no lo redefinirá.

Al confirmar, el snapshot se **lee con la sesión de la transacción** y se copia a `Sale.businessSnapshot` en la misma transacción. Un cambio concurrente de configuración hace que la lectura vea uno de los dos estados; el congelado es el que se copia, y nunca se reescribe.

### 2.4 Extensiones controladas en módulos ya planificados

- **04 (`Product.priceRevision`):** campo técnico nuevo, ver §3. No toca `version`, `updatedAt`, reglas de precios ADR-004/035 ni snapshots.
- **05 (`StockMovement.type`):** ampliación controlada del enum con `sale` y `saleCancellation`, y nueva función interna de `InventoryService`, ver §8. Los cuatro endpoints manuales (`GET stock`, `GET movements`, `POST entries`, `POST adjustments`) conservan su comportamiento, scopes de idempotencia y `originRef` actuales.

## 3. `Product.priceRevision` (D1)

Campo técnico `priceRevision: Number`, `required: true`, `default: 0`, `min: 0`, validado con `Number.isSafeInteger`. Oculto en `toJSON` y en OpenAPI; rechazado como campo desconocido en `POST /api/products`, `PATCH /api/products/:id` y `/status` con `400 VALIDATION_ERROR`. No se expone en preview ni en respuestas de venta. Separado de `Product.version`: `version` sigue siendo el control comercial de `expectedVersion`/`409` e incrementa según ADR-004/031/033; `updatedAt` sigue gobernado por esos ADR. La revisión técnica no reemplaza ninguno.

**Cuándo incrementa:** al resolver por completo la validación de precios ADR-004/035 (modalidad, recálculo y transiciones) se compara el `salePriceCents` resultante contra el persistido. Solo si difieren se incrementa `priceRevision` exactamente $+1$, en la misma escritura atómica que `version`.

- `MANUAL`: incrementa si el precio explícito difiere. Cambiar solo `costPriceCents` no incrementa.
- `CALCULATED`: incrementa si el precio calculado difiere; cambiar costo o porcentaje que redondean al mismo centavo no incrementa.
- Transición `CALCULATED ↔ MANUAL`: `version` incrementa por el cambio de modalidad; `priceRevision` incrementa solo si el precio resultante cambia.
- Nombre y precio juntos con `expectedVersion` vigente: una sola escritura `$set { ...effectiveFields, updatedAt }`, `$inc { version: 1, priceRevision: 1 }`. `updatedAt` se actualiza una vez y `priceRevision` una vez.
- No-op: `hasEffectiveChange() === false` devuelve el producto sin escribir; `version`, `updatedAt` y `priceRevision` intactos. Validación fallida, colisión o conflicto de versión tampoco escriben.
- A→B→A: dos cambios efectivos dan `0→1→2`. Un token emitido con revisión `0` se rechaza aunque el precio actual vuelva a valer A: la monotonía del contador detecta el viaje de ida y vuelta.
- Legacy sin campo persistido: **sin backfill obligatorio**. La condición atómica de `updateOne` usa `expectedVersion` **y** un `$or` compatible con documento ausente:

```js
{
  _id: productId,
  version: expectedVersion,
  $or: [
    { priceRevision: { $exists: false } },
    { priceRevision: { $lt: Number.MAX_SAFE_INTEGER } }
  ]
}
```

Un filtro que solo usara `$lt` excluiría los documentos antiguos. `$inc` sobre un campo ausente lo inicializa en `1` en el primer cambio efectivo. La lectura previa aplica el default `0` para calcular y publicar, sin persistirlo.

- Overflow: antes de escribir se exige `Number.isSafeInteger(actual)` **y** `Number.isSafeInteger(actual + 1)`; el filtro `$lt MAX_SAFE_INTEGER` es la segunda barrera atómica. Si no se cumple, `500 INTERNAL_ERROR` sin escrituras parciales: no es un conflicto que el cliente pueda resolver re-previando.

## 4. `revisionToken` (D2)

Token firmado y stateless, emitido solo por `POST /api/sales/preview`. Formato de tres segmentos separados por `.`:

```
<B64URL(canonicalPayloadJSON)>.<expEpochMs>.<HMAC_SHA256_HEX>
```

- `canonicalPayloadJSON`: salida de la canonicalización reutilizable (claves ordenadas, arrays en orden canónico, omisión ≠ `null`, números canónicos). No se vuelve a serializar con un `JSON.stringify` propio.
- `expEpochMs`: entero decimal en milisegundos; debe coincidir con `payload.exp`.
- Firma: HMAC-SHA256 en hexadecimal sobre `"<segmento1>.<segmento2>"`, comparada con `timingSafeEqual`.

**HMAC-SHA256 provee integridad y autenticidad condicionadas a la seguridad de la clave; NO cifra el token.** Los segmentos `B64URL` son legibles: `priceRevision`, `stockRevision` y `deficitFinal` pueden inspeccionarse dentro del payload, aunque **no** se publican como propiedades JSON independientes. La firma impide alterarlos sin detección; no los vuelve confidenciales. El token y la clave nunca se loguean (ADR-006).

Payload firmado:

| Claim | Contenido |
|---|---|
| `v` | versión del token, `1` (permite cambiar el algoritmo sin rotar el secreto) |
| `op` | `sales.preview` |
| `sub` | userId autenticado |
| `iat`, `exp` | milisegundos de emisión y vencimiento |
| `items[]` | `{ productId, quantity, unitPriceCents, priceRevision, stockRevision, deficitFinal }` — `deficitFinal = max(0, −(stockActual − quantity))` calculado en el preview con aritmética entera segura; `quantity` ya es la cantidad solicitada, por lo que no se duplica. Las dos revisiones y `deficitFinal` viajan **dentro del payload firmado**, nunca como propiedades de una respuesta JSON |
| `discount` | `{ type, value }` |
| `paymentMethod` | uno de los cuatro medios permitidos |
| `acceptsNegativeStock` | booleano derivado de la aceptación explícita; solo puede ser `true` si el preview tuvo `deficitFinal > 0` |
| `previewFingerprint` | SHA-256 del DTO de preview validado y canonicalizado, con `fingerprintVersion` explícito |

**No se firman** `stockActual`, `deficitInicial` ni `incrementoDeficit`: son información de decisión calculada por el servidor a partir del stock real y la confirmación los recalcula con la sesión. Firmar `deficitFinal` basta para vincular la aceptación sin duplicar magnitudes.

**TTL: 10 minutos** fijos (`SALES_PREVIEW_TTL_MS`), documentado en Swagger. Las revisiones ya detectan cualquier cambio real, por lo que el TTL es defensa en profundidad: 10 min cubre la revisión humana del preview y reduce la ventana de reutilización frente a 30 min sin forzar un nuevo preview en un flujo normal. No se agrega variable de entorno nueva.

**Clave y rotación:** `previewKey = HMAC_SHA256(JWT_SECRET, "sales.preview|v1")`, mismo patrón derivado que ADR-001 para CSRF. Rotar `JWT_SECRET` invalida simultáneamente sesiones y previews; consecuencia documentada. El token y la clave nunca se loguean.

**Vinculación:** usuario, lista completa de productos, cantidades, precios unitarios, ambas revisiones, el `deficitFinal` firmado por renglón, descuento, medio de pago y Bandera de negativo. **No** se vincula a la `Idempotency-Key`: el preview no recibe esa cabecera (`03:28`) y no escribe; un token válido puede usarse para más de una venta dentro del TTL, cada una con su propia clave. Decisión explícita.

**Multiproducto:** se validan todos los renglones dentro de la transacción; cualquier diferencia produce un único `409 CONFLICT` «preview obsoleto; solicite uno nuevo», sin escrituras parciales. A→B→A se detecta por `priceRevision`, nunca por comparación de valores.

## 5. Orden de validación e idempotencia (D3)

Regla invariante: **fingerprint antes que token, idempotencia antes que token**. `IdempotencyRecord` no tiene TTL (ADR-003) y es la autoridad de recuperación; el TTL solo gobierna confirmaciones nuevas.

1. **Validación sintáctica y normalización segura del body**: ObjectIds, enteros seguros, rangos, enum de pago, reglas de descuento, rechazo de productos duplicados y de campos desconocidos. Todo con el sobre de ADR-008. El token se trata aquí como string opaco, sin decodificar.
2. **Construcción del `requestFingerprint` desde el DTO validado**, sin fiarse de información no autenticada del token: `SHA-256(canonicalizeJsonValue({ fingerprintVersion: 'sales.confirm.v1', items: [{ productId, quantity }...], discount, paymentMethod, acceptsNegativeStock, revisionToken }))`. El orden canónico de `items` garantiza que el fingerprint no dependa del orden del payload. Incluir el token como valor opaco evita que un token alterado se cuele con la misma clave.
3. **Consulta de `IdempotencyRecord`** por `scope = sales.confirm:<userId>` y `key = Idempotency-Key` (misma sintaxis 1..255 `[A-Za-z0-9._:-]` de ADR-003; índice único `{ scope: 1, key: 1 }`).
4. **Replay:** si existe un resultado confirmado y el fingerprint coincide, se devuelven **exactamente** `resultStatus` y `resultBody` originales, sin validar firma, expiración, estado comercial ni stock. Cubre el caso B: reintento ya confirmado con token vencido y producto posteriormente desactivado.
5. **Fingerprint distinto** con la misma clave → `409 CONFLICT`, sin escrituras.
6. **Operación nueva:** solo aquí se validan integridad de los 3 segmentos, canonicidad del payload, HMAC en tiempo constante, `exp > now`, `v`, `op`, `sub === userId`, y que los campos del body coincidan con los firmados. Después, **dentro de la transacción**, se releen los productos con la sesión y se comparan `priceRevision`, `stockRevision`, `unitPriceCents` e `isActive`. Un token alterado nunca se acepta en una operación nueva.
7. **Confirmar en transacción** únicamente después de pasar todo lo anterior. El `IdempotencyRecord` con su resultado se escribe en esa misma transacción.

**Casos A y B, distinción obligatoria:**

| Caso | Resultado |
|---|---|
| A. Primera confirmación con token expirado | No hay registro → se valida el token → `exp <= now` → `409 CONFLICT`. Sin Sale, sin IdempotencyRecord, sin movimientos, sin `$inc`. |
| B. Reintento confirmado, misma clave y payload, token expirado | Existe registro con igual fingerprint → se devuelve el status/body originales **sin interpretar el token**. Sin nueva venta ni segunda descontación. |

**Concurrencia sobre la clave:** si otra transacción ya reclamó la clave pero su resultado aún no es visible, se aplica el patrón de ADR-003: reintento acotado y relectura en sesión nueva; si aparece el resultado confirmado se hace replay, si no, `500 INTERNAL_ERROR` con orientación a reintentar con la **misma clave**. Nunca se asume inexistencia por visibilidad diferida, nunca se reejecuta la venta y nunca se crea un segundo registro.

## 6. Cálculo monetario

Todo en centavos enteros. Las operaciones intermedias usan `BigInt`; no se usa punto flotante para importes. Se aplica el mismo algoritmo de conversión decimal exacta de ADR-035 para porcentajes; `half-up` una sola vez.

Límites validados **en cada valor, antes de persistir**, no solo al final: `unitPriceCents`, `quantity`, `subtotalCents` por ítem, subtotal total, monto de descuento y `totalCents`, todos en `0..999999999` salvo `quantity` (`1..999999999`). Un descuento elevado **no** puede compensar ni ocultar un subtotal fuera de rango: si cualquier importe intermedio excede el contrato, se rechaza con `400 VALIDATION_ERROR` aunque el total final quedara dentro del límite.

- `subtotalCents = unitPriceCents × quantity` (BigInt, verificar rango antes de convertir a Number).
- `subtotalTotalCents = Σ subtotalCents` (BigInt, verificar rango).
- `type: 'percentage'`: `value` numérico `0..100` con hasta dos decimales, `P = value × 100` derivado por manipulación decimal exacta; `amountCents = (subtotalTotalCents × P + 5000n) / 10000n` con división entera — half-up único. Decisión técnica nueva: el contrato exige descuento porcentual pero no fija rango; >100% no tiene sentido comercial y además sería rechazado por el límite siguiente.
- `type: 'fixed'`: `value` entero de centavos `0..999999999`.
- Rechazar con `400` si `amountCents > subtotalTotalCents` o si `amountCents` está fuera de rango.
- `totalCents = subtotalTotalCents − amountCents`, verificar rango y persistir como Number seguro.

Los valores calculados se recalculan siempre en servidor desde el DTO validado; nunca se confía en importes enviados por el cliente ni en los importes del token. El preview usa el mismo algoritmo para que el token y la confirmación coincidan.

## 7. Preview y confirmación

**`POST /api/sales/preview`** (sin escrituras): valida el body, exige productos existentes y activos, ordena `items` por `productId` y calcula importes. Por cada renglón publica solo datos comerciales —`productId`, `name`, `barcode`, `quantity`, `unitPriceCents`, `subtotalCents`, `stockActual`, `stockResultante`, `deficitFinal`, `deficitInicial`, `incrementoDeficit` y `requiereAceptacionNegativo`— además del `revisionToken`. `priceRevision` y `stockRevision` **no** se publican como propiedades: viajan firmadas dentro del token y se usan solo en validaciones internas. No crea `Sale`, no crea `IdempotencyRecord`, no incrementa contadores ni revisiones, no escribe stock.

**Definiciones definitivas de déficit (corrección matemática final).** Se retira el campo ambiguo `faltanteVenta` y su fórmula `max(0, cantidadSolicitada − stockActual)`: con `stockActual = -2` y `cantidadSolicitada = 1` esa fórmula da `3`, mientras el caso C exige `1`. Las magnitudes vigentes, con los **mismos nombres y fórmulas en preview, token, confirmación y escenarios**, son:

- `stockActual`: saldo disponible leído al evaluar la venta.
- `cantidadSolicitada`: unidades del renglón que se pretenden vender (`quantity`).
- `stockResultante = stockActual − cantidadSolicitada`.
- `deficitFinal = max(0, −stockResultante)`: profundidad del saldo negativo **después** de la operación.
- `deficitInicial = max(0, −stockActual)`: profundidad del saldo negativo **antes** de la operación.
- `incrementoDeficit = deficitFinal − deficitInicial`: déficit **adicional** generado por esta venta; equivale a `min(cantidadSolicitada, deficitFinal)` y satisface `0 ≤ incrementoDeficit ≤ cantidadSolicitada`.
- `requiereAceptacionNegativo = stockResultante < 0` (equivalente a `deficitFinal > 0`).

`minStock` sigue perteneciendo a la reposición (`04:21`, `01:11`) y **no** gobierna la aceptación de negativo: `max(0, minStock − stockActual)` es el déficit de reposición de 05/08 y no se publica en el preview de ventas. La aceptación explícita se exige si y solo si `requiereAceptacionNegativo`, es decir, cuando el **saldo final** es negativo, tanto si ya lo era como si es nuevo. El token firma `deficitFinal` y `acceptsNegativeStock`; en `Sale.confirmation` se persisten `deficitFinalAtPreview` e `incrementoDeficitAtPreview` como auditoría interna.

**Aritmética entera segura.** `stockActual` y `cantidadSolicitada` deben ser enteros seguros. Las restas y negaciones se calculan con `BigInt`; antes de convertir a `Number` se exige `Number.isSafeInteger` **y** que la conversión sea exacta. Si el resultado excede el rango se rechaza sin escrituras (`400 VALIDATION_ERROR` si proviene del body; `500 INTERNAL_ERROR` si el valor persistido está corrupto). Nunca se usa punto flotante ni se aplica `Math.max` sobre un número ya fuera de rango.

| Caso | stockActual | minStock | cantidadSolicitada | stockResultante | deficitFinal | deficitInicial | incrementoDeficit | requiereAceptacionNegativo |
|---|---|---|---|---|---|---|---|---|
| A | 8 | 10 | 3 | 5 | 0 | 0 | 0 | No |
| B | 2 | 0 | 5 | -3 | 3 | 0 | 3 | Sí |
| C | -2 | 5 | 1 | -3 | 3 | 2 | 1 | Sí |
| D | 10 | 10 | 10 | 0 | 0 | 0 | 0 | No |
| E | 0 | 0 | 1 | -1 | 1 | 0 | 1 | Sí |

El caso C resuelve la contradicción: el déficit final es `3`, pero el saldo ya era `-2`, por lo que la operación solo **profundiza** el negativo en `1`; aun así `requiereAceptacionNegativo` es `true` porque `stockResultante = -3 < 0`. A demuestra que un déficit de mínimo no implica negativo; D, que llegar a cero no es negativo. La regla de 05 que permite saldos negativos y movimientos compensatorios no se modifica.

**`POST /api/sales`** (confirmación): tras §5, en una sola transacción: releer productos con la sesión → validar el token contra el body y las revisiones → verificar `BusinessSettings` → obtener `saleNumber` del `Counter` → aplicar variaciones de stock con la interfaz de §8 → insertar `Sale` con snapshots → guardar `IdempotencyRecord` con el resultado. Cualquier fallo aborta todo: sin Sale, sin movimientos, sin stock modificado, sin contador avanzado y sin registro idempotente confirmado. Solo la ruta de replay (paso 4) puede devolver un resultado sin entrar a la transacción.

**Producto inactivo y preview obsoleto (D4):**

| Situación | Momento | Código |
|---|---|---|
| Producto inexistente | preview o confirmación | `404 NOT_FOUND`, detalle `items[i].productId` |
| Producto inactivo al generar preview | preview | `409 CONFLICT` «producto no habilitado para venta» |
| Producto desactivado después del preview | confirmación nueva | `409 CONFLICT` «preview obsoleto»; exige nuevo preview |
| Precio modificado, incluido A→B→A | confirmación nueva | `409 CONFLICT` por `priceRevision`/valor |
| Stock modificado por otra operación | confirmación nueva | `409 CONFLICT` por `stockRevision`, aunque el saldo siga siendo suficiente |
| `requiereAceptacionNegativo` en el preview con aceptación explícita | confirmación nueva | permitido; `stockResultante < 0` con movimiento y revisión incrementada |
| `requiereAceptacionNegativo` nuevo en la confirmación o Bandera ausente | confirmación nueva | `409 CONFLICT`, requiere nuevo preview con aceptación |
| `minStock > stockActual` pero `stockResultante ≥ 0` | preview y confirmación | venta normal sin negativo; el déficit de reposición no se publica aquí |
| `priceRevision` o `stockRevision` distintos entre preview y confirmación | confirmación nueva | `409 CONFLICT` «preview obsoleto», con independencia de `deficitFinal` o `incrementoDeficit` |
| Replay confirmado con producto desactivado | confirmación repetida | status/body originales; no se consulta estado comercial |

Sin `422`; siempre sobre ADR-008.

## 8. Interfaz interna de inventario (D7 + D8)

Extensión controlada de 05, sin tocar los endpoints manuales ni `withTransaction`.

- `StockMovement.type`: enum `['entry', 'adjustment', 'sale', 'saleCancellation']`. Tipos explícitos para que 09 pueda filtrar sin interpretar strings.
- `originRef`: `sales.confirm:<saleId>` y `sales.cancel:<saleId>`, con el ObjectId en hexadecimal. `saleNumber` queda en `reason`/auditoría.
- Un movimiento **por producto ya agregado**. Si el servicio recibe variaciones duplicadas, agrupa por `productId` y suma deltas antes de escribir: un solo `$inc` y un solo `stockRevision +1` por producto y operación. No se duplican revisiones.
- `quantityChange` firmado: negativo en confirmación (`-n`), positivo en cancelación (`+n`). `previousStock` y `newStock` son los leídos y los devueltos por `findOneAndUpdate(..., { new: true })`, con `Number.isSafeInteger` y coherencia `newStock === previousStock + delta`.
- `stockRevision`: `$inc` atómico junto con `stock`, con `timestamps: false`. Incrementan las operaciones confirmadas y las compensaciones; no incrementan replay, validaciones fallidas ni rollbacks. Misma disciplina de safe integer y compatibilidad legacy que ADR-002.
- **Sesión externa obligatoria**: `applyStockVariations({ variations, userId, originRef, movementType, session })`. Si falta `session`, error de programación (`500`). La función nunca inicia, confirma ni aborta la transacción del llamador: propaga errores para que el rollback lo haga `withTransaction`.
- **Sin `IdempotencyRecord` por producto**: el único registro es el de la venta completa. No se reutilizan `registerEntry`/`registerAdjustment` porque crearían scopes propios y un `originRef` incorrecto.
- Rollback multiproducto: si falla el producto N, se aborta la transacción completa; los `$inc` y movimientos previos se revierten por MongoDB, sin compensación manual.
- Compatibilidad: `registerEntry` y `registerAdjustment` conservan scopes, fingerprints, transacción propia y `originRef` actuales; `getStock` y `listMovements` siguen sirviendo el historial, ahora con los tipos nuevos.

Actualizaciones previstas en 05: enum en `stockMovement.model.js`, nueva función en `inventoryService.js`, OpenAPI de `StockMovement.type` y `originRef`, tests unitarios del servicio, test de modelo, test HTTP de que los movimientos aparecen en `/api/inventory/movements` y test de contrato OpenAPI.

## 9. Cancelación y concurrencia (D9)

- **Roles:** admin cancela cualquier venta; seller solo si `sellerId === req.user.id`. Venta ajena de seller → `403 FORBIDDEN`; sin sesión o revocada → `401 UNAUTHORIZED`; CSRF inválido → `403`.
- **Transición única:** `findOneAndUpdate({ _id, status: 'confirmed' }, { $set: { status: 'cancelled', cancellation: {...} } }, { session, new: true })`. Solo un competidor puede hacer `match`.
- **Doble cancelación:** si `matchedCount = 0`, se relee la venta en la misma sesión: inexistente → `404`; ya cancelada → `409 CONFLICT`, sin stock sumado. Se mantiene el comportamiento funcional aprobado.
- **Sin `Idempotency-Key` obligatoria.** El estado único de la venta es el mecanismo; no se modifica ADR-003. Se rechaza la alternativa de clave con replay `200` porque cambiaría la semántica aprobada sin autorización expresa.
- **Compensación exacta:** deltas de `Sale.items` (`+quantity` por producto), un `saleCancellation` por producto, `stockRevision +1`, todo en la misma transacción que el cambio de estado. Nunca se restaura `previousStock` histórico.
- **Dos cancelaciones concurrentes:** filtro condicional + transacción; la perdedora aborta y devuelve `409`; ambas releen dentro de la sesión.
- **WriteConflict:** `withTransaction` reintenta completo (estado, permisos y deltas). Agotado, solo un WriteConflict identificado con certeza se traduce a `409 CONFLICT`; los errores transitorios o de infraestructura conservan `500 INTERNAL_ERROR` del middleware global. No se ocultan fallos de infraestructura.
- **Error durante compensación:** se aborta; la venta queda `confirmed`, sin stock parcial; el cliente puede reintentar.
- **Commit ambiguo:** no se reejecuta. Se responde `500 INTERNAL_ERROR` con orientación a `GET /api/sales/:id` para **reconciliar** el estado. Ese GET no prueba que el commit incierto corresponda a esa solicitud particular y **no se presenta como replay exacto** de la cancelación; es solo diagnóstico. Si el estado ya es `cancelled`, un nuevo `PATCH` devuelve `409`, por lo que no hay segunda reposición. `cancellation.requestId` es opcional y solo auxilia la correlación en logs; no es un mecanismo de idempotencia.

## 10. Seguridad de campos técnicos y trazabilidad

**Contrato unificado de visibilidad de revisiones (corrección documental).** `priceRevision` y `stockRevision` son campos **técnicos**: se usan en validaciones internas, pueden formar parte del payload firmado de `revisionToken`, y **no se publican como propiedades independientes de ninguna respuesta JSON comercial**. No aparecen como propiedades públicas de `Product`, `Sale` ni `StockMovement`. El historial de inventario conserva sus campos públicos aprobados (`productId`, `type`, `quantityChange`, `previousStock`, `newStock`, `userId`, `reason`, `originRef` y timestamp) **sin revelar `stockRevision`**. El preview devuelve datos comerciales para la decisión (precio, `stockActual`, `stockResultante`, `deficitFinal`, `deficitInicial`, `incrementoDeficit` y `requiereAceptacionNegativo`) y el token; los contadores viajan solo dentro de la firma. HMAC-SHA256 autentica el payload según la clave, **pero no lo cifra**: las revisiones son legibles en Base64URL sin ser propiedades JSON públicas. Esto no altera la detección A→B→A, que sigue dependiendo de la monotonía de `priceRevision` leída internamente.

Campos ocultos en JSON/OpenAPI y rechazados como desconocidos por validadores: `Product.priceRevision`, `Product.stockRevision`, `StockMovement.stockRevision`, `Product.barcodeNormalized`, `Product.guardRevision`, `Product.pendingOrderGuardRevision`, `Category.guardRevision` y `Sale.confirmation`. Ningún endpoint comercial los edita. No se loguean tokens, cookies, contraseñas, hashes ni secretos; se reutiliza la redacción de ADR-006.

Matriz resumida fuente → SHALL → escenario → decisión → tarea → prueba: ver §12 de `tasks.md`; la tabla completa se entrega en el informe final de la ronda.

## 11. Dependencias y plan incremental (D11 + D12)

- Dependencia previa de 06: **cierre técnico local verificado de 05** (48/49, cobertura 39/1/0/0, tarea 8.6 pendiente) e integración funcional vía contratos internos de `InventoryService`. El archivado formal de 05 **no** es requisito y no se autoriza. 04 sigue abierto (127/140); su único cambio previsto es el campo técnico de §3.
- R13.2 de 05 quedó **verificado** por I5.11 el 2026-11-22: la prueba confirmó una venta, editó luego nombre, precio, barcode y configuración, y verificó que `GET /api/sales/:id` sigue idéntico; la matriz de 05 se actualizó en consecuencia.
- Los 12 requisitos, ~30 escenarios y ~65 tareas de la planificación preliminar son **referencias preliminares, no cantidades obligatorias**; la cobertura suficiente se define por la matriz de trazabilidad, no por el conteo.
- Incrementos: **I1** modelos, contadores, revisiones y utilidades puras; **I2** BusinessSettings y snapshot comercial; **I3** preview y token firmado; **I4** confirmación, transacciones e idempotencia; **I5** cancelación, concurrencia y Atlas opt-in; **I6** OpenAPI, regresión, matriz de evidencia y cierre técnico local. Cada tarea tiene resultado verificable en `tasks.md`; las 60 casillas se marcaron con base en ejecuciones reales, sin archivar 04, 05 ni 06.

## 12. Estrategia de pruebas

- **Unitarias puras:** cálculo con BigInt y half-up en medio centavo, límites, descuentos, `stockResultante`/`deficitFinal`/`deficitInicial`/`incrementoDeficit`/`requiereAceptacionNegativo` frente a déficit de reposición (casos A–E con stock positivo, cero y negativo, y conversión exacta a entero seguro), canonicalización, HMAC y expiración, orden canónico, duplicados, `priceRevision` (no-op, A→B→A, MANUAL/CALCULATED, mixto, legacy, overflow), interfaz de inventario con sesión falsa, transición de cancelación.
- **HTTP con base aislada** `minimarket_test_06_sales`, derivada de `MONGODB_URI` según ADR-023; nunca las bases de desarrollo o producción. Cobertura de 400/401/403/404/409/500, CSRF, JWT y sesión revocada.
- **Contrato OpenAPI:** rutas, esquemas, seguridad, códigos y ausencia de campos técnicos.
- **Atlas opt-in** (`SALES_ATLAS_TESTS=1`) sobre `minimarket_test_06_sales_atlas`: inicialización concurrente del `Counter` (un solo documento, `E11000` identificado y manejado), N ventas concurrentes con números únicos, carreras de idempotencia, conflicto de stock/precio, dos cancelaciones y WriteConflict. Inyección de `E11000` en el contador → abort y `500`, sin reintento transitorio ni número duplicado. Si no hay replica set o no está disponible, se reporta la limitación sin declarar aprobado.
- **Regresión:** `npm test` con concurrencia 1 ejecutada al finalizar I6; conteo exacto, duración y omisiones registrados en la ficha del módulo. Las suites Atlas opt-in se ejecutaron por separado, nunca en paralelo.
