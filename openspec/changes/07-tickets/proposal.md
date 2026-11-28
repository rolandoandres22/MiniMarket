# Propuesta: Ticket térmico histórico no fiscal (58 mm)

## Por qué

`reference/01-requisitos.md` exige un PDF térmico no fiscal con datos de la venta y del comercio **congelados al confirmar**. `06-ventas` ya dejó disponibles `Sale`, sus snapshots y `GET /api/sales/:id`, pero el endpoint de ticket todavía no existe y R09-S03 sigue pendiente de integración.

Esta propuesta formaliza esa integración para la impresora real conocida: **Global TP-POS58-USB THERMAL PRINTER**, térmica directa, USB, papel de 58 mm, operada desde un cliente Windows.

## Clasificación de fuentes

| Categoría | Contenido |
|---|---|
| Requisito funcional original | `reference/01:14`, `03:32,43-44`, `04:10,23`, `05:13`; roles y permisos de `reference/01`; leyenda no fiscal y ausencia de ARCA. |
| Decisión ya aprobada | D5/D13 (`BusinessSettings` y snapshot copiado en 06), ADR-008 (sobre de errores, sin `422`), ADR-001/016/017 (cookie JWT, CSRF en mutaciones, sesiones revocables) y cierre técnico local de 06 sin archivado. |
| Decisión nueva aprobada en este prompt | Endpoint único de ticket; admin cualquier venta y seller solo propias; cancelada visible con `200`; `pdf-lib` como candidata principal; PDF bajo demanda en memoria; 58 mm físicos; impresora Global TP-POS58-USB; sin comunicación USB desde Node.js; vendedor omitido; sin determinismo byte a byte. |
| Hipótesis pendiente de prueba física | Ancho útil real, márgenes efectivos, fuente legible, renderizado de acentos y símbolos, corte/separación, diálogo del controlador Windows y comportamiento ante tickets largos. |
| Dependencia futura | Instalación de la librería PDF, técnica de extracción de texto para pruebas y validación física con la unidad indicada. |

La ruta `reference/specs/` citada en documentación previa **no existe**. La autoridad son los archivos realmente presentes `reference/01`–`07`; la discrepancia se registra en el registro de decisiones.

## Qué cambia

- Reemplazar la dependencia «06 archivado» por **cierre técnico local aprobado de 06 y disponibilidad funcional de `Sale`/snapshots**. 06 no se archiva.
- Definir un único endpoint nuevo: `GET /api/sales/:id/ticket`, con JWT válido, permisos admin/seller, sin CSRF, errores JSON ADR-008 y éxito `200 application/pdf`.
- Definir el contenido del comprobante usando exclusivamente `Sale.items`, `discount`, `totalCents`, `paymentMethod`, `saleNumber`, `createdAt`, `status`, `businessSnapshot` y `cancellation`.
- Definir el PDF para **58 mm físicos**, altura dinámica, ancho útil configurable, monocromo, texto envolvente y paginación segura; sin A4 ni escalado automático.
- Definir la generación bajo demanda, en memoria, con contenido comercial puro separado del adaptador de renderizado; `pdf-lib` es la candidata principal.
- Definir una venta cancelada como ticket histórico `200` con «CANCELADA» y motivo/fecha ya persistidos, sin inversión ni recálculo.
- Definir el flujo de impresión **backend → GET del PDF → cliente Windows → visor/diálogo → controlador → Global TP-POS58-USB por USB**, dejando la impresión silenciosa y el acceso USB desde Node.js fuera de alcance.
- Formalizar la prueba de integración R09-S03 de 06, que permanecerá sin marcar como verificada hasta ejecutarla.
- Ampliar el delta OpenSpec con requisitos R15–R20, escenarios positivos/negativos, matriz de trazabilidad e incrementos pequeños.

## Impacto

- Capacidad OpenSpec: `tickets-comercio`.
- No se crea un segundo snapshot, no se redefinen `BusinessSettings`, no se modifica `Sale`, servicios de 06, `withTransaction`, código, tests ni `package.json`.
- No se instala `pdf-lib`, no se generan PDF, no se imprime y no se modifica README ni OpenAPI en esta ronda documental.
- No se archiva ningún change; no se inicia `08-pedidos`.

## Fuera de alcance

- `POST` de tickets, listados, persistencia del binario, reenvío a impresora y endpoints adicionales.
- ESC/POS, corte automático, Bluetooth, cajón de dinero, impresión sin diálogo o acceso directo a USB desde el servidor.
- CUIT, CAE, numeración fiscal, impuestos discriminados, logo, ARCA, datos internos de auditoría o nombre de vendedor vigente.
