# Diseño: Sugerencias, pedidos y recepciones

## Arquitectura y límites
- Node.js + JavaScript ESM + Express + Mongoose; arquitectura rutas/controladores/servicios/modelos/middlewares.
- Consultar `reference/02-arquitectura.md` y `reference/03-contratos-api.md` antes de editar.
- Permisos y estados aprobados en `reference/01-requisitos.md`; no agregar endpoints ni roles ajenos al contrato.
- Manejo de errores coherente, validación, respuestas JSON y documentación Swagger.

## Reglas aplicables
- Modelo PurchaseOrder: draft/pending/received/cancelled y closureOutcome complete/short/none.
- Sugerencias agrupan proveedor principal, pendiente por recibir, stock real y faltante; no inferir pedido auto.
- Si proveedor principal inactivo, advertir y dejar elegir alternativo activo asociado.
- Editar pedido pendiente solo antes de recepciones; cantidades admin manuales.
- Recepciones parciales, sucesivas y excedentes con trazabilidad, transacción e idempotencia.
- Cierre manual por admin con cero unidades y motivo obligatorio; no confundir con recepción física.
- No cancelar si ya tuvo recepciones; bloquear desactivación de producto en pending.
- Swagger, pruebas de estados.
- Pedido 20 recibido 25 conserva ambos números.

## Seguridad e integridad
- No loguear tokens, cookies, contraseñas ni secretos; nunca incrustar claves.
- Requerir transacciones, control de concurrencia e idempotencia para operaciones de inventario cuando corresponda; no confiar en cálculos del cliente.
- Documentar índices, transiciones de estado, defensa CSRF cuando aplique a mutaciones autenticadas por cookie y errores de negocio.
- Detalles técnicos no aprobados: escoger la implementación más sencilla y dejar constancia en `reference/07-registro-de-decisiones.md`.

## Dependencias y limitaciones
- Si falta soporte MongoDB transaccional no declarar pruebas de atomicidad aprobadas.
- Para la venta, el snapshot del comercio debe quedar guardado al confirmar: crear la mínima dependencia sobre BusinessSettings o adelantar ese subcomponente sin extender tickets completos.
