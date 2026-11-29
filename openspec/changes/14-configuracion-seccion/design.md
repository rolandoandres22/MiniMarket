# Design

## Context

Ver `proposal.md` para la motivación. El estado actual del frontend es:

- `frontend/js/pages/profile.js` renderiza dos tarjetas («Datos personales» y «Seguridad») para ambos roles y, dentro de `if (hasRole('admin'))`, crea directamente el formulario «Datos del negocio (tickets)», su carga con `settingsService.get()` y su guardado con `settingsService.update()`.
- `frontend/js/components/layout.js` define `NAV_ITEMS`; `renderShell()` ya filtra por `item.roles` y calcula el título activo desde esa misma lista.
- `frontend/js/core/router.js` ya guarda `definition.roles`: si el usuario no tiene el rol, muestra un aviso y redirige a `/dashboard` antes de invocar `render()`.
- `frontend/js/app.js` registra cada ruta; `/profile` no declara roles, por lo que sigue accesible para `admin` y `seller`.
- `src/routes/businessSettings.routes.js`, su controlador, validador y `src/docs/openapi.js` ya implementan y documentan `GET` autenticado y `PATCH` solo `admin` con CSRF. No se tocan.
- `reference/01-requisitos.md` fija «Ver reportes y editar negocio | admin: Sí | seller: No» y el perfil propio para ambos roles. `modules/06-ventas.md` fija el documento único `BusinessSettings` y la regla de no modificar snapshots históricos.

## Goals / Non-Goals

**Goals:**

- Mover el formulario existente a una pantalla de administrador sin cambiar su apariencia ni su comportamiento observable.
- Reutilizar una única implementación del formulario para no duplicar validación, carga, guardado ni mensajes.
- Aprovechar el guardián de roles existente del router para bloquear la navegación directa, además de ocultar el menú.
- Cubrir con pruebas la separación, el acceso por rol, la conservación del perfil y la integridad histórica.

**Non-Goals:**

- No cambiar endpoints, payloads, validadores, códigos de error, OpenAPI, modelos ni datos persistidos.
- No modificar autenticación, cambio de contraseña, generación de tickets, snapshots, ventas, stock ni reportes.
- No renombrar `#/profile`, `#/inventory`, rutas API, archivos de backend ni el tag Swagger.
- No archivar este change ni `13-stock-busqueda-productos` sin verificación visual del usuario.

## Decisions

1. **Componente extraído, no formulario copiado.** El bloque actual de `profile.js` se mueve a un componente nuevo `frontend/js/components/businessSettingsForm.js` que exporta una función de render y contiene: los cuatro inputs con sus `maxLength` actuales (150/200/30/500), el cuadro de error, el botón «Guardar configuración», la carga con `settingsService.get()` y el guardado con `settingsService.update()`. Se conservan literalmente el texto «Nombre, dirección y teléfono son obligatorios.», el `notify` de éxito y el manejo de errores; la carga sin configuración previa sigue siendo silenciosa y el texto «Sin configuración previa: el formulario queda listo para crearla.» permanece como comentario, no como mensaje visible. Se descartó copiar el código en `settings.js` porque duplicaría reglas y permitiría divergencias; también se descartó dejar el formulario en `profile.js` e importarlo desde allí porque acoplaría la configuración al perfil.
2. **Página nueva delgada.** `frontend/js/pages/settings.js` usa `section('Configuración', ...)` con el mismo sistema visual (`card`, `field`, `button`) y solo agrega el componente extraído. No define campos propios, no llama al servicio directamente y no cambia estilos globales. Si hace falta algún estilo, se agrega una regla mínima sin alterar las existentes.
3. **Perfil sin rama administrativa.** Se eliminan de `profile.js` el import de `settingsService`, la importación de `hasRole` (si queda sin uso) y todo el bloque `if (hasRole('admin'))`. Quedan intactos el orden de las tarjetas, los datos personales, la edición de nombre/apellido y el cambio de contraseña. `getUser()` sigue siendo la fuente de los datos del perfil.
4. **Registro de ruta con rol.** `app.js` registra `/settings` con `{ render: settings, roles: ['admin'] }`. El router existente resuelve la sesión, verifica `hasRole(...roles)`, notifica «No tenés permiso para acceder a esa sección.» y navega a `/dashboard` antes de crear el contenido. No se modifica `router.js`: la defensa ya existe y se reutiliza. La comprobación es de interfaz; la autoridad sigue siendo el backend.
5. **Menú con la misma definición de rol.** Se inserta `{ path: '/settings', label: 'Configuración', icon: ... , roles: ['admin'] }` justo después de «Mi perfil» en `NAV_ITEMS`. `renderShell()` ya oculta el ítem para `seller` y usa el `path` para el encabezado activo, así que no se cambia su lógica. Se elige un icono del mismo conjunto unicode usado por los demás ítems, sin nueva dependencia.
6. **Backend y contratos intactos.** `settingsService.get()/update()` no se modifican. El componente continúa enviando exactamente `{ name, address, phone }` y agregando `footer` solo cuando no está vacío, por lo que `PATCH` sigue subjecto a `authorize('admin')` + CSRF y `GET` sigue autenticado. No se publica operación nueva en OpenAPI ni se cambian los conteos 55/42: la documentación existente ya describe ambos endpoints.
7. **Pruebas con DOM falso y regresión.** Se reutiliza el patrón de `tests/unit/frontendSectionActions.test.js` para verificar el menú por rol, la navegación directa de seller, la carga/guardado del componente, la ausencia del formulario en perfil y la conservación del snapshot histórico. Las suites backend de `businessSettingsRoutes` y `ticketHistory` se ejecutan sin cambios como regresión de permisos e historicidad.

## Risks / Trade-offs

- **[Guardián solo en cliente]** → Un usuario podría manipular el DOM o el bundle; se mitiga porque el backend ya exige `admin` y CSRF para `PATCH`. El bloqueo de `#/settings` es una medida de interfaz, no la autorización definitiva.
- **[Cambio de ubicación del formulario]** → Podría parecer una pérdida de funcionalidad para el admin; se mitiga con el ítem nuevo del menú, el título activo «Configuración» y pruebas de carga/guardado desde la nueva ruta.
- **[Duplicación accidental al extraer]** → Se mitiga moviendo el bloque completo y dejando `settings.js` como página delgada; una prueba compara que el texto y los cuatro campos aparecen una sola vez.
- **[Deriva de estilos]** → Se reutilizan `section`, `card`, `field` y `button`; no se crea un sistema visual paralelo.
- **[Verificación visual pendiente]** → Las pruebas con DOM falso no sustituyen al navegador; el change queda sin archivar hasta que el usuario confirme visualmente menú, ruta y formulario.

## Migration Plan

Despliegue solo de frontend: publicar el componente, la página, el registro de ruta y el ítem del menú. No hay migración de datos ni cambio de variables de entorno. Rollback: revertir esos archivos devuelve el formulario a «Mi perfil» y elimina la ruta nueva; los documentos `BusinessSettings` y los tickets no se ven afectados porque el backend y los contratos no cambian. Después del despliegue se ejecutan las pruebas focales y la regresión; el archivado queda condicionado a la comprobación visual.

## Open Questions

Ninguna. El usuario ya definió el nombre, la ubicación del menú, la ruta, los campos y la restricción por rol.
