# Diseño: Ticket térmico histórico no fiscal (58 mm)

## 1. Autoridad y alcance

Las fuentes funcionales son `reference/01-requisitos.md`, `03-contratos-api.md`, `04-datos-y-reglas.md` y `05-criterios-aceptacion.md`. Las decisiones técnicas ya aprobadas están en `reference/07-registro-de-decisiones.md` (ADR-001, ADR-005–008, ADR-016/017, D5, D13 y cierre técnico local de 06). Este documento **no las reescribe**.

`reference/specs/` no existe; no se crea ni se usa como fuente. Se trabaja con `reference/01`–`07`. La mención histórica de `422` en `reference/02-arquitectura.md` queda subordinada a ADR-008: **no se devuelve `422`**.

La ronda actual ejecuta I5: integración real de R09-S03, extracción del PDF generado, regresión, trazabilidad y cierre técnico local. I4 (frontera HTTP, errores seguros y contrato OpenAPI binario) quedó verificado y se conserva; I3 (geometría, layout y render PDF) también quedó verificado, con la corrección de capacidad de paginación ya aplicada. Se instaló `pdf-lib@1.17.1` como dependencia de producción autorizada en I3; en I5 no se instalaron paquetes nuevos. No se imprime, no se tocan 04, 05, 06, modelos, `withTransaction`, snapshots, `BusinessSettings` ni contratos comerciales. R09-S03 quedó verificado por integración real en 07; su actualización `P → V` en 06 se propone, sin editar 06 ni archivar módulos. La ronda documental inicial quedó registrada en el historial de esta propuesta.

## 2. Dependencia y reutilización

La dependencia correcta es el **cierre técnico local aprobado de `06-ventas`** (60/60, regresión 503/500/0/3 y Atlas 8/8) y la disponibilidad funcional de `Sale` y sus snapshots. **No depende del archivado de 06**; 06 permanece abierto.

Se reutilizan sin modificar:

- `Sale.items`, `discount`, `totalCents`, `paymentMethod`, `saleNumber`, `createdAt`, `status`, `businessSnapshot` y `cancellation`.
- `GET /api/sales/:id` y sus reglas: el servicio existente de consulta de ventas valida el `ObjectId`, aplica «admin cualquier venta / seller solo propias» y devuelve una proyección JSON sin `confirmation`.
- `BusinessSettings` y `getSnapshot({ session })` ya implementados en 06. 07 **no redefine** el singleton, **no crea un segundo snapshot** y **no lee la configuración vigente** al generar un ticket.

El servicio de ticket SHALL obtener la proyección a través del mismo servicio de consulta usado por `GET /api/sales/:id`. Si el mensaje del error `403` de ese servicio menciona cancelación, el adaptador de 07 puede devolver un mensaje genérico de consulta, conservando status y código `FORBIDDEN`; no se modifica 06.

## 3. Contrato HTTP

### Operación única

`GET /api/sales/:id/ticket`

- Sin body, sin query parameters y sin CSRF: es una lectura autenticada por cookie.
- Requiere sesión JWT válida y no revocada (`minimarket_session`, HTTPOnly, `jti` verificable).
- `admin`: cualquier venta; `seller`: solo ventas donde `sellerId` coincida con el usuario autenticado.
- Éxito: `200`, `Content-Type: application/pdf`, `Content-Disposition: inline; filename="<seguro>.pdf"`.
- El `filename` se deriva de `saleNumber`. Solo se acepta un valor que coincida con `^[A-Za-z0-9._-]+$`; cualquier valor inesperado usa `ticket.pdf`. No se interpolatean nombres de comercio, productos ni entradas del usuario.

### Errores

