# Inventario de endpoints (propuesto; OpenAPI será el contrato definitivo)

| Método | Ruta | Acceso | Nota |
|---|---|---|---|
| POST | `/api/auth/login` | público | cookie JWT |
| POST | `/api/auth/logout` | autenticado | revoca jti |
| GET/PATCH | `/api/auth/me` | autenticado | perfil |
| PATCH | `/api/auth/change-password` | autenticado | contraseña propia |
| POST/GET | `/api/users` | admin | empleados |
| GET/PATCH | `/api/users/:id` | admin | empleado |
| PATCH | `/api/users/:id/password` | admin | revoca sesiones |
| PATCH | `/api/users/:id/status` | admin | revoca al desactivar |
| GET/POST | `/api/categories` | autenticado | consultas / altas |
| GET/PATCH | `/api/categories/:id` | autenticado | detalle / editar |
| PATCH | `/api/categories/:id/status` | autenticado | bloqueo si activos |
| GET/POST | `/api/suppliers` | autenticado | listado / altas |
| GET/PATCH | `/api/suppliers/:id` | autenticado | detalle / editar |
| PATCH | `/api/suppliers/:id/status` | autenticado | baja lógica |
| GET/POST | `/api/products` | autenticado | filtro / alta |
| GET | `/api/products/search?q=...` | autenticado | nombre parcial |
| GET | `/api/products/barcode/:code` | autenticado | exacto |
| GET/PATCH | `/api/products/:id` | autenticado | detalle / editar |
| PATCH | `/api/products/:id/status` | autenticado | validar pedidos |
| GET | `/api/inventory/stock` | autenticado | consulta |
| GET | `/api/inventory/movements` | autenticado | historial |
| POST | `/api/inventory/entries` | autenticado | idempotente |
| POST | `/api/inventory/adjustments` | autenticado | motivo obligatorio |
| POST | `/api/sales/preview` | autenticado | no persiste; retorna revisionToken/versiones |
| POST/GET | `/api/sales` | autenticado | confirma idempotente / lista |
| GET | `/api/sales/:id` | autenticado | detalle |
| PATCH | `/api/sales/:id/cancel` | según dueño/admin | una sola vez |
| GET | `/api/sales/:id/ticket` | autenticado | PDF no fiscal |
| GET | `/api/purchase-orders/suggestions` | admin | agrupado por proveedor |
| POST/GET | `/api/purchase-orders` | admin | borrador / lista |
| GET/PATCH | `/api/purchase-orders/:id` | admin | detalle / edición restringida |
| PATCH | `/api/purchase-orders/:id/confirm` | admin | pending |
| POST | `/api/purchase-orders/:id/receipts` | admin | idempotente y transaccional |
| PATCH | `/api/purchase-orders/:id/close` | admin | cierre manual con motivo |
| PATCH | `/api/purchase-orders/:id/cancel` | admin | si sin recepción |
| GET | `/api/reports/sales` | admin | rango fechas |
| GET | `/api/reports/top-products` | admin | aggregations |
| GET | `/api/reports/low-stock` | admin | stock + pendientes |
| GET | `/api/business-settings` | autenticado | datos |
| PATCH | `/api/business-settings` | admin | editar |

Swagger debe especificar para **cada endpoint**: parámetros `req.params`, `req.query`, body, response 2xx y 4xx/5xx, cookies, requisitos de autorización y ejemplos. API preparada para cliente futuro; no generar frontend. Peticiones de mutación sensibles deben exigir defensa CSRF compatible con cookies. Idempotency-Key en operaciones comerciales indicadas.
