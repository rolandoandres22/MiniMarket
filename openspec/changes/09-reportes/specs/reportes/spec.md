## ADDED Requirements

### Requirement: Reportes comerciales
The system SHALL provide reportes comerciales conforme a `modules/09-reportes.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — reportes
- **GIVEN** vendedor autenticado
- **WHEN** solicita reportes
- **THEN** se rechaza con 403

#### Scenario: 2 — reportes
- **GIVEN** un período con ventas canceladas
- **WHEN** se calcula ingreso
- **THEN** aplica la política documentada para exclusiones
