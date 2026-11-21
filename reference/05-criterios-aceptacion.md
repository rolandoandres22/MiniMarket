# Criterios de aceptación E2E y negativos

- [ ] Proyecto instala con npm, arranca con `.env` válido, falla con error controlado si falta MongoDB URI/JWT secret.
- [ ] Login valida bcrypt y establece cookie HTTPOnly; cookie expira a 8 h, logout revoca; contraseña no aparece en respuestas/logs.
- [ ] Inhabilitar usuario/cambiar rol/reiniciar contraseña invalida sesiones activas; 401/403 según corresponda.
- [ ] Seller crea, edita, desactiva productos/categorías/proveedores, pero no crea empleados, modifica settings, pedidos o ve reportes.
- [ ] Categoría con productos activos no desactivable; barcode duplicado contra producto inactivo devuelve 409.
- [ ] Producto con pedido pendiente no desactivable; otro proveedor activo se selecciona con advertencia si principal inactivo.
- [ ] Precio costo opcional; con porcentaje se calcula; al modificar costo se recalcula; descuento > subtotal se rechaza.
- [ ] Stock -5 + ingreso 10 = 5, movimiento +10; ajuste erróneo corregible solo por movimiento nuevo.
- [ ] Venta preview no escribe; permite advertencia/aceptación de stock insuficiente original; si hubo cambio por concurrencia o precio, 409 y nuevo preview.
- [ ] Mismo reintento con idempotencia no duplica venta ni ingreso; key reutilizada con payload distinto rechazada.
- [ ] Venta con descuento y medios de pago correctos; historial de precios, barcode y comercio permanece inalterado en ticket al editar catálogo/settings.
- [ ] Cancelación agrega deltas inversos exactos; segunda cancelación no modifica stock; seller no cancela venta ajena.
- [ ] Pedido permite recibidos parciales y excedentes; totales físicos correctos; cierre sin recibidos exige motivo y outcome none.
- [ ] Sugerencias de reposición consideran negativos, pendientes en camino y no los cuentan como stock físico.
- [ ] Reportes solo admin, excluyen canceladas en ingresos y ventas por producto según política documentada.
- [ ] Swagger documenta todas las rutas y `.env.example`/README bastan para montar entorno nuevo sin secretos.
- [ ] Tests con base compatible con transacciones; si no disponible, reportar limitación sin declarar aprobado.
