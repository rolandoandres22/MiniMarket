# categorias-proveedores Specification

## Purpose

Define el contrato observable de los catálogos de categorías y proveedores de MiniMarket API: alta, consulta, edición y baja lógica con autenticación, CSRF, validaciones, unicidad, listados paginados y conservación de referencias históricas para los módulos comerciales posteriores.

## Requirements

### Requirement: Campos y valores por defecto de Category
El sistema SHALL registrar cada categoría con `name` obligatorio, `description` opcional, `isActive` con valor por defecto `true`, `createdAt` y `updatedAt`. SHALL conservar `name` para visualización y SHALL guardar por separado el valor normalizado en `nameNormalized`, que SHALL NO devolverse en las respuestas de la API.

#### Scenario: Alta de categoría con valores por defecto
- **GIVEN** un usuario autenticado con rol `admin` o `seller`
- **WHEN** crea una categoría con `name` "Bebidas" sin `description` ni `isActive`
- **THEN** responde `201` con `name` "Bebidas", `isActive` `true`, `createdAt` y `updatedAt`

#### Scenario: El nombre original se conserva para visualización
- **GIVEN** una solicitud de alta con `name` "  Lácteos  "
- **WHEN** la categoría se crea correctamente
- **THEN** `name` se devuelve tal como se envió y `nameNormalized` es "lácteos"

### Requirement: Normalización y unicidad global del nombre de categoría
El sistema SHALL normalizar `name` con `trim`, Unicode NFKC, conversión a minúsculas y colapso de espacios internos, manteniendo la distinción entre caracteres acentuados y no acentuados. SHALL aplicar unicidad sobre `nameNormalized` que incluya categorías inactivas.

#### Scenario: Nombres iguales tras normalizar se rechazan
- **GIVEN** una categoría con `nameNormalized` "bebidas gaseosas"
- **WHEN** se crea otra con `name` "  Bebidas   GASEOSAS "
- **THEN** responde `409` con código `CONFLICT` y no se crea la segunda categoría

#### Scenario: La normalización no elimina acentos
- **GIVEN** una categoría con `name` "Cafe"
- **WHEN** se crea otra con `name` "Café"
- **THEN** ambas se aceptan porque "cafe" y "café" son valores normalizados distintos

#### Scenario: La unicidad incluye categorías inactivas
- **GIVEN** una categoría inactiva con `nameNormalized` "congelados"
- **WHEN** se crea otra con `name` "Congelados"
- **THEN** responde `409` y la categoría inactiva permanece sin cambios

### Requirement: Validación de campos de Category
El sistema SHALL exigir `name` no vacío de hasta 100 caracteres y SHALL aceptar `description` opcional de hasta 500 caracteres. Todo cuerpo inválido SHALL responderse con `400` y código `VALIDATION_ERROR`.

#### Scenario: Name obligatorio
- **GIVEN** una solicitud de alta sin `name` o con `name` vacío
- **WHEN** se envía a `POST /api/categories`
- **THEN** responde `400` con un detalle de validación para `name`

#### Scenario: Longitudes máximas de categoría
- **GIVEN** un `name` de 101 caracteres o una `description` de 501 caracteres
- **WHEN** se intenta crear o editar la categoría
- **THEN** responde `400` y no se persiste el cambio

### Requirement: Campos y valores por defecto de Supplier
El sistema SHALL registrar cada proveedor con `businessName` obligatorio, `cuit`, `phone`, `email`, `address` y `notes` opcionales, `isActive` con valor por defecto `true`, `createdAt` y `updatedAt`. El sistema SHALL NO exigir unicidad de `businessName`, `email` ni teléfono.

#### Scenario: Alta de proveedor con datos mínimos
- **GIVEN** un usuario autenticado
- **WHEN** crea un proveedor solo con `businessName` "Distribuidora Norte"
- **THEN** responde `201` con `cuit`, `phone`, `email`, `address` y `notes` ausentes o `null`, `isActive` `true` y timestamps

#### Scenario: Razones sociales y contactos repetidos son válidos
- **GIVEN** un proveedor con `businessName` "Distribuidora Norte" y `email` "ventas@example.com"
- **WHEN** se crea otro con el mismo `businessName`, el mismo `email` y el mismo `phone`
- **THEN** ambos se crean con `201` y no se devuelve `409`

