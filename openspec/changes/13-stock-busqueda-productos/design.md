# Design

## Context

`frontend/js/pages/inventory.js` hoy crea un `select` vacío, lo llena con `productService.list({ limit: 100, page: 1 })` y autoselecciona el primer producto. No hay búsqueda y el límite de 100 es invisible. `frontend/js/pages/pos.js` ya resuelve debounce de 300 ms, normalización de barcode y `searchRequestId`, pero su coincidencia parcial de código hace `list({ limit: 100 })` y filtra en el navegador, además de fijar `isActive: 'true'`.

Los contratos de productos están cerrados por ADR-030/034/037: `q` solo busca `name`, `/barcode/:code` es exacto sobre `barcodeNormalized` y los parámetros desconocidos se rechazan. Las operaciones de inventario permiten productos inactivos y sus reglas de stock, cantidades, motivos, idempotencia y roles no se tocan (ficha `modules/05-inventario.md`).

## Goals / Non-Goals

**Goals:**

- Buscar por nombre o código desde un solo campo, con resultados accionables y selección explícita por `id`.
- Hacer la coincidencia parcial de código en el servidor, paginada y sin transferir el catálogo.
- Evitar que una respuesta tardía reemplace a una búsqueda más nueva y evitar movimientos sin producto válido.
- Cambiar solo el rotulado visible «Stock» y mantener contratos y reglas existentes.

**Non-Goals:**

- No modificar el POS, precios, ventas, tickets, reportes, autenticación global, Vercel ni bases de datos.
- No crear índices, migrar datos ni escribir movimientos nuevos como parte de este cambio.
- No renombrar `#/inventory`, `/api/inventory`, archivos, modelos, servicios ni el tag OpenAPI `Inventario`.
- No alterar cantidades, motivos, permisos, cálculo de stock ni reglas de idempotencia.

## Decisions

1. **Ruta aditiva para código parcial.** Se agrega `GET /api/products/search/barcode?barcode=...` y se registra antes de `/barcode/:code` y `/:id`. Se descartó ampliar `/api/products/search` con `barcode` porque eso haría `q` condicional y modificaría el contrato ADR-034; se descartó reutilizar el escaneo de 100 del POS porque viola el requisito de tope silencioso. La nueva ruta no cambia las operaciones existentes: OpenAPI pasa de 54 a 55 operaciones y de 41 a 42 paths.
2. **Validación estricta y reutilizable.** `validateProductBarcodeSearch` reutiliza `page`, `limit`, `categoryId`, `supplierId` e `isActive` del validador de listados, exige `barcode` único, aplica `trim → NFKC → toUpperCase` y valida `^[A-Z0-9_-]{1,64}$`. `q` y cualquier otro parámetro se rechazan con `400 VALIDATION_ERROR` y detalle por campo, sin `422`. Los errores usan el sobre ADR-008 ya existente.
3. **Prefijo anclado sobre clave derivada.** El filtro usa `barcodeNormalized: { $regex: '^' + escapeRegex(barcode) }`. El anclaje al inicio permite aprovechar el índice parcial existente de `barcodeNormalized` (ADR-037) cuando esté creado, en vez de recorrer la colección como una búsqueda substring. El texto se escapa para evitar inyección de regex. No se crea ni se migra ningún índice: la migración manual pendiente de ADR-037 sigue igual. La coincidencia exacta sigue en `/barcode/:code`, que se conserva sin cambios.
4. **Envelope y seguridad compartidos.** La nueva consulta reutiliza `queryProducts`, por lo que comparte `{ items, page, limit, total, totalPages }`, orden `createdAt DESC, _id DESC`, `limit <= 100`, paginación segura y proyección pública. Hereda `authenticate`, `authorize('admin', 'seller')` y la exención de CSRF del router de productos. Es solo lectura: sin transacción, sin incrementos de `version` ni `stockRevision` y sin exponer `barcodeNormalized`.
5. **Componente de búsqueda en Stock.** Un componente nuevo encapsula el input, el contador de solicitud y el temporizador. Para cada término no vacío ejecuta en paralelo `/products/search?q=`, `/products/barcode/:code` y `/products/search/barcode?barcode=`; `400/404` de la ruta exacta se tratan como «sin coincidencia exacta», mientras que otros errores se muestran como error. Los resultados se deduplican por `id`, con la coincidencia exacta primero. No se fija `isActive`. El `limit` inicial es explícito (20) y cada fuente informa `totalPages`: mientras queden páginas se muestra «Cargar más», que pide la siguiente página solo a las fuentes pendientes, agrega resultados únicos y repite hasta agotar `totalPages`. No hay tope silencioso de 20 ni 100 productos.
6. **Selección y registración.** Al escribir se incrementa el identificador de solicitud, se limpia la selección, se deshabilitan ambos botones y se vacían stock/movimientos. Al elegir un resultado se guarda el objeto completo y su `id` interno; recién entonces se consultan `/inventory/stock` y `/inventory/movements`. Cambiar la selección exige una nueva búsqueda y un nuevo clic. La guarda en `mutate()` se conserva como defensa adicional. No se toca el payload de entrada/ajuste.
7. **States y obsolescencia.** Cada respuesta verifica su identificador antes de renderizar; las obsoletas se descartan. La zona de resultados muestra sucesivamente «Buscando...», lista, «No se encontraron productos...» o el mensaje de error. La selección nunca se restaura automáticamente desde una respuesta vieja.
8. **Rotulado.** Solo se cambian `NAV_ITEMS` y el título de `section()`. El tag Swagger sigue siendo `Inventario` por decisión del usuario; no se renombran rutas ni contratos.

## Risks / Trade-offs

- **[Prefijo en vez de substring]** → Un código buscado en el medio no coincide; se documenta en OpenAPI/README y se compensa con la búsqueda exacta y por nombre. Es el coste para usar el índice existente y no escanear el catálogo.
- **[Índice ADR-037 aún no migrado en bases reales]** → La consulta funciona igual pero puede ser más lenta; este cambio no crea índices ni modifica bases. Se registra como limitación, no como regressión.
- **[Tres solicitudes por término]** → Se mitiga con debounce de 300 ms y ejecución en paralelo; el POS no se toca.
- **[Selección perdida al escribir]** → Es intencional: evita registrar un movimiento contra un producto que el usuario ya no está viendo. Se explica en la UI con el estado inicial.
- **[Cambios de conteo en pruebas OpenAPI]** → Se actualizan las aserciones de 54/41 a 55/42 y se verifica que no haya `operationId` duplicado ni paths repetidos.

## Migration Plan

Sin migración de datos. Despliegue: primero la ruta nueva y su documentación (aditiva; los clientes actuales siguen funcionando), luego el frontend de Stock. Rollback: revertir el frontend deja el `select` anterior y la ruta aditiva queda sin uso; revertir la ruta no afecta ningún dato porque es solo lectura. No hay cambios de `.env.example` ni variables nuevas.

## Open Questions

Ninguna. El usuario ya decidió la ruta aditiva y mantener el tag Swagger `Inventario`.
