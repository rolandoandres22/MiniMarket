# Modelos de datos y reglas atómicas

| Colección | Campos principales |
|---|---|
| User | firstName, lastName, email único, passwordHash, role admin/seller, isActive, timestamps |
| Session | userId, jti único, expiresAt, revokedAt, createdAt |
| Category | name normalizado único, description?, isActive, timestamps |
| Supplier | businessName, cuit único si informado, phone, email, address, notes, isActive |
| Product | name, description?, barcode string opcional (`null` si no hay; único solo cuando existe, activos e inactivos), barcodeNormalized interno derivado, category ObjectId, costPriceCents?, profitPercentage?, salePriceCents, stock entero, minStock entero, suppliers[ObjectId], primarySupplier, isActive, version/timestamps |
| Sale | saleNumber único, sellerId, items snapshots {productId,name,barcode,quantity,unitPriceCents,subtotalCents}, discount {type,value,amountCents}, totalCents, paymentMethod, status, confirmation versions, business snapshot, cancellation audit, timestamps |
| StockMovement | productId, type, quantityChange (+/-), previousStock, newStock, userId, reason, originRef, timestamp; append-only |
| PurchaseOrder | orderNumber, supplierId, status, items {productId, ordered, received, pending}, receipts[] con idempotencia, closureOutcome, closureReason, timestamps |
| BusinessSettings | documento único: name, address, phone, optional footer, timestamps |
| Counter | key único, sequence; incremento seguro/atómico |
| IdempotencyRecord | scope+key únicos, requestFingerprint, result reference, createdAt; política de expiración documentada |

### Reglas comprobables
- **Precios:** ARS 2 decimales; centavos enteros internamente; porcentaje opcional exige costo y recalcula venta al cambiar costo; sin porcentaje precio manual. Precio y nombre del ítem al confirmar quedan en snapshot. Rechazar descuento que supere subtotal.
- **Stock:** valor entero puede ser negativo; toda modificación genera movimiento, correcciones por compensación; no modificar stock por PATCH producto; venta cancelada suma exactamente el delta de cantidades, sin restaurar stock absoluto histórico.
- **Concurrencia de venta:** `preview` devuelve referencias a revisiones de stock/precio; `POST sale` valida en transacción comparando revisiones/valores. Si cambió el stock o precio, 409 y nuevo preview; no confirmar silenciosamente. Si originalmente había faltante, se puede confirmar mediante aceptación explícita tanto por seller como admin. Revalidar stock incluso tras preview. Reintentos mismo `Idempotency-Key` + mismo fingerprint devuelven resultado; misma key distinta carga = 409.
- **Reposición:** faltante = max(0, minStock - stock), incluso si stock negativo. Pedidos pendientes no cuentan como stock disponible; mostrar cantidad en camino. Proveedor principal inactivo produce advertencia y selección manual de otro activo asociado.
- **Pedidos:** draft editable; pending editable solo antes de cualquier recepción; múltiples recepciones y excedentes; registrar solicitado y recibido por separado. Cerrar manualmente con motivo incluso sin recepción y `closureOutcome=none`; si recepción parcial `short`, completa `complete`. Conservar estado `received` como estado administrativo terminal y nunca inferir que recepción física completa a partir de ese estado: el `closureOutcome` y cantidades son autoridad. Cancelación de pedido solo sin recepciones. Producto en pedido pending no desactivable.
- **Historial:** baja lógica sin borrado de referencias; categoría con productos activos no desactivable; barcode opcional y editable (agregar/cambiar/quitar) con unicidad solo cuando existe, pero ventas antiguas conservan copia; cambios de comercio no alteran ticket de venta previa.
- **Código ausente (ADR-037):** ausencia y `null` equivalen a "sin código" y se devuelven como `null`; la cadena vacía sigue siendo inválida. El índice único es parcial sobre `barcodeNormalized` cuando es string, por lo que permite varios productos sin código. La identidad es siempre el `ObjectId`; se prohíben códigos ficticios y la migración del índice viejo es explícita y no destructiva.
- **Sesiones:** usuario desactivado, cambio de rol, reset contraseña => revocar todas las sesiones; logout revoca la actual; token expiración 8 h.

### Detalles de implementación no decididos por las rondas
Cuando sea necesario elegir detalles finos (por ejemplo representación de la revisión de preview, mecanismo CSRF, cantidad de decimales del porcentaje, expiración registros de idempotencia), elegir una política simple y verificable, documentar antes de codificar en `07-registro-de-decisiones.md`. **No reinterpretar requisitos confirmados para hacer más fácil el código.**
