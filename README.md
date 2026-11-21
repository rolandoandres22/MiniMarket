# MiniMarket API — OpenSpec + OpenCode

**Paquete adaptado desde la versión SDD genérica a la estructura real de cambios de OpenSpec.**

## Empezá por `GUIA_WINDOWS.md`

- `AGENTS.md`: reglas generales del agente.
- `reference/`: requisitos definitivos de 7 rondas funcionales y 6 críticas, contratos, aceptación y plan.
- `openspec/config.yaml`: contexto y reglas para el flujo de OpenSpec.
- `openspec/changes/01-base` … `10-entrega`: 10 cambios independientes con `proposal.md`, `design.md`, `tasks.md` y `specs/<dominio>/spec.md`.
- `openspec/specs/`: vacío inicialmente y reservado a las especificaciones de funcionalidades ya implementadas y archivadas.
- `modules/`: listas detalladas por etapa y evidencias.
- `prompts/`: prompts anteriores opcionales, no necesarios para lanzar los cambios OpenSpec.
- `originales/`: conservación de artefactos anteriores, incluido Word borrador.

**Importante:** primero ejecutar `openspec init` en el proyecto y seleccionar **OpenCode** para generar comandos/skills apropiados a la versión instalada. No incluir ni inventar `.opencode/commands` en este ZIP.

El paquete aporta *artefactos de planificación*, no código backend ni pruebas ejecutadas. Revisar los cambios antes de aplicar y no archivar sin verificación.
