# Módulo 01 — Base y seguridad HTTP

**Estado:** pendiente | **Objetivo:** Arquitectura Express ESM, arranque, base, middleware común, Swagger inicial.

## Requisitos de origen
Consultar `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, además del contrato `reference/03-contratos-api.md`. No reinterpretar permisos ni reglas aprobadas.

## Diseño
Antes de codificar, registrar archivos involucrados, modelos/índices, endpoints/autorización, atomicidad y errores pertinentes. Referencia: `reference/02-arquitectura.md`.

## Tareas de implementación
- [ ] Crear package.json `type: module`, scripts dev/start/test, `.gitignore`, `.env.example`.
- [ ] Separar `app.js` de `server.js`, conexión Atlas validada y cierre limpio.
- [ ] Configurar Helmet, CORS credentials con orígenes expresos, limitación de tasa y logger seguro.
- [ ] Middleware 404, handler global y formato de errores.
- [ ] Endpoint health, documentación Swagger inicial y README.

## Pruebas de aceptación
- [ ] Inicio correcto con env válido.
- [ ] Fallo controlado sin secretos.
- [ ] 404 y 500 sin exponer trazas sensibles.

## Evidencia de verificación (llenar por el agente)
- Fecha:
- Archivos cambiados:
- Comandos ejecutados y salida relevante:
- Pruebas pasadas/fallidas/no ejecutadas:
- Desviaciones/ADR:
- Pendientes para siguiente módulo:
