# Diseño: Catálogos de categorías y proveedores

## Contexto

`01-base` y `02-auth` están implementados, probados y archivados. Sus capacidades `base-servidor` y `autenticacion-usuarios` se consumen sin modificar: fábrica `createApp(options)`, middlewares globales, sobre de error, autenticación por cookie JWT, roles `admin`/`seller` y defensa CSRF de doble envío firmado (ADR-001).

`03-catalogos` entrega los catálogos que `04-productos` usará como dependencia. No existe aún el modelo `Product`, por lo que la regla "categoría con productos activos no se desactiva" se resuelve aquí mediante un puerto de consulta inyectable y se prueba con dobles. El puerto es **fail-closed**: sin un adaptador real, la desactivación se rechaza; nunca se asume que no hay productos activos. La integración real y la coordinación de concurrencia quedan para `04-productos`. La advertencia sobre proveedores inactivos en pedidos queda para `08-pedidos`.

## Decisiones técnicas aplicadas

- No se expone `DELETE`; la baja es lógica mediante `PATCH .../status` con `{ "isActive": boolean }`. Ese campo no se acepta en `PATCH` de edición general: se rechaza con `400`.
- El puerto de productos activos es fail-closed: sin adaptador real, la desactivación se rechaza con `409 CONFLICT` y un detalle `{ field: 'isActive', message: 'Verificación de productos activos no disponible' }`. La desactivación permanece restringida hasta `04-productos`.
- Ambos roles pueden operar; toda mutación exige CSRF válido.
- Unicidad y normalización se resuelven en el modelo con campos derivados e índices únicos; la validación de entrada es explícita y separada del controlador.
- Se reutilizan los códigos de error de ADR-008 y el sobre de ADR-021; no se agrega `422`.
- No se requieren variables de entorno nuevas: verificar `.env.example` sin introducir cambios.

## Arquitectura y archivos previstos

| Capa | Archivo previsto | Responsabilidad |
|---|---|---|
| Modelos | `src/models/category.model.js`, `src/models/supplier.model.js` | Esquemas, campos derivados, índices, timestamps |
| Validación | `src/validators/category.validator.js`, `src/validators/supplier.validator.js` | Límites, tipos, normalización y formato de entrada; rechazo de `isActive` en edición general |
| Servicios | `src/services/category.service.js`, `src/services/supplier.service.js` | Reglas de negocio, guarda fail-closed, traducción de duplicados a `409` |
| Puerto | `src/services/activeProductQuery.js` y dobles en `tests/` | Consulta inyectable con tres resultados: `true`, `false` o `unavailable` |
| Controladores | `src/controllers/category.controller.js`, `src/controllers/supplier.controller.js` | HTTP delgado: `req.body`, `req.params`, `req.query` → servicio |
| Rutas | `src/routes/category.routes.js`, `src/routes/supplier.routes.js` | Seis rutas del contrato con autenticación y CSRF en mutaciones |
| Documentación | `src/docs/openapi.js` | Esquemas, parámetros, respuestas `201/200/400/401/403/404/409/500` |
| Pruebas | `tests/` | Unitarias de validación/normalización y de integración con la app de pruebas |

La inyección de dependencias sigue el patrón ya usado en 02 (`src/services/index.js` y opciones de `createApp`): el servicio de categorías recibe `hasActiveProducts(categoryId)`, que puede devolver `true`, `false` o `unavailable`. En 03 la implementación por defecto NO consulta una colección `Product` inexistente y devuelve `unavailable`: la ausencia de adaptador nunca se traduce en `false`. En pruebas se inyectan dobles explícitos para `true` y `false`. `04-productos` reemplazará la implementación por la consulta real sobre su modelo y coordinará la concurrencia con altas y activaciones de productos.

## Modelo de datos

### Category

| Campo | Tipo | Regla |
|---|---|---|
| `name` | String | Obligatorio, 1–100 caracteres. Se conserva tal como se envió para visualización |
| `nameNormalized` | String | Obligatorio, derivado, 1–100 caracteres. No se devuelve en respuestas; solo se usa para unicidad |
| `description` | String | Opcional, hasta 500 caracteres |
| `isActive` | Boolean | Obligatorio, default `true` |
| `createdAt`, `updatedAt` | Date | Timestamps automáticos |

Índices:

- `nameNormalized`: único global (`unique: true`), incluyendo inactivos. No se usa índice parcial.
- No se indexa `description` ni `name` original.

Normalización aplicada a `name` para obtener `nameNormalized`:

1. `trim` de extremos.
2. Unicode NFKC.
3. Conversión a minúsculas.
4. Colapso de secuencias de espacios internos a un solo espacio.

No se eliminan acentos: "Cafe" y "Café" son valores distintos. El índice se aplica al campo derivado, no al original. Un error de índice único se traduce en `409 CONFLICT` con un detalle que identifica `name`, sin exponer el valor ajeno ni datos internos.

### Supplier

| Campo | Tipo | Regla |
|---|---|---|
| `businessName` | String | Obligatorio, 1–150 caracteres. Sin unicidad |
| `cuit` | String | Opcional; 11 dígitos validados; sin guiones. Sin valor → ausencia |
| `phone` | String | Opcional, 1–30 caracteres. Sin unicidad |
| `email` | String | Opcional, formato válido, hasta 254 caracteres. Sin unicidad |
| `address` | String | Opcional, 1–200 caracteres |
| `notes` | String | Opcional, hasta 1000 caracteres |
| `isActive` | Boolean | Obligatorio, default `true` |
| `createdAt`, `updatedAt` | Date | Timestamps automáticos (decisión técnica ADR-026) |

Índices:

- `cuit`: único **parcial** condicionado a existencia y distinto de cadena vacía; alcanza también a proveedores inactivos.
- Los tres estados de ausencia (campo no enviado, `null`, `""`) se convierten en ausencia antes de persistir, de modo que no compiten entre sí ni con un CUIT informado.
- No se crean índices únicos sobre `businessName`, `email` ni `phone`.

Algoritmo de CUIT:

1. Si el valor está ausente, es `null` o es una cadena vacía/ solo espacios → ausencia.
2. Quitar guiones y espacios.
3. Exigir exactamente 11 dígitos numéricos.
4. Verificar el dígito verificador con la ponderación `5,4,3,2,7,6,5,4,3,2` sobre los primeros 10 dígitos: `resultado = 11 - (suma % 11)`; `11` → `0`, `10` → `9`, otro valor → ese valor; debe coincidir con el undécimo dígito.
5. Persistir solo los 11 dígitos.

Un CUIT inválido se rechaza con `400 VALIDATION_ERROR` antes de cualquier escritura. Un duplicado contra activo o inactivo se traduce en `409 CONFLICT`.

## Contrato HTTP

| Método | Ruta | Acción | Éxito |
|---|---|---|---|
| GET | `/api/categories` | Listado paginado | `200` |
| POST | `/api/categories` | Alta | `201` |
| GET | `/api/categories/:id` | Detalle | `200` |
| PATCH | `/api/categories/:id` | Editar datos | `200` |
| PATCH | `/api/categories/:id/status` | Baja/reactivación | `200` |
| GET | `/api/suppliers` | Listado paginado | `200` |
| POST | `/api/suppliers` | Alta | `201` |
| GET | `/api/suppliers/:id` | Detalle | `200` |
| PATCH | `/api/suppliers/:id` | Editar datos | `200` |
| PATCH | `/api/suppliers/:id/status` | Baja/reactivación | `200` |

No hay `DELETE`. Una solicitud `DELETE` a estas rutas cae en el middleware 404 global. `:id` inválido → `400`; `:id` válido inexistente → `404`.

### Parámetros de listado

| Parámetro | Tipo | Default | Validación |
|---|---|---|---|
| `page` | entero | `1` | `>= 1` |
| `limit` | entero | `20` | `1..100` |
| `isActive` | booleano textual | sin filtro | solo `"true"` o `"false"` |
| `q` | cadena | sin búsqueda | hasta 100 caracteres; vacío se ignora |

Respuesta: `{ items, page, limit, total, totalPages }`. Orden: `createdAt` descendente con desempate por `_id` ascendente para garantizar estabilidad. `totalPages` se calcula como `Math.ceil(total / limit)`; con `total = 0` es `0`. `total` se obtiene con la misma condición de filtro que `items` (no se usa un contador separado).

La búsqueda `q` es parcial e insensible a mayúsculas: sobre `name` en categorías; sobre `businessName` y `cuit` normalizado en proveedores. Se escapa el texto para evitar interpretación como expresión regular.

### Cuerpos de mutate

- Alta de categoría: `{ name, description?, isActive? }`.
- Edición de categoría: `{ name?, description? }`. Si llegara `isActive`, el validador responde `400 VALIDATION_ERROR` con detalle `{ field: 'isActive', message: ... }`; el estado no se modifica.
- Alta de proveedor: `{ businessName, cuit?, phone?, email?, address?, notes?, isActive? }`.
- Edición de proveedor: `{ businessName?, cuit?, phone?, email?, address?, notes? }`. Igual rechazo de `isActive` con `400`.
- Estado: solo `PATCH /api/categories/:id/status` y `PATCH /api/suppliers/:id/status` aceptan `{ isActive: boolean }`, obligatorio y exclusivo.

Los validadores rechazan campos desconocidos con `400` para evitar que un cliente envíe `nameNormalized` o intente alterar timestamps. La exclusividad de `/status` se documenta también en OpenAPI y se cubre con pruebas de los dos endpoints generales.

