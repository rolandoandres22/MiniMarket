## ADDED Requirements

### Requirement: Catálogos de categorías y proveedores
The system SHALL provide catálogos de categorías y proveedores conforme a `modules/03-catalogos.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — categorias-proveedores
- **GIVEN** una categoría con productos activos
- **WHEN** se intenta desactivarla
- **THEN** se rechaza sin afectar productos

#### Scenario: 2 — categorias-proveedores
- **GIVEN** un proveedor inactivo
- **WHEN** se lo asigna a un nuevo pedido
- **THEN** no puede utilizarse como proveedor válido