### Requirement: Validación de campos de Supplier
El sistema SHALL exigir `businessName` no vacío de hasta 150 caracteres; SHALL aceptar `phone` de 1 a 30, `email` con formato válido de hasta 254, `address` de 1 a 200 y `notes` de hasta 1000 caracteres. Todo cuerpo inválido SHALL responderse con `400`.

#### Scenario: BusinessName obligatorio
- **GIVEN** una solicitud sin `businessName` o con `businessName` vacío
- **WHEN** se envía a `POST /api/suppliers`
- **THEN** responde `400` con un detalle de validación para `businessName`

#### Scenario: Longitudes y formatos inválidos de proveedor
- **GIVEN** un `phone` de 31 caracteres, un `address` de 201, `notes` de 1001 o un `email` sin formato válido
- **WHEN** se intenta crear o editar el proveedor
- **THEN** responde `400` y no se persiste el cambio

### Requirement: Formato y dígito verificador de CUIT
El sistema SHALL aceptar CUIT con o sin guiones, SHALL normalizarlo a exactamente 11 dígitos y SHALL validar el dígito verificador. Un CUIT inválido SHALL rechazarse con `400`, sin crear ni modificar el proveedor.

#### Scenario: CUIT con guiones se normaliza
- **GIVEN** una solicitud con `cuit` "20-12345678-6" con dígito verificador válido
- **WHEN** se crea el proveedor
- **THEN** responde `201` y el CUIT almacenado es "20123456786"

#### Scenario: Dígito verificador inválido
- **GIVEN** un `cuit` de 11 dígitos cuyo dígito verificador no corresponde
- **WHEN** se envía al crear o editar un proveedor
- **THEN** responde `400` con un detalle de validación para `cuit`

#### Scenario: Longitud incorrecta de CUIT
- **GIVEN** un `cuit` con menos o más de 11 dígitos después de quitar guiones
- **WHEN** se intenta crear el proveedor
- **THEN** responde `400` y no se persiste el proveedor

### Requirement: Unicidad de CUIT informado y estado de ausencia
El sistema SHALL aplicar unicidad sobre el CUIT normalizado solo cuando esté informado, incluyendo proveedores inactivos. `cuit` ausente, `null` o cadena vacía SHALL normalizarse a un único estado de ausencia que permite múltiples proveedores.

#### Scenario: CUIT duplicado con distinto formato
- **GIVEN** un proveedor con `cuit` "20123456786"
- **WHEN** se crea otro con `cuit` "20-12345678-6"
- **THEN** responde `409` con código `CONFLICT` y no se crea el segundo proveedor

#### Scenario: Duplicado contra proveedor inactivo
- **GIVEN** un proveedor inactivo con `cuit` "20123456786"
- **WHEN** se crea otro con el mismo CUIT
- **THEN** responde `409` y el proveedor inactivo permanece sin cambios

#### Scenario: Múltiples proveedores sin CUIT
- **GIVEN** proveedores existentes sin `cuit`, con `cuit` `null` y con `cuit` ""
- **WHEN** se crea otro proveedor sin `cuit`
- **THEN** responde `201` porque los tres estados de ausencia se tratan como el mismo valor no único

### Requirement: Endpoints y permisos de categorías
El sistema SHALL exponer `GET /api/categories`, `POST /api/categories`, `GET /api/categories/:id`, `PATCH /api/categories/:id` y `PATCH /api/categories/:id/status`, exigiendo sesión válida y admitiendo los roles `admin` y `seller`.

#### Scenario: Seller opera categorías
- **GIVEN** una sesión válida con rol `seller`
- **WHEN** crea, consulta, edita y desactiva categorías en las rutas del contrato
- **THEN** cada operación se autoriza y responde `201` o `200` según corresponda

#### Scenario: Admin opera categorías
- **GIVEN** una sesión válida con rol `admin`
- **WHEN** crea, consulta, edita y reactiva categorías
- **THEN** cada operación se autoriza con el mismo contrato que para `seller`

