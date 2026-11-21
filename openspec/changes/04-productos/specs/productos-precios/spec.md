## ADDED Requirements

### Requirement: Productos y cálculo de precios
The system SHALL provide productos y cálculo de precios conforme a `modules/04-productos.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — productos-precios
- **GIVEN** un barcode ya usado por producto inactivo
- **WHEN** se crea otro producto con ese código
- **THEN** se rechaza con 409

#### Scenario: 2 — productos-precios
- **GIVEN** costo y porcentaje de ganancia definidos
- **WHEN** cambia el costo
- **THEN** se recalcula el precio de venta en centavos

#### Scenario: 3 — productos-precios
- **GIVEN** un producto incluido en un pedido pendiente
- **WHEN** intentan desactivarlo
- **THEN** se rechaza
