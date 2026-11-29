# Requisitos aprobados — alcance y permisos

## Producto y alcance
API REST de gestión y ventas para **una sucursal de minimercado**. Backend sin interfaz; preparado para futuro cliente HTTP/browser; desarrollo local inicial y desplegable después. Sin ARCA, facturas fiscales, pasarela de cobro, sucursales múltiples.

## Funciones
- Administrador crea cuentas; usuarios con nombre, apellido, email único, hash de contraseña y rol. Login email/contraseña; cookies HTTPOnly JWT, sesión 8 horas; logout invalida servidor. Perfil propio: editar nombre, apellido y contraseña. Admin restablece contraseña, cambia rol y desactiva usuarios: **revocar todas sus sesiones**.
- Categorías: nombre, descripción opcional, activo; impedir baja si hay productos activos asociados.
- Proveedores: razón social, CUIT, teléfono, email, dirección, observaciones; baja lógica. Producto puede tener varios con uno principal; si principal inactivo, advertir y dejar elegir otro activo en pedido.
- Productos: nombre, descripción, código de barras **opcional** (`null` cuando no hay; si se informa debe ser único, incluidos inactivos), categoría, costo opcional, precio venta, porcentaje ganancia opcional (requiere costo), stock, mínimo, proveedores. Si hay porcentaje y cambia costo, recalcular venta. Puede agregar, cambiar o quitar el barcode si el nuevo es único; tickets históricos no cambian. Los productos sin código se buscan por nombre y se venden con su `ObjectId`, sin generar códigos ficticios. Baja lógica, pero **bloquear** si aparece en pedido pendiente.
- Inventario: ingresos, ajustes con motivo obligatorio y movimientos inmutables. Ambos roles pueden registrar ingreso/ajuste. Saldos negativos posibles; corregir un error con movimiento compensatorio. Stock mínimo por producto; sugerencias agrupan por proveedor principal, cantidad de pedido la indica admin. Considerar negativos al calcular faltante (stock -5/min 10 = 15 faltantes). Mostrar pendiente de recibir sin tratarlo como disponible.
- Ventas: búsqueda nombre parcial o código exacto; múltiples ítems, precio vigente, descuento porcentual o fijo sobre total, medio cash/debit/credit/transfer, número/fecha/vendedor; no aceptar descuentos > subtotal. `preview` sin persistir; confirmar actualiza stock y movimientos en transacción. Si faltante ya existía al preparar, ambos roles pueden aceptar advertencia y vender a negativo; si existencias/precio cambian entre preview y confirmación, rechazar con 409 y requerir revisión. Reintentos misma operación no generan nueva venta. Cancelación repone **exactamente cantidades vendidas**, admin cualquiera y vendedor solo propias; cancelar dos veces se rechaza.
- Pedidos: sugerencias por proveedor principal; `draft`,`pending`,`received`,`cancelled`; admin crea, edita, confirma, recibe, cierra, cancela; pedido pendiente editable solo antes de cualquier recepción. Recepciones parciales, sucesivas y excedentes; preservar pedido vs recibido, stock crece solo por recibido. Cierre manual con faltantes o **cero unidades**, motivo obligatorio; constancia del resultado y sin fingir recepción. No cancelar con mercadería ya recibida. Registro idempotente de recepción.
- Tickets: JSON de venta y PDF térmico no fiscal con datos de comercio y venta **congelados al confirmar**. Admin edita configuración del negocio; modificaciones futuras no alteran PDFs históricos.
- Reportes: admin ventas por fechas, productos más vendidos y stock bajo. Vendedor puede consultar ventas, pero no reportes; la frase «todas las ventas» queda subordinada a ADR-038 para el listado: `GET /api/sales` se acota a sus propias ventas y `GET /api/sales/mine` alimenta su Dashboard individual.

## Roles
| Operación | admin | seller |
|---|---|---|
| Login, perfil, ventas, tickets, consultar productos | Sí | Sí |
| Crear/desactivar empleados, cambiar roles y contraseña ajena | Sí | No |
| Crear/editar/desactivar productos, categorías, proveedores | Sí | Sí |
| Registrar entradas y ajustes de inventario | Sí | Sí |
| Confirmar venta con advertencia de saldo negativo | Sí | Sí |
| Cancelar venta propia | Sí | Sí |
| Cancelar venta de otro empleado | Sí | No |
| Gestionar pedidos de reposición | Sí | No |
| Ver reportes y editar negocio | Sí | No |

## Requisitos académicos
JavaScript ESM (`import`), Node.js, MongoDB/Mongoose; bcryptjs; JWT en cookie HTTPOnly; entorno para secretos; middlewares de roles; middleware 404 y global; uso `req.params` y `req.query`; Swagger completo; README instalación. Extras Helmet, express-rate-limit, Pino/Winston; tests críticos automatizados y manuales Swagger.