| Situación | Respuesta |
|---|---|
| Sin sesión válida, sesión revocada o usuario inactivo | `401 UNAUTHORIZED` |
| `id` con formato `ObjectId` inválido | `400 VALIDATION_ERROR` |
| `seller` consultando la venta de otro vendedor | `403 FORBIDDEN` |
| Venta inexistente | `404 NOT_FOUND` |
| Fallo inesperado de maquetación/renderizado | `500 INTERNAL_ERROR` |

Orden de evaluación: autenticación → validación de `id` → búsqueda de la venta → permiso de propiedad → generación. Los errores usan el sobre `{ error: { code, message, details: [] } }` de ADR-008, con `details` siempre arreglo y sin `stack`, mensajes crudos ni `422`. La respuesta `200` es binaria; no se envía un sobre JSON con el PDF.

### Seguridad

No se registran cookies, JWT, `jti`, contraseñas, secretos ni el contenido completo del PDF en logs. El middleware global traduce excepciones inesperadas a `500`; ningún error expone rutas del sistema, consultas, identificadores técnicos ni detalles de la librería.

## 4. Contenido comercial histórico

La función pura `buildTicketContent(saleProjection)` SHALL construir un modelo de contenido usando exclusivamente la proyección persistida de `Sale`:

| Dato | Origen |
|---|---|
| Nombre, dirección, teléfono y pie opcional | `businessSnapshot.name/address/phone/footer` |
| Número de venta | `saleNumber` |
| Fecha y hora | `createdAt` |
| Renglones | `items[].name`, `quantity`, `unitPriceCents`, `subtotalCents` |
| Subtotal de venta | suma de `items[].subtotalCents` ya persistidos |
| Descuento | `discount.type`, `discount.value` y `discount.amountCents` tal como fue congelado |
| Total | `totalCents` tal como fue congelado |
| Medio de pago | `paymentMethod` con etiqueta legible derivada del valor persistido |
| Leyenda | texto literal «Comprobante no fiscal» |

Reglas:

- No se consulta `Product`, `User` ni `BusinessSettings` vigente.
- No se recalculan precios, descuentos ni importes desde el catálogo actual. La suma del subtotal se hace sobre valores ya persistidos y SHALL coincidir con la proyección.
- No se inventan CUIT, CAE, numeración fiscal, impuestos discriminados, logo ni información de ARCA.
- No se publican `priceRevision`, `stockRevision`, `confirmation`, `requestId`, `previewFingerprint`, `deltas`, `_id`, `__v` ni `sellerId`.
- `Sale` guarda `sellerId` pero no un nombre congelado. No se consulta `User` vigente ni se inventa un nombre: **el nombre del vendedor se omite**. Si una fuente funcional futura lo exigiera, se registraría la dependencia de un snapshot nuevo sin modificar 06 en esta ronda.
- Los importes se formatean en ARS con dos decimales desde centavos enteros, sin conversión de punto flotante intermedia.
- **Historicidad e integridad (corrección de I2):** se validan los invariantes de 06 sobre los importes persistidos — enteros seguros dentro de rango, `cantidad × unitPriceCents = subtotalCents`, suma de subtotales dentro del límite, descuento coherente con subtotal/total y `total = subtotal − descuento`—. No se recalcula ni reemplaza ningún importe histórico: si los datos son inconsistentes, la generación se rechaza antes del render con `TicketDataIntegrityError` (`500`, código `TICKET_DATA_INTEGRITY_ERROR`), distinto de un `400 VALIDATION_ERROR` por campos de entrada mal formados.
- **Presentación de fecha (corrección de I2):** el instante persistido (`createdAt`, `cancellation.at`) se conserva tal cual. La fecha visible se deriva con `Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hourCycle: 'h23' })` y formato `DD/MM/AAAA HH:mm:ss`; no depende de `TZ`, no usa `Date.now()` y se expone en `dateTimeText`/`atText` junto al campo `timeZone`.

Mismo `Sale` SHALL producir el mismo contenido comercial. No se exige determinismo byte a byte de metadata o compresión; la única excepción admitida al contenido es la información de cancelación añadida con posterioridad.

