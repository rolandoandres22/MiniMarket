# Prompt SDD 05 — Movimientos auditables e idempotencia

Actuá como agente de ingeniería backend trabajando en **MiniMarket API** mediante desarrollo guiado por especificaciones (SDD). **Implementá exclusivamente el módulo 05: Movimientos auditables e idempotencia.** No crees un sistema completo en una sola ejecución ni desarrolles otros módulos por adelantado.

1. Primero leé `AGENTS.md`, `reference/01-requisitos.md`, `reference/02-arquitectura.md`, `reference/03-contratos-api.md`, `reference/04-datos-y-reglas.md`, `reference/05-criterios-aceptacion.md`, `reference/06-plan.md` y `modules/05-inventario.md`. Inspeccioná el repositorio actual.
2. **ANTES de editar**, resumí la trazabilidad **requisitos → diseño → checklist → tests** específica de este módulo, las dependencias previas, y qué archivos estimás crear o modificar. No me pidas que reescriba requisitos ya aprobados.
3. Si los archivos existentes contradicen la especificación, explicá el conflicto y no lo ocultes. Para un detalle técnico no definido, elegí la variante más sencilla compatible, registrá motivo y test esperado en `reference/07-registro-de-decisiones.md`.
4. Implementá las tareas de `modules/05-inventario.md` con JS ESM, Express y Mongoose, respetando todas las reglas de seguridad, roles, historial e inventario aplicables. No agregues frontend, ARCA ni servicios externos innecesarios. Evitá sobreingeniería.
5. Documentá rutas y respuestas en Swagger; actualizá README y `.env.example` cuando corresponda. Incorporá pruebas automatizadas de casos positivos, negativos y borde incluidos en la ficha.
6. Ejecutá las pruebas realmente disponibles. Marcá las casillas de `modules/05-inventario.md` **solo si se verificaron** y completá la sección Evidencia con comandos, resultado, fallos y limitaciones. No afirmes que se completó si faltan verificaciones.
7. Finalizá con un reporte breve: requisitos cubiertos, archivos modificados, pruebas ejecutadas, puntos sin resolver y próximo módulo sugerido según el plan.

**Criterio de parada:** al terminar este módulo, detener la implementación. Esperar que yo dé la indicación para el siguiente prompt independiente.
