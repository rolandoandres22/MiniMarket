# Spec Delta

## ADDED Requirements

### Requirement: Ruta aditiva de búsqueda por prefijo de barcode

El sistema SHALL ofrecer `GET /api/products/search/barcode?barcode=...` para coincidencia parcial por prefijo sobre `Product.barcodeNormalized`, sin modificar `GET /api/products/search` ni `GET /api/products/barcode/:code`. SHALL normalizar `barcode` con `trim()`, NFKC y `toUpperCase()`, conservar ceros iniciales y escapar metacaracteres de expresión regular para tratarlos como texto literal.

#### Scenario: Coincidencia parcial por código normalizado
- **GIVEN** productos con `barcodeNormalized` `AB-100`, `AB-200` y `CD-300`
- **WHEN** se solicita `GET /api/products/search/barcode?barcode=ab-1`
- **THEN** se devuelve `AB-100` y no se devuelven los otros dos

#### Scenario: Ceros iniciales significativos
- **GIVEN** productos con códigos `000123` y `123`
- **WHEN** se busca `barcode=00012`
- **THEN** solo aparece `000123`

#### Scenario: Solo coincidencias por prefijo
- **GIVEN** productos con códigos `AB-100`, `AB-200` y `XXAB-100`
- **WHEN** se solicita `barcode=AB-1`
- **THEN** aparece `AB-100` y no aparecen `AB-200` ni `XXAB-100`

#### Scenario: Metacaracteres tratados como texto literal
- **GIVEN** un código persistido que contiene `-` y `_`
- **WHEN** se consulta con esos caracteres en `barcode`
- **THEN** solo coinciden como texto literal, sin interpretarlos como expresión regular

### Requirement: Alcance de resultados de la búsqueda por código

La búsqueda por prefijo de código SHALL incluir productos activos e inactivos salvo que se informe `isActive`, y SHALL NO generar códigos ficticios ni devolver productos sin código por esta ruta.

#### Scenario: Productos sin código quedan excluidos
- **GIVEN** un producto con `barcode: null` cuyo nombre contiene el término buscado
- **WHEN** se consulta la búsqueda parcial por código
- **THEN** el producto no aparece y debe encontrarse por nombre en `/api/products/search`

#### Scenario: Inactivos incluidos por omisión
- **GIVEN** un producto inactivo con código coincidente
- **WHEN** se busca por código sin enviar `isActive`
- **THEN** el producto aparece en los resultados

### Requirement: Validación y paginación de la búsqueda por código

El sistema SHALL exigir `barcode` de 1 a 64 caracteres tras normalizarlo, admitir solo `^[A-Z0-9_-]{1,64}$` y rechazar con `400 VALIDATION_ERROR` y detalle por campo un valor ausente, vacío, repetido, inválido o cualquier parámetro desconocido, incluido `q`. SHALL reutilizar el envelope `{ items, page, limit, total, totalPages }`, `page=1`, `limit` de `1..100`, orden `createdAt DESC, _id DESC` y `totalPages = ceil(total / limit)` sin tope oculto de catálogo.

#### Scenario: Barcode obligatorio y normalizado
- **GIVEN** `GET /api/products/search/barcode?barcode=%20ab-100%20`
- **WHEN** se valida la solicitud
- **THEN** se usa `AB-100` para la consulta y se responde `200`

#### Scenario: Barcode inválido o ausente
- **GIVEN** un `barcode` vacío, con acentos, con espacios internos o mayor a 64 caracteres, o ausente
- **WHEN** se valida la solicitud
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `barcode` y sin ejecutar la consulta

#### Scenario: q no admitido en la ruta de código
- **GIVEN** una solicitud a `/api/products/search/barcode` que incluye `q`
- **WHEN** se validan los parámetros
- **THEN** responde `400 VALIDATION_ERROR` con detalle para `q`, preservando la regla de ADR-034 de que `q` solo consulta `name` en `/api/products/search`

#### Scenario: Más de cien coincidencias
- **GIVEN** 250 productos con el mismo prefijo de código
- **WHEN** se solicita `page=2&limit=100`
- **THEN** `total` es `250`, `totalPages` es `3` y `items` contiene la segunda página, sin escanear el catálogo en el cliente

#### Scenario: Página posterior a la última
- **GIVEN** un filtro por código sin coincidencias en la página solicitada
- **WHEN** se consulta una página posterior a `totalPages`
- **THEN** responde `200` con `items: []` y la paginación solicitada

### Requirement: Seguridad y ausencia de efectos en la búsqueda por código

El sistema SHALL aplicar a la nueva ruta la autenticación, los roles `admin`/`seller` y la exención de CSRF de las consultas de productos. SHALL devolver la misma proyección pública que los demás listados y SHALL NO modificar `version`, `updatedAt`, stock, contadores técnicos, movimientos ni snapshots históricos.

#### Scenario: Consulta con sesión de seller
- **GIVEN** un seller autenticado y sin cabecera CSRF
- **WHEN** consulta la búsqueda parcial por código
- **THEN** la solicitud se procesa normalmente con `200`

#### Scenario: Consulta sin sesión o con rol ajeno
- **GIVEN** una solicitud sin cookie válida o con un rol no autorizado para productos
- **WHEN** consulta la búsqueda parcial por código
- **THEN** responde `401 UNAUTHORIZED` o `403 FORBIDDEN` según corresponda

#### Scenario: Sin campos técnicos ni escrituras
- **GIVEN** productos con `barcodeNormalized` y contadores técnicos persistidos
- **WHEN** se ejecuta la búsqueda por código
- **THEN** la respuesta omite campos técnicos y ningún producto, movimiento o snapshot cambia
