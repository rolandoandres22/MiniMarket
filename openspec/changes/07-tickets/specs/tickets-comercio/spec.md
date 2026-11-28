## ADDED Requirements

### Requirement: R15 — Contenido histórico del ticket desde `Sale`
El sistema SHALL construir el contenido del comprobante exclusivamente desde la proyección persistida de `Sale`, reutilizando los snapshots de `06-ventas`. El sistema SHALL NOT consultar `Product`, `User` ni `BusinessSettings` vigente, SHALL NOT recalcular importes con precios actuales y SHALL NOT crear un segundo snapshot. El mismo `Sale` SHALL producir el mismo contenido comercial, salvo información de cancelación añadida después; no se exige determinismo byte a byte del PDF.

#### Scenario: R15-S01 — renglones y totales congelados
- **GIVEN** una venta confirmada con `items`, `discount`, `totalCents` y `paymentMethod` persistidos
- **WHEN** se construye el contenido del ticket
- **THEN** cada renglón muestra `name`, `quantity`, `unitPriceCents` y `subtotalCents` de `Sale`, el subtotal de venta es la suma de esos `subtotalCents` ya persistidos, y el descuento y total son los valores congelados, sin consultar catálogo

#### Scenario: R15-S02 — datos del comercio congelados
- **GIVEN** un `businessSnapshot` con nombre, dirección, teléfono y pie opcional
- **WHEN** se construye el ticket después de un cambio en la configuración vigente
- **THEN** el comprobante muestra exactamente los campos del snapshot de esa venta y nunca los valores actuales de `BusinessSettings`

#### Scenario: R15-S03 — número y fecha históricos
- **GIVEN** una venta con `saleNumber` y `createdAt` persistidos
- **WHEN** se genera el ticket
- **THEN** ambos se muestran derivados de `Sale`, sin consultar contadores ni reloj actual para sustituirlos

#### Scenario: R15-S04 — vendedor omitido
- **GIVEN** una venta con `sellerId` pero sin nombre de vendedor congelado
- **WHEN** se construye el contenido
- **THEN** no se consulta `User` vigente, no se inventa un nombre y el PDF omite el nombre del vendedor

#### Scenario: R15-S05 — reutilización sin duplicación
- **GIVEN** el servicio de consulta ya implementado para `GET /api/sales/:id`
- **WHEN** 07 obtiene los datos del ticket
- **THEN** reutiliza esa proyección y sus reglas de autorización, sin redefinir `BusinessSettings`, sin crear otro snapshot, sin modificar `Sale` ni servicios de 06 y sin escribir en MongoDB

### Requirement: R16 — Endpoint autenticado `GET /api/sales/:id/ticket`
El sistema SHALL exponer únicamente `GET /api/sales/:id/ticket`. La operación SHALL exigir una sesión JWT válida y no revocada, SHALL permitir a `admin` consultar cualquier venta y a `seller` solo sus propias ventas, y SHALL estar exenta de CSRF por ser una lectura. El éxito SHALL devolver `200 application/pdf` con `Content-Disposition: inline` y un filename seguro derivado de `saleNumber`; los errores SHALL usar el sobre JSON de ADR-008, sin `422`.

#### Scenario: R16-S01 — administrador consulta cualquier ticket
- **GIVEN** un administrador autenticado y una venta de cualquier vendedor
- **WHEN** solicita `GET /api/sales/:id/ticket`
- **THEN** responde `200` con `Content-Type: application/pdf` y un buffer con firma `%PDF`

#### Scenario: R16-S02 — seller consulta ticket propio
- **GIVEN** un seller autenticado cuyo `sellerId` coincide con la venta
- **WHEN** solicita el ticket
- **THEN** responde `200 application/pdf` sin exigir cabecera CSRF

#### Scenario: R16-S03 — seller consulta ticket ajeno
- **GIVEN** un seller autenticado y una venta con otro `sellerId`
- **WHEN** solicita el ticket
- **THEN** responde `403 FORBIDDEN` con sobre ADR-008 y sin contenido PDF

#### Scenario: R16-S04 — sesión ausente o revocada
- **GIVEN** una petición sin cookie válida, con JWT alterado o con `jti` revocado
- **WHEN** intenta descargar el ticket
- **THEN** responde `401 UNAUTHORIZED` antes de buscar la venta o generar el PDF

#### Scenario: R16-S05 — venta inexistente
- **GIVEN** un `ObjectId` válido que no corresponde a ninguna venta
- **WHEN** un usuario autorizado solicita el ticket
- **THEN** responde `404 NOT_FOUND` con sobre ADR-008

#### Scenario: R16-S06 — identificador inválido
- **GIVEN** un parámetro `id` que no es un `ObjectId` válido
- **WHEN** un usuario autenticado solicita el ticket
- **THEN** responde `400 VALIDATION_ERROR` con `details` por `saleId`, sin `422` y sin iniciar renderizado

