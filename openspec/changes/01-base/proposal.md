# Propuesta: Configuración de servidor HTTP y conexión MongoDB

## Por qué
Implementar el módulo 01 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Crear package.json `type: module`, scripts dev/start/test, `.gitignore`, `.env.example`.
- Separar `app.js` de `server.js`, conexión Atlas validada y cierre limpio.
- Configurar Helmet, CORS credentials con orígenes expresos, limitación de tasa y logger seguro.
- Middleware 404, handler global y formato de errores.
- Endpoint health, documentación Swagger inicial y README.
- Inicio correcto con env válido.
- Fallo controlado sin secretos.
- 404 y 500 sin exponer trazas sensibles.

## Impacto
- Capacidad OpenSpec: `base-servidor`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/01-base.md`.
- Dependencia previa: ninguna: módulo inicial.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
