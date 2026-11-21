## ADDED Requirements

### Requirement: Autenticación, sesiones y gestión de empleados
The system SHALL provide autenticación, sesiones y gestión de empleados conforme a `modules/02-auth.md` y a las reglas aprobadas en `reference/01-requisitos.md` y `reference/04-datos-y-reglas.md`.

#### Scenario: 1 — autenticacion-usuarios
- **GIVEN** un empleado desactivado con sesión iniciada
- **WHEN** intenta usar un endpoint protegido
- **THEN** la sesión se rechaza

#### Scenario: 2 — autenticacion-usuarios
- **GIVEN** un usuario cuyo rol o contraseña cambió
- **WHEN** usa un token anterior
- **THEN** se rechaza aunque no hayan transcurrido 8 horas

#### Scenario: 3 — autenticacion-usuarios
- **GIVEN** un vendedor autenticado
- **WHEN** intenta crear otro empleado
- **THEN** recibe 403