#### Scenario: R16-S07 — filename seguro
- **GIVEN** un `saleNumber` con formato esperado y otro inesperado con caracteres no seguros
- **WHEN** se construye `Content-Disposition`
- **THEN** el primero produce `inline; filename="S-....pdf"` derivado de `saleNumber` y el segundo usa un nombre genérico seguro, sin interpolación de campos de comercio, producto ni entrada del usuario

#### Scenario: R16-S08 — error inesperado de generación
- **GIVEN** una venta válida y un fallo simulado en el adaptador de renderizado
- **WHEN** se procesa la solicitud
- **THEN** responde `500 INTERNAL_ERROR` con sobre ADR-008, sin `stack`, sin mensaje crudo de la librería y sin exponer secretos

### Requirement: R17 — PDF térmico monocromo de 58 mm
El sistema SHALL generar el PDF bajo demanda, en memoria, con ancho físico de página de `58 mm` (`≈164.4094 pt`), altura dinámica, márgenes configurables y ancho útil configurable menor o igual que el ancho físico. El diseño SHALL ser monocromo de alto contraste, SHALL admitir acentos, `ñ` y símbolos monetarios, SHALL envolver nombres largos sin truncamiento silencioso y SHALL reservar espacio para el pie. El sistema SHALL NOT usar A4 ni escalado automático como solución de diseño.

#### Scenario: R17-S01 — conversión y ancho físico
- **GIVEN** la conversión `1 mm = 72/25.4 pt ≈ 2.834645669 pt`
- **WHEN** se crea la página
- **THEN** su ancho es `58 mm ≈ 164.4094 pt`, nunca un ancho A4, y el ancho útil configurado es menor o igual que ese valor

#### Scenario: R17-S02 — altura dinámica
- **GIVEN** tickets con distinta cantidad de renglones y líneas de texto
- **WHEN** se calcula la maquetación
- **THEN** la altura de página se deriva del contenido, el separador, el pie y el padding, sin recortar líneas ni dejar el texto pegado al borde

#### Scenario: R17-S03 — márgenes y ancho útil provisionales
- **GIVEN** los valores iniciales de `3 mm` de margen lateral y `52 mm` de ancho útil, clasificados como provisionales
- **WHEN** se configura la maquetación
- **THEN** los parámetros son modificables, se valida `anchoUtil <= 58 mm` y no se afirma que el ancho imprimible efectivo de la TP-POS58-USB sea 58 mm

#### Scenario: R17-S04 — alineación y legibilidad
- **GIVEN** cantidades, descripciones e importes con distinta longitud
- **WHEN** se maqueta cada renglón
- **THEN** descripción y cantidad quedan a la izquierda, importes a la derecha sobre el ancho útil, y se usa texto monocromo de alto contraste con tipografía legible en impresión térmica

#### Scenario: R17-S05 — nombres largos sin pérdida
- **GIVEN** un producto con un nombre extenso y una palabra individual más ancha que el ancho útil
- **WHEN** se genera el ticket
- **THEN** el nombre se divide en varias líneas por palabras y, cuando hace falta, por grafemas, sin truncamiento silencioso ni desbordamiento del margen

#### Scenario: R17-S06 — caracteres del español y pie completo
- **GIVEN** texto con acentos, `ñ`, símbolo monetario y un `footer` opcional
- **WHEN** se renderiza
- **THEN** los caracteres se representan con una fuente que los cubre o con un mapa validado, sin sustituciones invisibles, y el pie conserva espacio para la leyenda, el footer y el final del ticket

#### Scenario: R17-S07 — tickets extensos
- **GIVEN** una venta con suficientes renglones para superar la altura máxima de seguridad configurable
- **WHEN** se maqueta
- **THEN** se generan páginas del mismo ancho con encabezado de continuación y pie en la última, sin A4, sin escalado y sin perder líneas; si un límite defensivo impidiera emitir el contenido completo, la operación falla con `500 INTERNAL_ERROR` y sin escrituras

### Requirement: R18 — Ticket de venta cancelada
El sistema SHALL devolver `200 application/pdf` para una venta cancelada y SHALL conservar su ticket histórico con la leyenda visible «CANCELADA». El sistema SHALL mostrar el motivo y la fecha ya persistidos en `Sale.cancellation` cuando existan, sin exponer auditoría técnica, sin invertir importes y sin recalcularlos.

#### Scenario: R18-S01 — cancelada visible con valores originales
- **GIVEN** una venta con `status: 'cancelled'`
- **WHEN** se solicita su ticket
- **THEN** responde `200` y el PDF contiene «CANCELADA» junto con productos, cantidades, precios, descuento y total originales, sin signos invertidos ni recálculo

#### Scenario: R18-S02 — motivo y fecha históricos
- **GIVEN** `cancellation.reason` y `cancellation.at` persistidos
- **WHEN** se construye el contenido
- **THEN** ambos se muestran desde `Sale`, sin consultar datos vigentes ni modificar la cancelación