#### Scenario: Solicitud sin sesión válida
- **GIVEN** una solicitud a cualquier ruta de categorías sin cookie de sesión válida
- **WHEN** se envía
- **THEN** responde `401` con código `UNAUTHORIZED`

### Requirement: Endpoints y permisos de proveedores
El sistema SHALL exponer `GET /api/suppliers`, `POST /api/suppliers`, `GET /api/suppliers/:id`, `PATCH /api/suppliers/:id` y `PATCH /api/suppliers/:id/status`, exigiendo sesión válida y admitiendo los roles `admin` y `seller`.

#### Scenario: Seller opera proveedores
- **GIVEN** una sesión válida con rol `seller`
- **WHEN** crea, consulta, edita y desactiva proveedores en las rutas del contrato
- **THEN** cada operación se autoriza y responde `201` o `200` según corresponda

#### Scenario: Admin opera proveedores
- **GIVEN** una sesión válida con rol `admin`
- **WHEN** crea, consulta, edita y reactiva proveedores
- **THEN** cada operación se autoriza con el mismo contrato que para `seller`

#### Scenario: Consulta de recurso inexistente
- **GIVEN** un `:id` con formato válido que no corresponde a ningún registro
- **WHEN** se solicita `GET /api/categories/:id` o `GET /api/suppliers/:id`
- **THEN** responde `404` con código `NOT_FOUND`

#### Scenario: Identificador con formato inválido
- **GIVEN** un `:id` que no es un identificador válido
- **WHEN** se usa en cualquier ruta con parámetro
- **THEN** responde `400` con código `VALIDATION_ERROR` y no `500`

### Requirement: Protección CSRF en mutaciones de catálogos
El sistema SHALL exigir un token CSRF válido de `02-auth` en `POST` y `PATCH` de categorías y proveedores. Un token ausente, alterado, expirado o de otra sesión SHALL responderse con `403` y código `FORBIDDEN`. Las consultas `GET` SHALL NO exigirlo.

#### Scenario: Mutación sin token CSRF
- **GIVEN** una sesión válida y un cuerpo válido
- **WHEN** se envía `POST /api/categories` sin la cabecera `X-CSRF-Token`
- **THEN** responde `403` y no se crea la categoría

#### Scenario: Token CSRF de otra sesión
- **GIVEN** un token CSRF válido emitido para una sesión distinta
- **WHEN** se usa en `PATCH /api/suppliers/:id/status`
- **THEN** responde `403` y el proveedor no se modifica

#### Scenario: Consulta GET sin token CSRF
- **GIVEN** una sesión válida
- **WHEN** se solicita `GET /api/categories`
- **THEN** responde `200` sin exigir cabecera `X-CSRF-Token`

### Requirement: Baja lógica y reactivación sin cascadas
El sistema SHALL realizar la baja mediante `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status` con cuerpo `{ "isActive": boolean }`, permitiendo desactivar y reactivar. SHALL NO exponer `DELETE`, SHALL NO borrar documentos ni SHALL reasignar referencias automáticamente. El estado SHALL cambiarse solo por esas rutas.

#### Scenario: Desactivación de categoría
- **GIVEN** una categoría activa y un adaptador inyectado que informa que no hay productos activos
- **WHEN** se envía `{ "isActive": false }` a su ruta de estado
- **THEN** responde `200` con `isActive` `false`, sin eliminar la categoría

#### Scenario: Reactivación de proveedor
- **GIVEN** un proveedor inactivo
- **WHEN** se envía `{ "isActive": true }` a su ruta de estado
- **THEN** responde `200` con `isActive` `true` y se conserva el mismo identificador

#### Scenario: Cuerpo de estado inválido
- **GIVEN** un cuerpo sin `isActive` o con un valor que no es booleano
- **WHEN** se envía a una ruta `PATCH .../status`
- **THEN** responde `400` y el estado no cambia

#### Scenario: No se expone borrado físico
- **GIVEN** el contrato publicado en OpenAPI
- **WHEN** se buscan operaciones `DELETE` para categorías o proveedores
- **THEN** no existe ninguna y una solicitud `DELETE` a esas rutas responde `404`

