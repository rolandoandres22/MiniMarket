# Proposal: filtros de categoría y proveedor en Productos

## Why

En `MiniMarket → Productos`, los selectores «Categoría» y «Proveedor» se crean vacíos en `render()` y solo se llenan dentro de `openForm()`, que se ejecuta al abrir el modal de alta o edición. Al entrar a la pantalla, el usuario ve únicamente «Todas las categorías» y «Todos los proveedores», por lo que no puede seleccionar ningún filtro y el backend nunca recibe `categoryId` ni `supplierId`. El filtrado en servidor ya está implementado y verificado (ADR-031/034); el defecto es de carga e intervención de las opciones en el frontend.

Además, las únicas peticiones de opciones usan `limit: 100` sin recorrer páginas. Aunque el contrato permite hasta 100 por página, un catálogo mayor quedaría truncado. La corrección debe cargar todas las páginas sin agregar endpoints ni cambiar contratos.

## What Changes

- Poblar los selects de filtro durante `render()` con `GET /api/categories` y `GET /api/suppliers`, recorriendo todas las páginas con el máximo contractual de 100 por página.
- Conservar la opción vacía existente como «Todas las categorías» / «Todos los proveedores»; al elegirla se elimina solo ese parámetro de la query, sin tocar los demás filtros.
- Mantener `currentParams()`, `toQuery()` y los endpoints vigentes (`/api/products` y `/api/products/search`): `categoryId`, `supplierId`, `isActive` y `q` siguen combinándose con AND en el backend. No se filtra la página actual en el navegador.
- Mantener el reinicio a la página 1 en cada cambio de filtro y los contadores `total`/`totalPages` que devuelve el envelope del backend.
- Notificar por separado un fallo al cargar categorías o proveedores, sin impedir que el listado de productos siga funcionando.
- No modificar el modal de alta/edición, precios, stock, movimientos, POS, ventas, pedidos, reportes, modelos, rutas, validadores, contratos OpenAPI ni variables de entorno.
- Agregar una suite DOM que cubra carga, selección individual y combinada, combinación con búsqueda y estado, eliminación individual, paginación y contadores, estado vacío, errores de carga y regresión de alta/edición/desactivación.

## Capabilities

### New Capabilities

- Ninguna.

### Modified Capabilities

- `productos-precios`: se agrega el requisito observable de que la pantalla Productos cargue y envíe los filtros de categoría y proveedor al listado paginado del backend, conservando los filtros de nombre y estado y las reglas ADR-031/034 ya aprobadas.

## Impact

- **Frontend:** `frontend/js/pages/products.js` únicamente; el componente compartido `selectInput()` y los servicios frontend no cambian.
- **Pruebas:** nuevo `tests/unit/frontendProductFilters.test.js` y ejecución de las suites existentes de formulario de productos, productos, OpenAPI y frontend.
- **Documentación:** los cuatro artefactos de este change, `README.md`, `modules/10-entrega.md` y `reference/07-registro-de-decisiones.md`.
- **Dependencias:** `04-productos` y `03-catalogos`, ya implementados. No se archivan ni modifican `07-tickets`, `12-dashboard-seller`, `13-stock-busqueda-productos`, `14-configuracion-seccion`, `15-low-stock-report-filter`, `16-pos-limpiar-busqueda` ni `17-backend-comentarios`. No hay commit, push ni deploy.
