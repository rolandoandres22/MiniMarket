# Diseño: Productos y cálculo de precios

## Arquitectura y límites
- Node.js + JavaScript ESM + Express + Mongoose; arquitectura rutas/controladores/servicios/modelos/middlewares.
- Consultar `reference/02-arquitectura.md` y `reference/03-contratos-api.md` antes de editar.
- Permisos y estados aprobados en `reference/01-requisitos.md`; no agregar endpoints ni roles ajenos al contrato.
- Manejo de errores coherente, validación, respuestas JSON y documentación Swagger.

## Reglas aplicables
- Modelo Product e índices barcode único incluso inactivos.
- Categoría activa; proveedores múltiples y principal asociado.
- ARS centavos, costo opcional, % opcional con costo; precio venta manual o calculado.
- Recalcular venta al cambiar costo si hay %, testear redondeo.
- No permitir PATCH directo de stock; búsqueda nombre parcial y barcode exacto.
- Dejar bloqueo de desactivación por pedido pendiente integrable en 08.
- Swagger y tests.
- No acepta barcode duplicado incluso inactivo.
- Si cambia barcode, historia de venta no se altera.

## Seguridad e integridad
- No loguear tokens, cookies, contraseñas ni secretos; nunca incrustar claves.
- Requerir transacciones, control de concurrencia e idempotencia para operaciones de inventario cuando corresponda; no confiar en cálculos del cliente.
- Documentar índices, transiciones de estado, defensa CSRF cuando aplique a mutaciones autenticadas por cookie y errores de negocio.
- Detalles técnicos no aprobados: escoger la implementación más sencilla y dejar constancia en `reference/07-registro-de-decisiones.md`.

## Dependencias y limitaciones
- Si falta soporte MongoDB transaccional no declarar pruebas de atomicidad aprobadas.
- Para la venta, el snapshot del comercio debe quedar guardado al confirmar: crear la mínima dependencia sobre BusinessSettings o adelantar ese subcomponente sin extender tickets completos.
