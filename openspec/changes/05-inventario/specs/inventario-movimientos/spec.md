## ADDED Requirements

### Requirement: Inventario, ingresos y ajustes
The system SHALL provide inventario, ingresos y ajustes conforme a `modules/05-inventario.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — inventario-movimientos
- **GIVEN** stock -5
- **WHEN** ingresan 10 unidades
- **THEN** el saldo queda en 5 y existe movimiento +10

#### Scenario: 2 — inventario-movimientos
- **GIVEN** un ajuste equivocado
- **WHEN** se corrige
- **THEN** queda un segundo movimiento sin borrar el primero

#### Scenario: 3 — inventario-movimientos
- **GIVEN** el mismo Idempotency-Key y contenido de ingreso
- **WHEN** se reintenta
- **THEN** no se duplica el stock