## Seguridad e integridad

- Autenticación: middleware `requireAuth` en las diez rutas; `admin` y `seller` autorizados en todas.
- CSRF: middleware existente de 02 en `POST` y `PATCH`; `403 FORBIDDEN` si la cabecera falta, está alterada, expirada o pertenece a otra sesión. `GET` queda exento.
- No se registran en logs tokens, cookies, contraseñas, `jti`, secretos ni cuerpos con datos sensibles. Los mensajes de conflicto no incluyen valores de otras empresas.
- Unicidad: se apoya en índices únicos de base de datos como última barrera ante concurrencia; la validación previa solo mejora el mensaje, no es la garantía. No se usa `countDocuments()` como control de unicidad.
- No se requieren transacciones Mongoose en 03: no hay movimientos de inventario ni escrituras múltiples dependientes. Las altas, ediciones y bajas son operaciones atómicas de un documento. La guarda de categoría es una lectura a través del puerto inyectable, sin prometer serialización con futuras altas de productos.
- Errores: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `429 RATE_LIMITED` heredado de 01, `500 INTERNAL_ERROR`. Sin `422`. `details` siempre arreglo de `{ field, message }`; `500` sin `stack`. La verificación no disponible usa `409 CONFLICT` con `details` `{ field: 'isActive', message: 'Verificación de productos activos no disponible' }`.

## Guarda de categoría y concurrencia

El servicio de categorías recibe `hasActiveProducts(categoryId)` como dependencia con tres resultados posibles: `true`, `false` o `unavailable`. En 03:

- La implementación por defecto devuelve `unavailable` y no consulta ni crea una colección `Product`. Nunca devuelve `false` por omisión: la falta de adaptador **no** significa "no hay productos activos".
- Las pruebas unitarias inyectan dobles que devuelven `true` o `false` para verificar el `409` y el `200`. Se agrega una prueba específica sin adaptador que verifica el `409` y la ausencia de escritura.
- El guarda se ejecuta antes de escribir `isActive: false`. Con `true` se lanza `409` por producto activo; con `unavailable` se lanza `409` con el detalle de verificación no disponible. En ambos casos no se modifica nada.
- Como consecuencia, mientras 03 no conecte el adaptador real, **toda desactivación de categorías está restringida**. Solo las pruebas con doble `false` pueden demostrar el camino de éxito.

Limitación declarada: esta construcción **no garantiza** que un producto pueda crearse o activarse en 04 mientras una categoría se desactiva al mismo tiempo. La integración real del adaptador, la invariante completa, su transacción y el control de concurrencia se implementarán en `04-productos`; hasta entonces la garantía NO se presenta como verificada en la evidencia del módulo.

## Proveedores inactivos

La baja de proveedor no elimina el documento, no reasigna `primarySupplier` y no altera productos ni pedidos. Un proveedor inactivo puede seguir referenciado. La advertencia al armar un pedido y la selección manual de otro proveedor activo son reglas de `08-pedidos`; en 03 solo se documenta la invariante de conservación de referencias.

## Pruebas previstas

- Unitarias: normalización (NFKC, mayúsculas, espacios, acentos), límites de longitud, CUIT con/sin guiones y dígito verificador, ausencia de CUIT, paginación y orden, traducción de errores de índice a `409`, guarda con doble `true`/`false`, rechazo `409` sin adaptador, rechazo `400` de `isActive` en edición general de categorías y proveedores.
- Integración con Supertest y `createApp(options)`: las diez rutas, permisos de ambos roles, `401` sin sesión, `403` sin CSRF, `400`, `404`, `409`, `200`/`201`, filtros y paginación. Los tests que requieran índices únicos reales se ejecutarán contra una base aislada derivada de la URI, según el patrón de ADR-023; si no hay Atlas disponible se informa la omisión, no se inventa aprobación.
- Contrato: `openapi.js` debe exponer los diez métodos con sus respuestas y esquemas; no debe contener `DELETE` ni `422`.

## Preguntas abiertas

Ninguna que bloquee la implementación. Los límites concretos de campos y la semántica de `q` fueron fijados en esta especificación y se registran en ADR-029. El comportamiento fail-closed del puerto y la exclusividad de `/status` se registran en ADR-027 y ADR-026. La ausencia de integración real del guarda y de la advertencia de proveedores se registra como dependencia diferida, no como decisión pendiente de 03.

## Registro de decisiones

ADR-024 (normalización y unicidad de categorías), ADR-025 (CUIT y unicidad parcial), ADR-026 (baja lógica, timestamps y referencias), ADR-027 (guarda de categoría y diferimiento a 04), ADR-028 (listados y orden estable), ADR-029 (límites, errores y CSRF), todos en `reference/07-registro-de-decisiones.md`.
