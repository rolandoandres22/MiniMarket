# Spec Delta

## Purpose

Define la organización de la interfaz web para la configuración del comercio, separándola del perfil del usuario y restringiendo su acceso a administradores, sin alterar los contratos HTTP ni los datos históricos ya persistidos.

## ADDED Requirements

### Requirement: Pantalla de configuración del negocio

El sistema SHALL exponer una pantalla independiente en `#/settings` que contenga el formulario existente de datos del negocio con `name`, `address`, `phone`, `footer` y el botón «Guardar configuración». La pantalla SHALL cargar y guardar mediante `GET/PATCH /api/business-settings` con el mismo comportamiento, validaciones y mensajes vigentes, sin agregar ni quitar campos.

#### Scenario: Administrador abre la configuración

- **GIVEN** un administrador autenticado con configuración del negocio guardada
- **WHEN** navega a `#/settings`
- **THEN** se muestra el formulario con los cuatro campos existentes y el botón «Guardar configuración»
- **AND** los campos se cargan con los valores vigentes devueltos por `GET /api/business-settings`

#### Scenario: Configuración aún no creada

- **GIVEN** un administrador autenticado y una respuesta `404` de `GET /api/business-settings`
- **WHEN** se renderiza `#/settings`
- **THEN** la carga falla silenciosamente, como en el formulario original, y el formulario queda listo para crear la configuración
- **AND** no se inventan datos comerciales ni valores por defecto

#### Scenario: Guardado desde la nueva pantalla

- **GIVEN** un administrador autenticado con el formulario cargado
- **WHEN** modifica campos y pulsa «Guardar configuración»
- **THEN** se envía `PATCH /api/business-settings` con el mismo cuerpo y validaciones de siempre
- **AND** se muestran los mismos mensajes de éxito y error que mostraba el formulario anterior

### Requirement: Separación de Mi perfil

La pantalla «Mi perfil» SHALL conservar para `admin` y `seller` los datos personales, la edición de `firstName` y `lastName` y el cambio de contraseña. SHALL NO mostrar el formulario «Datos del negocio (tickets)» ni el botón «Guardar configuración». Las operaciones de perfil SHALL conservar su comportamiento actual.

#### Scenario: Perfil del administrador sin formulario de negocio

- **GIVEN** un administrador autenticado
- **WHEN** abre `#/profile`
- **THEN** ve sus datos personales, la edición de nombre y apellido y el cambio de contraseña
- **AND** no ve el formulario «Datos del negocio (tickets)» ni el botón «Guardar configuración»

#### Scenario: Perfil del vendedor sin formulario de negocio

- **GIVEN** un vendedor autenticado
- **WHEN** abre `#/profile`
- **THEN** conserva los mismos datos personales, edición de nombre y apellido y cambio de contraseña
- **AND** tampoco ve el formulario ni el botón de configuración del negocio

#### Scenario: Edición de perfil y contraseña intactas

- **GIVEN** un usuario autenticado en `#/profile`
- **WHEN** guarda nombre y apellido o cambia su contraseña
- **THEN** las operaciones siguen usando las rutas de perfil y contraseña vigentes con el mismo resultado
- **AND** no se modificarán su rol, estado ni email como consecuencia de esas ediciones

### Requirement: Acceso restringido por rol

El sistema SHALL mostrar «Configuración» en el menú lateral solo a `admin`, debajo de «Mi perfil». La ruta `#/settings` SHALL estar protegida por el rol del usuario autenticado: un `seller` NO SHALL acceder aunque escriba la URL directamente; el sistema SHALL redirigirlo a `/dashboard` con un aviso. Ocultar el menú NO SHALL ser la única defensa.

#### Scenario: Administrador ve la opción en el menú

- **GIVEN** un administrador autenticado
- **WHEN** se renderiza la navegación lateral
- **THEN** la opción «Configuración» aparece inmediatamente debajo de «Mi perfil» y apunta a `#/settings`

#### Scenario: Vendedor no ve la opción en el menú

- **GIVEN** un vendedor autenticado
- **WHEN** se renderiza la navegación lateral
- **THEN** la opción «Configuración» no aparece
- **AND** «Mi perfil» sigue disponible para el vendedor

#### Scenario: Vendedor intenta navegación directa

- **GIVEN** un vendedor autenticado
- **WHEN** escribe `#/settings` directamente en la barra de direcciones
- **THEN** no se renderiza la pantalla de configuración
- **AND** el sistema redirige a `#/dashboard` y muestra un aviso de acceso no permitido

#### Scenario: Permisos del backend sin cambios

- **GIVEN** los contratos actuales de configuración del negocio
- **WHEN** se comparan antes y después de este cambio
- **THEN** `GET /api/business-settings` sigue exigiendo autenticación y `PATCH /api/business-settings` sigue exigiendo rol `admin` y CSRF
- **AND** no se agrega ni se quita ninguna operación HTTP

### Requirement: Conservación de datos comerciales e históricos

El guardado desde la nueva pantalla SHALL afectar solo al documento `BusinessSettings` vigente. SHALL NO reescribir snapshots de ventas, tickets ni movimientos de stock; los datos históricos SHALL conservarse aunque cambie posteriormente la configuración del comercio.

#### Scenario: Guardado sin alterar tickets históricos

- **GIVEN** una configuración guardada y una venta con ticket histórico que contiene su snapshot
- **WHEN** un administrador guarda cambios desde `#/settings`
- **THEN** el documento `BusinessSettings` vigente se actualiza con los mismos campos y reglas de siempre
- **AND** el snapshot de la venta y el ticket histórico permanecen idénticos

#### Scenario: Sin campos nuevos

- **GIVEN** el formulario de la nueva pantalla
- **WHEN** se comparan sus campos con el formulario original
- **THEN** solo contiene `name`, `address`, `phone` y `footer`
- **AND** no aparece ningún campo adicional ni desaparece uno existente