### Requirement: Cambio de estado exclusivamente por las rutas /status
El sistema SHALL aceptar `isActive` como campo opcional en el alta y, para toda modificación de estado, solo en `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status`, con cuerpo `{ "isActive": boolean }`. `PATCH /api/categories/:id` y `PATCH /api/suppliers/:id` SHALL rechazar `isActive` con `400 VALIDATION_ERROR` y un detalle para ese campo, aunque el resto del cuerpo sea válido.

#### Scenario: Edición general de categoría con isActive
- **GIVEN** una categoría existente con `isActive` `true` y un cuerpo `{ "name": "Bebidas", "isActive": false }`
- **WHEN** se envía a `PATCH /api/categories/:id`
- **THEN** responde `400` con detalle de validación para `isActive` y la categoría conserva `isActive` `true`

#### Scenario: Edición general de proveedor con isActive
- **GIVEN** un proveedor existente con `isActive` `true` y un cuerpo `{ "notes": "Nueva observación", "isActive": false }`
- **WHEN** se envía a `PATCH /api/suppliers/:id`
- **THEN** responde `400` con detalle de validación para `isActive` y el proveedor conserva `isActive` `true`

### Requirement: Guarda de categoría con productos activos
El sistema SHALL rechazar con `409` la desactivación de una categoría que tenga al menos un producto activo asociado. En 03 la comprobación SHALL realizarse contra una fuente inyectable y probarse con dobles que devuelvan `true` o `false`, sin crear el modelo `Product` ni acceder a una colección inexistente.

#### Scenario: Producto activo bloquea la baja
- **GIVEN** una fuente inyectada que informa un producto activo en la categoría
- **WHEN** se envía `{ "isActive": false }` a `PATCH /api/categories/:id/status`
- **THEN** responde `409` con código `CONFLICT`, sin modificar la categoría ni el producto

#### Scenario: Solo productos inactivos permiten la baja
- **GIVEN** una fuente inyectada que informa que todos los productos asociados están inactivos
- **WHEN** se desactiva la categoría
- **THEN** responde `200` y los productos permanecen sin cambios

#### Scenario: Integración real y concurrencia diferidas a 04-productos
- **GIVEN** que 03 no define el modelo `Product`
- **WHEN** se evalúa la garantía completa frente a creación y activación concurrente de productos
- **THEN** se registra como responsabilidad de `04-productos` y NO se declara verificada en 03

### Requirement: Fail-closed sin adaptador de productos activos
La ausencia de un adaptador real SHALL NO interpretarse como ausencia de productos activos. Si la verificación no está disponible, el sistema SHALL rechazar la desactivación con `409 CONFLICT` y el detalle `{ field: "isActive", message: "Verificación de productos activos no disponible" }`, sin modificar datos.

#### Scenario: Sin adaptador real la desactivación se rechaza
- **GIVEN** una categoría activa y la ausencia del adaptador de consulta de productos activos
- **WHEN** se envía `{ "isActive": false }` a `PATCH /api/categories/:id/status`
- **THEN** responde `409 CONFLICT` con el detalle de verificación no disponible
- **AND** la categoría conserva `isActive` `true` y no se escribe ningún cambio
- **AND** la desactivación permanece restringida hasta que `04-productos` conecte el adaptador real

### Requirement: Proveedores inactivos y referencias históricas
El sistema SHALL permitir desactivar proveedores referenciados, conservando el documento, sus ObjectIds y las referencias históricas. SHALL NO reasignar proveedores principales ni modificar productos, ventas o pedidos al desactivar un proveedor.

#### Scenario: Baja de proveedor referenciado
- **GIVEN** un proveedor referenciado como principal por productos y por pedidos históricos
- **WHEN** se desactiva mediante su ruta de estado
- **THEN** responde `200`, el documento sigue existiendo y las referencias conservan su ObjectId
- **AND** no se reasigna el proveedor principal ni se modifica producto o pedido alguno

#### Scenario: Advertencia en pedidos diferida a 08-pedidos
- **GIVEN** un proveedor inactivo que figura como principal
- **WHEN** se evalúa el flujo de creación de pedidos
- **THEN** la advertencia y la elección de otro proveedor activo se registran como responsabilidad de `08-pedidos` y no se implementan en 03