## 5. Cancelaciones

`status === 'cancelled'` NO cambia el status HTTP: se devuelve `200 application/pdf`.

El contenido SHALL incluir de forma visible «CANCELADA» y, cuando estén presentes, `cancellation.reason` y `cancellation.at`. No se muestran `cancellation.userId`, `deltas` ni `requestId`.

Productos, cantidades, precios, descuento y total se conservan exactamente como en la venta original: sin signos invertidos, sin reposición de stock, sin nueva cancelación y sin recálculo. El ticket no es una operación de inventario y no participa en idempotencia ni transacciones de escritura.

## 6. Arquitectura de generación PDF

Componentes previstos:

1. **Servicio de lectura**: reutiliza la consulta de ventas de 06 y entrega una proyección inmutable.
2. **`buildTicketContent`**: función pura, sin Express, Mongoose ni librería PDF. Produce datos comerciales y un array de líneas lógicas con su estilo (`header`, `body`, `amount`, `footer`, `cancelled`).
3. **`buildTicketLayout(content, geometry)`**: función pura que mide texto, aplica envolvente, calcula altura y decide páginas. No escribe archivos.
4. **`renderPdf(layout, metadataPolicy)`**: adaptador PDF. `pdf-lib` es la candidata principal por ser JavaScript puro, trabajar con buffers en memoria y permitir tamaños de página personalizados. Alternativas evaluadas: `pdfkit` (viable), `jsPDF` (más orientado a navegador) y `Puppeteer` (pesado e innecesario).
5. **Controlador/ruta**: delgados; traducen la proyección a buffer y fijan cabeceras HTTP.

Generación **bajo demanda**, sin guardar el binario en MongoDB, disco ni caché persistente. No se agrega persistencia de tickets. La petición no abre transacción de escritura.

## 7. Geometría para Global TP-POS58-USB

Hardware: **Global TP-POS58-USB THERMAL PRINTER**, térmica directa, USB, rollo de 58 mm, cliente Windows.

### Conversión explícita

- `1 pulgada = 25.4 mm = 72 pt`.
- `1 mm = 72 / 25.4 pt ≈ 2.834645669 pt`.
- `58 mm ≈ 164.4094 pt` de ancho físico de página.

### Parámetros iniciales provisionales

| Parámetro | Valor inicial | Estado |
|---|---|---|
| Ancho de página | `58 mm` (`164.4094 pt`) | Requisito confirmado |
| Altura de página | dinámica, calculada desde contenido + pie + padding | Requisito confirmado |
| Margen lateral | `3 mm` por lado (`8.5039 pt`) | Provisional, a validar físicamente |
| Ancho útil | `52 mm` (`147.4016 pt`), siempre `<= 58 mm` | Provisional, a validar físicamente |
| Cuerpo | `7 pt`, interlineado `9 pt` | Provisional |
| Secundario/pie | `6.5 pt` | Provisional |
| Color | monocromo, negro sobre blanco, alto contraste | Confirmado |
| Separadores | líneas delgadas, sin grises que se pierdan en térmica | Provisional |

El ancho imprimible efectivo **no se asume igual a 58 mm**; se mide en la prueba física. Los parámetros son configurables en el adaptador de maquetación, sin introducir variables de entorno nuevas en esta ronda.

### Reglas de maquetación

