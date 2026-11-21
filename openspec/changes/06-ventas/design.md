# Diseño: Ventas, descuentos y cancelaciones

## Arquitectura y límites
- Node.js + JavaScript ESM + Express + Mongoose; arquitectura rutas/controladores/servicios/modelos/middlewares.
- Consultar `reference/02-arquitectura.md` y `reference/03-contratos-api.md` antes de editar.
- Permisos y estados aprobados en `reference/01-requisitos.md`; no agregar endpoints ni roles ajenos al contrato.
- Manejo de errores coherente, validación, respuestas JSON y documentación Swagger.

## Reglas aplicables
- Modelo Sale: número atómico, ítems snapshot, seller, descuentos, pago, estado.
- POST preview informativo sin escribir, retorna versiones de precio/stock.
- Confirmar con validación de precio/stock actual; 409 si cambios desde preview.
- Advertencia stock insuficiente previo y aceptación explícita por ambos roles.
- Transacción para venta, delta stock y movimientos; idempotencia.
- Cancelar una sola vez: admin todas, seller propias; compensar exactamente cantidades.
- Snapshot de ajustes y datos del negocio al confirmar (si settings aún no existe, resolver integración módulo 07 sin inventar defaults).
- Swagger y tests concurrencia.
- Cambio de stock/precio exige revisar.

## Seguridad e integridad
- No loguear tokens, cookies, contraseñas ni secretos; nunca incrustar claves.
- Requerir transacciones, control de concurrencia e idempotencia para operaciones de inventario cuando corresponda; no confiar en cálculos del cliente.
- Documentar índices, transiciones de estado, defensa CSRF cuando aplique a mutaciones autenticadas por cookie y errores de negocio.
- Detalles técnicos no aprobados: escoger la implementación más sencilla y dejar constancia en `reference/07-registro-de-decisiones.md`.

## Dependencias y limitaciones
- Si falta soporte MongoDB transaccional no declarar pruebas de atomicidad aprobadas.
- Para la venta, el snapshot del comercio debe quedar guardado al confirmar: crear la mínima dependencia sobre BusinessSettings o adelantar ese subcomponente sin extender tickets completos.