#### Scenario: Cambios de catálogo no reescriben históricos
- **GIVEN** ventas o pedidos ya confirmados que referencian categorías y proveedores
- **WHEN** se edita o desactiva un catálogo
- **THEN** los documentos históricos conservan sus identificadores y datos originales

### Requirement: Listados paginados de catálogos
El sistema SHALL responder `GET /api/categories` y `GET /api/suppliers` con `{ items, page, limit, total, totalPages }`, usando `page` por defecto `1` y `limit` por defecto `20` con máximo `100`. SHALL validar los parámetros y responder `400` cuando sean inválidos.

#### Scenario: Valores por defecto
- **GIVEN** una solicitud sin parámetros de consulta
- **WHEN** se lista cualquiera de los dos catálogos
- **THEN** responde `200` con `page` `1`, `limit` `20`, `items` con hasta 20 registros y `totalPages` coherente con `total`

#### Scenario: Paginación explícita válida
- **GIVEN** 250 registros activos
- **WHEN** se solicita `page=3&limit=100`
- **THEN** responde `200` con `page` `3`, `limit` `100`, `total` `250` y `totalPages` `3`

#### Scenario: Límite fuera de rango
- **GIVEN** `limit=101`, `limit=0`, `page=0` o valores no numéricos
- **WHEN** se envían en la consulta
- **THEN** responde `400` con código `VALIDATION_ERROR` y un detalle por parámetro inválido

#### Scenario: Orden estable entre solicitudes
- **GIVEN** un catálogo con varios registros
- **WHEN** se repite la misma consulta sin cambios en los datos
- **THEN** `items` se devuelve en el mismo orden, por `createdAt` descendente con desempate por identificador

### Requirement: Filtro por estado y búsqueda opcional
El sistema SHALL aceptar `isActive` con valores booleanos `"true"` o `"false"` y `q` como cadena opcional de hasta 100 caracteres. `q` SHALL buscar de forma parcial e insensible a mayúsculas en `name` de categorías y en `businessName` y CUIT normalizado de proveedores.

#### Scenario: Filtrar inactivos
- **GIVEN** categorías activas e inactivas
- **WHEN** se solicita `GET /api/categories?isActive=false`
- **THEN** `items` contiene solo inactivos y `total` refleja ese filtro

#### Scenario: Búsqueda por texto
- **GIVEN** proveedores con razones sociales distintas
- **WHEN** se solicita `GET /api/suppliers?q=norte`
- **THEN** `items` contiene solo los que coinciden parcialmente e insensible a mayúsculas

#### Scenario: Búsqueda vacía o excedida
- **GIVEN** `q` con más de 100 caracteres
- **WHEN** se envía en la consulta
- **THEN** responde `400`; si `q` está vacío se ignora y se aplica el listado normal

### Requirement: Respuestas HTTP y sobre de error
El sistema SHALL usar `201` para altas, `200` para consultas y actualizaciones, `400` para validación, `401` para sesión inválida, `403` para permisos o CSRF, `404` para recurso inexistente, `409` para conflicto —duplicado, categoría con productos activos o verificación no disponible— y `500` para fallo inesperado. SHALL reutilizar el sobre `{ error: { code, message, details: [] } }` de `02-auth`, con detalles `{ field, message }`, y SHALL NO introducir `422`.

#### Scenario: Error de validación con detalles
- **GIVEN** un cuerpo con campos inválidos
- **WHEN** se envía a una ruta de alta
- **THEN** responde `400` con `error.code` `VALIDATION_ERROR` y `error.details` como arreglo

#### Scenario: Conflicto de negocio
- **GIVEN** un CUIT duplicado, una categoría con productos activos o la verificación de productos no disponible
- **WHEN** se intenta la operación
- **THEN** responde `409` con `error.code` `CONFLICT`, sin introducir `422`

#### Scenario: Fallo inesperado sin datos sensibles
- **GIVEN** un error no controlado durante una consulta
- **WHEN** el middleware global lo procesa
- **THEN** responde `500` con `error.code` `INTERNAL_ERROR`, sin `stack`, tokens, cookies ni secretos
