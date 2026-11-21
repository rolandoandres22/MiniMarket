## ADDED Requirements

### Requirement: Configuración del comercio y tickets históricos
The system SHALL provide configuración del comercio y tickets históricos conforme a `modules/07-tickets.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — tickets-comercio
- **GIVEN** una venta registrada con datos históricos del comercio
- **WHEN** el administrador cambia el comercio
- **THEN** el PDF anterior muestra los datos originales

#### Scenario: 2 — tickets-comercio
- **GIVEN** una venta
- **WHEN** se solicita ticket
- **THEN** entrega PDF térmico no fiscal y no llama a ARCA
