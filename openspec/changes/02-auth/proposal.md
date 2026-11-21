# Propuesta: Autenticación, sesiones y gestión de empleados

## Por qué
Implementar el módulo 02 del TP MiniMarket API conforme a las decisiones ya consensuadas, sin extender el alcance.

## Qué cambia
- Crear modelos User y Session con índices.
- bcryptjs, login/logout y cookie 8 horas, jti y revocación.
- Autenticación y autorización por roles; impedir registro público.
- Seed administrador desde entorno; CRUD administrativo usuarios.
- Perfil propio, cambio de contraseña; invalidar sesiones ante desactivación/cambio rol/restablecimiento.
- Adoptar protección CSRF y justificar en ADR.
- Actualizar Swagger y README.
- Login 200 cookie HTTPOnly, logout invalida.
- Seller no crea usuarios.
- Role change, desactivación, reset invalidan toda sesión.

## Impacto
- Capacidad OpenSpec: `autenticacion-usuarios`.
- Fuente de verdad: `reference/01-requisitos.md`, `reference/04-datos-y-reglas.md` y `modules/02-auth.md`.
- Dependencia previa: `01-base` aplicado, probado y archivado.
- Este cambio NO está implementado. No archivar antes de comprobar las pruebas.
