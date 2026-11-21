## ADDED Requirements

### Requirement: Sugerencias, pedidos y recepciones
The system SHALL provide sugerencias, pedidos y recepciones conforme a `modules/08-pedidos.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — pedidos-reposicion
- **GIVEN** pedido de 20 unidades
- **WHEN** reciben 25
- **THEN** se registran solicitado 20 y recibido 25, incrementando stock en 25

#### Scenario: 2 — pedidos-reposicion
- **GIVEN** pedido sin recepciones
- **WHEN** admin lo cierra manualmente con motivo
- **THEN** se conserva recibido 0 y outcome none

#### Scenario: 3 — pedidos-reposicion
- **GIVEN** stock negativo -5 y mínimo 10
- **WHEN** se calculan sugerencias
- **THEN** faltante es 15 y se muestra aparte lo pendiente de otros pedidos

#### Scenario: 4 — pedidos-reposicion
- **GIVEN** proveedor principal inactivo
- **WHEN** se intenta preparar pedido
- **THEN** se advierte y permite proveedor asociado alternativo activo
