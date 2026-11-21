## ADDED Requirements

### Requirement: Ventas, descuentos y cancelaciones
The system SHALL provide ventas, descuentos y cancelaciones conforme a `modules/06-ventas.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — ventas-cancelaciones
- **GIVEN** faltante de stock conocido y aceptado
- **WHEN** se confirma sin cambios de revisión
- **THEN** puede registrarse con stock negativo

#### Scenario: 2 — ventas-cancelaciones
- **GIVEN** una variación de stock o precio posterior al preview
- **WHEN** se confirma con revisión antigua
- **THEN** responde 409 y solicita revisar

#### Scenario: 3 — ventas-cancelaciones
- **GIVEN** venta ya registrada e Idempotency-Key idéntica
- **WHEN** se repite la petición
- **THEN** responde con la venta existente sin descontar dos veces

#### Scenario: 4 — ventas-cancelaciones
- **GIVEN** venta cancelada
- **WHEN** se solicita otra cancelación
- **THEN** responde conflicto sin sumar stock de nuevo

#### Scenario: 5 — ventas-cancelaciones
- **GIVEN** una venta vieja
- **WHEN** cambian producto o comercio
- **THEN** el detalle histórico permanece inalterado
