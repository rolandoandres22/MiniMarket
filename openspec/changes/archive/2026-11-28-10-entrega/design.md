# Diseño: Integración, Swagger, pruebas y entrega

## Arquitectura y límites
- Node.js + JavaScript ESM + Express + Mongoose; arquitectura rutas/controladores/servicios/modelos/middlewares.
- Consultar `reference/02-arquitectura.md` y `reference/03-contratos-api.md` antes de editar.
- Permisos y estados aprobados en `reference/01-requisitos.md`; no agregar endpoints ni roles ajenos al contrato.
- Manejo de errores coherente, validación, respuestas JSON y documentación Swagger.

## Reglas aplicables
- Auditar rutas, modelos, permisos, reglas, transacciones, claves de idempotencia.
- Completar Swagger de todos los endpoints y respuestas de error.
- README, `.env.example`, seed y despliegue futuro.
- Ejecutar suite de tests y documentar comandos y resultados reales.
- Revisar seguridad de cookies, CSRF, 404/global, logging y rate limits.
- Preparar breve guía de defensa oral de decisiones y límites.
- README permite instalación de cero.
- Tests ejecutados con resultados reales.
- Ninguna funcionalidad nueva no acordada.

## Seguridad e integridad
- No loguear tokens, cookies, contraseñas ni secretos; nunca incrustar claves.
- Requerir transacciones, control de concurrencia e idempotencia para operaciones de inventario cuando corresponda; no confiar en cálculos del cliente.
- Documentar índices, transiciones de estado, defensa CSRF cuando aplique a mutaciones autenticadas por cookie y errores de negocio.
- Detalles técnicos no aprobados: escoger la implementación más sencilla y dejar constancia en `reference/07-registro-de-decisiones.md`.

## Dependencias y limitaciones
- Si falta soporte MongoDB transaccional no declarar pruebas de atomicidad aprobadas.
- Para la venta, el snapshot del comercio debe quedar guardado al confirmar: crear la mínima dependencia sobre BusinessSettings o adelantar ese subcomponente sin extender tickets completos.