- Sin A4, sin plantillas de papel definido y sin escalado automático como solución. El controlador Windows debe configurarse en 58 mm y sin ajustar a página; se verifica en la prueba física.
- Importes alineados a la derecha en una columna calculada desde el ancho útil; cantidades y descripciones a la izquierda.
- Nombres largos se dividen en varias líneas con medida real de texto, por palabras y, si una palabra excede el ancho, por límites de grafema. **No hay truncamiento silencioso**. Si un límite defensivo impidiera emitir el texto completo, la operación falla con `500 INTERNAL_ERROR` y nada se persiste.
- Soporte requerido: acentos, `ñ` y símbolos monetarios frecuentes del español. Con las fuentes base de `pdf-lib` se usa Helvetica/WinAnsi cuando cubra los caracteres; cualquier glifo no cubierto exige fuente embebida o mapa explícito validado, nunca reemplazo invisible.
- El pie conserva espacio suficiente: separador, leyenda «Comprobante no fiscal», `footer` opcional y espacio final antes del borde.
- No se colocan elementos en márgenes ni en el borde inferior; se deja padding inferior configurable.
- Longitud de texto y número de páginas: no se fija un tope comercial arbitrario. La altura se calcula desde el contenido; si supera una altura máxima de seguridad configurable, se fragmenta en páginas del mismo ancho, con encabezado de continuación y pie solo en la última. El tope defensivo se documenta al implementarlo y nunca causa recorte ni pérdida de líneas.

**Valores implementados en I3:** `mmToPt = 72/25.4`, ancho `58 mm ≈ 164.4094 pt`, margen `3 mm ≈ 8.5039 pt`, útil `52 mm ≈ 147.4016 pt`, cuerpo `7 pt`, interlineado `9 pt`, pie `6.5 pt`, relleno superior/inferior `2 mm`, separador `0.4 pt`, altura máxima de seguridad `200 mm`. Todo es configurable vía `createTicketGeometry(overrides)` sin variables de entorno. El envolvente usa `StandardFontEmbedder` de `pdf-lib` (Helvetica/Helvetica-Bold) para medir con la misma fuente que se renderiza, divide por palabras y, si hace falta, por grafemas (`Intl.Segmenter`), y conserva todos los caracteres. La paginación agrega un encabezado «Continuación - <número>» desde la segunda y emite el pie solo en la última; calcula la altura real de cada página. Durante I4 se corrigió el cálculo de capacidad: el pie y la continuación se reservan solo en las páginas donde realmente se emiten, no en todas. La corrección no cambió tipografía, geometría ni altura de seguridad: con el fixture de 20 renglones y pie extenso, a 60 mm se pasó de 6 a 4 páginas y a 40 mm de 17 a 6, sin pérdida de líneas ni desbordes. Ningún límite defensivo recorta texto: un glifo no cubierto o una línea imposible de envolver falla con `500 INTERNAL_ERROR`.

## 8. Flujo de impresión y límites de hardware

`Backend Express` → `GET /api/sales/:id/ticket` → `cliente Windows` → `visor/diálogo de impresión` → `controlador instalado` → `Global TP-POS58-USB por USB`.

- El servidor **no tiene acceso a la impresora local** y no envía comandos USB.
- La aceptación de generación PDF SHALL poder probarse sin impresora conectada.
- Quedan fuera de alcance la impresión directa/silenciosa, ESC/POS, corte automático, Bluetooth y cajón de dinero. No se afirma que la unidad los admita sin comprobarlo específicamente.
- La validación física diferida comprobará: papel 58 mm configurado en Windows, ausencia de escalado, márgenes reales, legibilidad, ancho efectivo, corte o separación si corresponde, nombres largos, total y descuento completos, ticket de un producto, multiproducto, cancelado y largo.
- Sin esa prueba real no se declara compatibilidad física demostrada.

## 9. Metadata y errores de renderizado