#### Scenario: R18-S03 — sin efectos de cancelación ni inventario
- **GIVEN** una venta cancelada y una solicitud de ticket
- **WHEN** se genera el PDF
- **THEN** no se crea otra cancelación, no se repone stock, no se crean `StockMovement` y no se modifica `Sale`

### Requirement: R19 — Contrato documentado, errores uniformes y ausencia de escrituras
El sistema SHALL documentar la operación de ticket en OpenAPI como respuesta binaria, SHALL distinguir claramente esa respuesta `200` de los errores JSON ADR-008 y SHALL garantizar que la generación no escriba en `Sale`, `Product`, `StockMovement`, `Counter` ni `IdempotencyRecord`. El sistema SHALL cerrar R09-S03 de `06-ventas` mediante una prueba de integración real antes de marcarlo verificado.

#### Scenario: R19-S01 — OpenAPI binario
- **GIVEN** el documento OpenAPI actualizado durante la implementación
- **WHEN** se valida el contrato
- **THEN** `GET /api/sales/:id/ticket` declara seguridad, `200` con `content: application/pdf` y `type: string, format: binary`, `Content-Disposition`, y respuestas 400/401/403/404/500 con el esquema de error ADR-008, sin `422`

#### Scenario: R19-S02 — contenido tipo y cabeceras
- **GIVEN** una venta válida
- **WHEN** se recibe la respuesta exitosa
- **THEN** `Content-Type` es `application/pdf`, `Content-Disposition` es `inline` con filename seguro y el cuerpo comienza con `%PDF`, sin sobre JSON en esa respuesta

#### Scenario: R19-S03 — cero escrituras
- **GIVEN** conteos y versiones iniciales de `Sale`, `Product`, `StockMovement`, `Counter` e `IdempotencyRecord`
- **WHEN** se generan uno o varios tickets
- **THEN** todos permanecen idénticos y no se crean movimientos, registros de idempotencia ni incrementos de contador o revisión

#### Scenario: R19-S04 — R09-S03 con datos vigentes modificados
- **GIVEN** una venta confirmada cuyo snapshots se capturan, seguida de cambios de nombre, precio y barcode del producto y de `BusinessSettings`
- **WHEN** se solicita y extrae el contenido comercial del ticket
- **THEN** coincide con la proyección de `Sale` y con los snapshots capturados, no con el catálogo ni la configuración vigentes, y no existen escrituras en las colecciones indicadas

#### Scenario: R19-S05 — evidencia y regresión
- **GIVEN** la implementación completada de los incrementos I2 a I4
- **WHEN** se ejecutan pruebas unitarias, HTTP, de integración PDF y la regresión disponible
- **THEN** se registran comandos, resultados y limitaciones reales en la ficha; R09-S03 solo se marca verificado después de una ejecución satisfactoria

### Requirement: R20 — Impresión física diferida en Global TP-POS58-USB
El sistema SHALL separar la generación del PDF de la impresión física. El flujo previsto SHALL ser backend Express → `GET` del PDF → cliente Windows → visor/diálogo de impresión → controlador instalado → Global TP-POS58-USB THERMAL PRINTER por USB. El diseño SHALL NOT asumir acceso USB desde Node.js, ESC/POS, corte automático, Bluetooth, cajón de dinero ni impresión silenciosa, y SHALL NOT declarar compatibilidad física demostrada sin una prueba real con ese modelo.

#### Scenario: R20-S01 — hardware expresamente contemplado
- **GIVEN** el delta de especificación y las pruebas físicas futuras
- **WHEN** se revisa la documentación de 07
- **THEN** aparece expresamente Global TP-POS58-USB THERMAL PRINTER, térmica directa, USB, papel de 58 mm y cliente Windows, sin atribuirle capacidades no verificadas

#### Scenario: R20-S02 — servidor sin impresora
- **GIVEN** una instancia del backend desplegada sin impresora local
- **WHEN** se solicita el PDF
- **THEN** la generación se acepta sin conexión USB, sin comandos de impresora y sin depender de controladores Windows

#### Scenario: R20-S03 — configuración del cliente Windows
- **GIVEN** un cliente Windows con el controlador de la TP-POS58-USB instalado
- **WHEN** se abra el PDF en el visor y se envíe a imprimir
- **THEN** la validación física comprobará papel de 58 mm, ausencia de escalado involuntario, márgenes reales, legibilidad de fuentes, ancho efectivo y corte o separación si corresponde

#### Scenario: R20-S04 — casos de impresión física
- **GIVEN** la impresora real conectada por USB
- **WHEN** se ejecute el checklist físico
- **THEN** se verifiquen nombres largos, total y descuento completos, ticket de un producto, multiproducto, cancelado y largo, registrando resultados y limitaciones

#### Scenario: R20-S05 — compatibilidad no declarada
- **GIVEN** únicamente la generación correcta del PDF en memoria
- **WHEN** aún no se haya realizado la prueba física con la TP-POS58-USB
- **THEN** la documentación no afirma compatibilidad demostrada, no marca R20-S03/S04 como ejecutados y mantiene la impresión silenciosa fuera de alcance
