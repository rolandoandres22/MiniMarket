# Tareas: Autenticación, sesiones y gestión de empleados

## Implementación
- [ ] Crear modelos User y Session con índices.
- [ ] bcryptjs, login/logout y cookie 8 horas, jti y revocación.
- [ ] Autenticación y autorización por roles; impedir registro público.
- [ ] Seed administrador desde entorno; CRUD administrativo usuarios.
- [ ] Perfil propio, cambio de contraseña; invalidar sesiones ante desactivación/cambio rol/restablecimiento.
- [ ] Adoptar protección CSRF y justificar en ADR.
- [ ] Actualizar Swagger y README.
- [ ] Login 200 cookie HTTPOnly, logout invalida.
- [ ] Seller no crea usuarios.
- [ ] Role change, desactivación, reset invalidan toda sesión.

## Validación SDD
- [ ] Confirmar que la implementación satisface todos los escenarios de `specs/autenticacion-usuarios/spec.md` de este cambio.
- [ ] Actualizar Swagger, README y `.env.example` según lo que cambió.
- [ ] Ejecutar pruebas automatizadas y registrar cuáles pasaron, fallaron o no pudieron ejecutarse.
- [ ] Completar evidencia en `modules/02-auth.md`; no marcar pruebas sin ejecutarlas.
- [ ] Registrar desviaciones justificadas en `reference/07-registro-de-decisiones.md`.
- [ ] Revisar diff y dependencias antes de archivar.