- Metadata estable y mínima: título derivado del número de venta, productor de la aplicación y sin fechas de creación volátiles cuando la librería lo permita.
- No se incluyen nombres de usuario, rutas, hostname ni valores de entorno en metadata.
- Un error de renderizado se traduce a `500 INTERNAL_ERROR`. Como la generación es pura y en memoria, no existe estado parcial persistente que compensar.
- **Metadata implementada:** `title = "Ticket <saleNumber>"`, `creator`/`producer = "MiniMarket API"`, subject «Comprobante no fiscal», autor y keywords vacíos. Se eliminan `CreationDate`/`ModDate` del diccionario Info para evitar reloj volátil; no se lee `process.env`, rutas ni nombres de usuario.
- **Técnica de extracción en pruebas:** sin dependencia adicional. Se carga el PDF con `PDFDocument.load(bytes, { updateMetadata: false })`, se obtienen los streams con `page.node.Contents()`, se decodifican con `decodePDFRawStream` y se convierten los strings hexadecimales `Tj` con `TextDecoder('windows-1252')`. Eso permite verificar ancho, posiciones, alineación, acentos y texto completo sin modificar la metadata al leer.

## 10. Incrementos

| Incremento | Contenido | Verificación |
|---|---|---|
| I1 — Formalización documental | proposal, design, tasks, delta, ficha y registro de decisiones | Validaciones OpenSpec y `git diff --check` |
| I2 — Contenido comercial puro | `buildTicketContent`, formato de centavos, cancelación, envolvente y tests unitarios | Sin Express, sin DB y sin PDF |
| I3 — Maquetación y render 58 mm | geometría, layout, `renderPdf` con `pdf-lib`, límites y tests unitarios de buffer | Firma `%PDF`, dimensiones y líneas |
| I4 — HTTP y contrato | controlador, ruta, OpenAPI binario, errores y tests HTTP | 200/400/401/403/404/500, sin CSRF; implementado y verificado el 2026-11-22 |
| I5 — Integración y cierre | R09-S03, regresión, evidencia, checklist físico y cierre técnico local | Integración y regresión ejecutadas; checklist físico pendiente de hardware real |

No se fijan cifras arbitrarias de tareas o escenarios; el delta define los escenarios verificables y las tareas se marcan solo con evidencia.

## 11. Matriz de trazabilidad

| Requisito | Diseño | Escenarios | Incremento | Prueba prevista |
|---|---|---|---|---|
| R15 datos históricos | §2, §4 | R15-S01…S05 | I2 | Unitarias de contenido y snapshot |
| R16 endpoint/permisos | §3 | R16-S01…S08 | I4 | HTTP con base aislada |
| R17 PDF 58 mm y texto | §7, §9 | R17-S01…S07 | I3 | Unitarias de geometría y buffer |
| R18 cancelaciones | §5 | R18-S01…S03 | I2/I4 | Contenido + HTTP |
| R19 contrato/no escrituras | §3, §6, §9, §10 | R19-S01…S05 | I4/I5 | OpenAPI, conteos de BD, R09-S03 |
| R20 impresión Global | §7, §8 | R20-S01…S05 | I5 | Checklist físico Windows/USB |

Estado de I5: R19-S04 quedó verificado con `tests/integration/ticketHistory.test.js` sobre MongoDB aislado; R20-S03/S04 siguen diferidos hasta ejecutar el checklist con la impresora real. No se fijan cifras arbitrarias de tareas o escenarios; el delta define los escenarios verificables y las tareas se marcan solo con evidencia.

## 12. Hipótesis y decisiones pendientes no bloqueantes

- Ancho útil, márgenes y fuente reales de la TP-POS58-USB: siguen pendientes de la prueba física; los valores de I3 son provisionales.
- Formato literal de fecha/hora y etiquetas de `paymentMethod`: resueltos en I2/I3 (hora de Argentina, `DD/MM/AAAA HH:mm:ss`; etiquetas legibles), sin cambiar valores persistidos.
- Técnica concreta de extracción de texto en pruebas y altura máxima de seguridad: resueltos en I3 (streams decodificados sin dependencias y `200 mm` configurable) y aplicados en I5 al PDF generado por el flujo real de venta.
- Comportamiento del controlador Windows ante páginas altas y corte del rollo: sigue pendiente de la prueba física.

Ninguna de estas hipótesis autoriza a declarar compatibilidad, escribir código, instalar dependencias ni marcar R09-S03 como verificado.
