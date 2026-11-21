# Módulo 02 — Usuarios, roles y sesiones

**Estado:** pendiente | **Objetivo:** JWT cookie HTTPOnly revocable, seed admin, perfil, gestión empleados.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Crear modelos User y Session con índices.
- [ ] bcryptjs, login/logout y cookie 8 horas, jti y revocación.
- [ ] Autenticación y autorización por roles; impedir registro público.
- [ ] Seed administrador desde entorno; CRUD administrativo usuarios.
- [ ] Perfil propio, cambio de contraseña; invalidar sesiones ante desactivación/cambio rol/restablecimiento.
- [ ] Adoptar protección CSRF y justificar en ADR.
- [ ] Actualizar Swagger y README.

## Pruebas de aceptación
- [ ] Login 200 cookie HTTPOnly, logout invalida.
- [ ] Seller no crea usuarios.
- [ ] Role change, desactivación, reset invalidan toda sesión.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
