# Proposal: Separación de la configuración del negocio

## Why

La pantalla «Mi perfil» del frontend mezcla los datos personales del usuario con el formulario «Datos del negocio (tickets)», aunque este último es una configuración general del comercio reservada al administrador. La ficha `modules/06-ventas.md` define `BusinessSettings` como documento único con `name`, `address`, `phone` y `footer?`, con `GET` autenticado y `PATCH` solo `admin` + CSRF; `modules/02-auth.md` define el perfil propio editable por cualquier usuario autenticado. Organizar esas responsabilidades en dos pantallas mejora la claridad sin tocar contratos ni datos.

Este cambio es independiente y posterior a `06-ventas`, `07-tickets`, `12-dashboard-seller` y `13-stock-busqueda-productos`. No modifica esos changes, los snapshots históricos de `Sale.businessSnapshot`, los tickets ya emitidos, la autenticación, el cambio de contraseña, Vercel ni las bases de datos.

## What Changes

- Crear una pantalla independiente `#/settings` con el formulario actual «Datos del negocio (tickets)», sus cuatro campos existentes (`name`, `address`, `phone`, `footer`) y el botón «Guardar configuración». La pantalla SHALL usar los servicios y contratos existentes de `GET/PATCH /api/business-settings` sin cambios de payload, validación ni mensajes.
- Agregar «Configuración» al menú lateral, debajo de «Mi perfil», visible solo para `admin`. La protección SHALL aplicarse también a la ruta: un `seller` que escriba `#/settings` directamente NO SHALL acceder; el router SHALL redirigirlo a `/dashboard` con un aviso, reutilizando la definición de roles ya existente.
- Quitar de «Mi perfil» únicamente el formulario de datos del negocio. La pantalla SHALL conservar para `admin` y `seller` los datos personales, la edición de nombre y apellido y el cambio de contraseña, con su comportamiento actual.
- Extraer el formulario de negocio a una unidad reutilizable para que perfil y configuración no dupliquen lógica de carga, guardado, validación ni errores. Solo cambia la ubicación de la misma interfaz.
- Mantener el backend intacto: `GET /api/business-settings` continúa autenticado y `PATCH` continúa restringido a `admin` con CSRF; no se agregan ni quitan endpoints, campos, índices ni escrituras sobre ventas o tickets.
- Actualizar pruebas focales y documentación afectada; no se archivará este change ni el change `13-stock-busqueda-productos` hasta verificar visualmente el resultado.

## Capabilities

### New Capabilities

- `configuracion-negocio-ui`: organización de la interfaz web de la configuración del comercio, separada del perfil personal y con acceso restringido a administradores, conservando los contratos HTTP y los datos históricos existentes.

### Modified Capabilities

- Ninguna. Los cambios son de composición y acceso de la interfaz; las reglas de `BusinessSettings`, autenticación, perfil y tickets se conservan.

## Impact

- **Frontend:** `frontend/js/pages/profile.js`, un componente nuevo para el formulario de negocio, una página nueva `frontend/js/pages/settings.js`, `frontend/js/app.js`, `frontend/js/components/layout.js` y estilos mínimos si son necesarios. `frontend/js/services/settingsService.js` se reutiliza sin cambios.
- **Backend:** ningún cambio en `src/routes/businessSettings.routes.js`, controladores, validadores, servicios, modelos ni `src/docs/openapi.js`. Los permisos vigentes se cubren con pruebas, no se redefinen.
- **Datos:** ninguna migración ni escritura nueva. Los documentos `BusinessSettings`, `Sale.businessSnapshot` y los tickets históricos quedan intactos salvo por la misma acción de guardado que ya existía en «Mi perfil».
- **Pruebas:** nuevas suites con DOM falso para menú por rol, navegación directa, carga/guardado, perfil sin formulario y tickets/snapshot conservados; luego regresión completa con `npm test`.
- **Documentación:** README y ficha de módulo afectada solo si es necesario para describir la nueva ruta; sin cambios en `.env.example`, Vercel ni bases.
