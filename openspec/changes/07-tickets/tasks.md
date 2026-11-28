# Tareas: Ticket térmico histórico no fiscal (58 mm)

> Solo se marcan tareas con evidencia real. La formalización documental no implica implementación, generación de PDF ni impresión.

## I1 — Formalización documental (ronda actual)

- [x] Corregir `proposal.md`: dependencia del cierre técnico local de 06, sin archivado; hardware Global TP-POS58-USB y alcance documental.
- [x] Reescribir `design.md`: contrato HTTP, contenido histórico, cancelaciones, arquitectura PDF, geometría 58 mm, flujo Windows/USB, errores e incrementos.
- [x] Ampliar `specs/tickets-comercio/spec.md` con R15–R20, escenarios positivos/negativos y matriz de trazabilidad en el diseño.
- [x] Reescribir este `tasks.md` con incrementos pequeños y verificables, sin cifras arbitrarias.
- [x] Actualizar `modules/07-tickets.md` con estado formalizado, tareas pendientes y registro de evidencia documental.
- [x] Añadir en `reference/07-registro-de-decisiones.md` una nota nueva de decisiones de 07, sin reescribir ADR anteriores.
- [x] Ejecutar `openspec validate 07-tickets --strict`, `openspec validate --specs`, `openspec instructions apply --change 07-tickets --json`, `openspec list`, `git diff --check` y `git status`; registrar resultados reales.

## I2 — Contenido comercial puro

- [x] Definir `buildTicketContent(saleProjection)` sin Express, Mongoose ni librería PDF.
- [x] Formatear centavos ARS a dos decimales y calcular el subtotal de venta desde `items[].subtotalCents` persistidos.
- [x] Construir las líneas de comercio, número, fecha, ítems, descuento, total, pago y leyenda «Comprobante no fiscal».
- [x] Omitir vendedor, campos técnicos y datos fiscales/ARCA; conservar el comportamiento de `getById` sin escribir en 06.
- [x] Aplicar la regla de cancelación: «CANCELADA», motivo y fecha, valores originales sin inversión.
- [x] Implementar envolvente de nombres largos y validación de caracteres sin truncamiento silencioso.
- [x] Pruebas unitarias: fixture de `Sale`, mismo contenido para el mismo snapshot, cancelación, ausencia de claves prohibidas y envolvente.

## I3 — Maquetación y render PDF de 58 mm

- [x] Definir conversiones `mm → pt` y parámetros provisionales de margen, ancho útil, fuente e interlineado.
- [x] Implementar `buildTicketLayout(content, geometry)` con altura dinámica, alineación de importes y separadores monocromos.
- [x] Implementar el adaptador `renderPdf` con `pdf-lib` **después de instalar la dependencia en su incremento**, sin persistencia del buffer.
- [x] Definir metadata estable y sin datos sensibles.
- [x] Aplicar paginación de mismo ancho con continuación y pie final; sin A4 ni escalado.
- [x] Verificar firma `%PDF`, dimensiones, ancho útil, líneas completas y caracteres del español en pruebas unitarias de PDF.

## I4 — HTTP, controlador y contrato

- [x] Agregar la ruta `GET /api/sales/:id/ticket` conservando autenticación y roles de ventas, sin CSRF.
- [x] Crear el controlador delgado que obtiene la proyección mediante el servicio de consulta existente de 06 y fija `Content-Type` y `Content-Disposition` seguro.
- [x] Traducir errores a 400/401/403/404/500 con sobre ADR-008; sin `422`, sin secretos ni stack.
- [x] Actualizar OpenAPI con la respuesta binaria y los errores (pendiente de autorización de implementación).
- [x] Pruebas HTTP: admin, seller propio, seller ajeno, sesión revocada, id inválido, venta inexistente, cancelada, fallo de render y ausencia de CSRF.

## I5 — Integración, evidencia e impresión física diferida

- [x] Ejecutar la secuencia R09-S03 y verificar cero escrituras en `Sale`, `Product`, `StockMovement`, `Counter` e `IdempotencyRecord`.
- [x] Marcar R09-S03 como verificado solo si la prueba real pasa. La evidencia quedó registrada en 07; la actualización `P → V` en 06 se propone, no se ejecuta sin autorización separada.
- [x] Seleccionar e implementar la técnica de extracción de texto que permita comparar el contenido con `Sale`, no con datos vigentes.
- [x] Ejecutar regresión disponible y Atlas opt-in si corresponde; registrar comandos, resultados y limitaciones. No existe suite Atlas opt-in de 07.
- [x] Completar `modules/07-tickets.md` con fecha, archivos, comandos, pruebas y desviaciones.
- [ ] Ejecutar checklist físico con Windows y Global TP-POS58-USB por USB; declarar compatibilidad solo con evidencia real.
- [x] Revisar diff y dependencias antes de cualquier archivado, que requiere autorización separada.

## Fuera de alcance de este change

- BusinessSettings, snapshot de confirmación, modelos/servicios de 06 y `withTransaction`.
- README, OpenAPI, código, tests y `package.json` durante la ronda documental.
- Instalación de dependencias, generación de PDF, impresión, acceso USB desde Node.js, ESC/POS, corte automático, Bluetooth, cajón de dinero e impresión silenciosa.
- Archivar 06/07, iniciar 08 o modificar 04/05.
