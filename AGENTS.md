# Instrucciones para el agente (MiniMarket API)

El proyecto usa desarrollo guiado por especificaciones (SDD). Primero **leer** `reference/*.md` y la ficha del módulo activo. Los requisitos allí consignados corresponden a 7 rondas funcionales y 6 críticas aprobadas. No cambiarlos por conveniencia de implementación.

## Protocolo por módulo
1. Inspeccionar los archivos existentes y su estado de Git; no sobrescribir trabajo ajeno.
2. Mostrar breve correspondencia **requisito → diseño → tareas → pruebas** antes de codificar; indicar dependencias previas.
3. Implementar solo el módulo solicitado, con dependencias indispensables, y mantener sencillez apta para examen oral.
4. Actualizar Swagger, `.env.example`, README y pruebas afectadas.
5. Ejecutar verificaciones disponibles: comandos, resultado y limitaciones reales; no inventar tests aprobados.
6. Marcar las casillas en la ficha solo cuando efectivamente se cumplan; registrar fecha, comandos y hallazgos.

## Restricciones permanentes
JavaScript ESM; Node.js + Express; MongoDB Atlas + Mongoose; JWT en cookie HTTPOnly 8 h + sesiones revocables; bcryptjs; `admin` y `seller`; validación; errores 404/global; Helmet; rate limit; logging estructurado; Swagger; variables sensibles en entorno; sin React/frontend, ARCA o pagos externos. API REST pensada para futuro frontend. Monetarios ARS dos decimales, usar centavos enteros internamente. Movimientos stock auditables. No actualizar ventas históricas por cambios en catálogo o configuración.

Operaciones con movimientos de inventario requieren atomicidad y resistencia a concurrencia; idempotencia por clave de operación para ventas, entradas y recepciones. No devolver hashes ni tokens en logs. Las cookies con auth exigen defensa CSRF adecuada además de SameSite/CORS; documentar elección según despliegue.

En cualquier conflicto: prioridad a decisiones confirmadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`, luego contratos, luego prompts originales; registrar interpretación en `reference/07-registro-de-decisiones.md`.

## OpenSpec nativo (no confundir specs con documentación de referencia)
- `reference/` contiene requisitos consensuados y constituye fuente de verdad de producto.
- `openspec/changes/` contiene las 10 propuestas PENDIENTES de implementar, cada una con proposal/design/tasks y delta specs.
- `openspec/specs/` comienza vacío a propósito: solamente se completa tras aplicar/verificar y archivar cambios. Nunca afirmar que una funcionalidad está implementada por el mero hecho de existir su delta spec.
- Los comandos de OpenSpec son generados por `openspec init` y no se incluyen preconstruidos. Seleccionar **OpenCode** al inicializar.
- Trabajar exactamente un change a la vez, respetar el orden de `GUIA_WINDOWS.md`, revisar antes de `/opsx-apply`, probar y archivar solo si funciona.
