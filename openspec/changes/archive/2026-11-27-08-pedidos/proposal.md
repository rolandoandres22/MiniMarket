# Propuesta: Sugerencias, pedidos y recepciones

## Por qué

Formalizar el módulo 08 de MiniMarket API a partir de las fuentes aprobadas, sin extender el alcance ni alterar contratos ya cerrados. La auditoría previa concluyó que la planificación existente era estructuralmente válida pero insuficiente para implementación: este cambio convierte esa planificación en requisitos verificables, decisiones trazables y tareas por incrementos.

Este documento **no implementa código**. La implementación se realizará en los incrementos P1–P7 descritos en `tasks.md`, previa autorización.

## Fuentes y autoridad

- `reference/01-requisitos.md:9-13`: proveedores, productos, reposición, pedidos y permisos.
- `reference/03-contratos-api.md:33-39`: inventario canónico de los siete endpoints de `purchase-orders`.
- `reference/04-datos-y-reglas.md:12,19-22`: modelo `PurchaseOrder`, fórmula de faltante, estados y reglas de pedidos.
- `reference/05-criterios-aceptacion.md:6,8,12,15,16`: criterios E2E y negativos aplicables.
- `reference/06-plan.md:14`: dependencias funcionales del módulo.
- ADR-001, ADR-002, ADR-003, ADR-008, ADR-031, ADR-032 y ADR-033 de `reference/07-registro-de-decisiones.md`.
- `modules/04-productos.md`, `modules/05-inventario.md`, `modules/06-ventas.md` y `modules/07-tickets.md` para el estado real de las dependencias.

`reference/specs/` **no existe** en este repositorio; no se utiliza como fuente. Los deltas de OpenSpec bajo `openspec/changes/` son la especificación operativa de este cambio.

## Qué cambia (capacidad prevista)

- `pedidos-reposicion`: sugerencias puras agrupadas por proveedor principal, con `faltante = max(0, minStock - stock)` sin acotar stock negativo y con lo pendiente en camino mostrado por separado.
- Pedidos de reposición a proveedores con estados `draft`, `pending`, `received` y `cancelled`, numeración atómica y cantidades solicitadas/recibidas preservadas.
- Proveedor principal inactivo: advertencia y selección **manual** de otro proveedor activo asociado; nunca reemplazo automático ni compra automática.
- Borradores editables; pedidos `pending` editables solo antes de cualquier recepción (`reference/04:22`).
- Recepciones parciales, sucesivas y excedentes, idempotentes y transaccionales, con incremento de stock **solo** por lo efectivamente recibido.
- Cierre administrativo con motivo obligatorio y `closureOutcome` `none`/`short`/`complete`; `received` como estado administrativo terminal, sin inferir recepción física completa a partir del estado.
- Cancelación solo sin recepciones y sin escrituras compensatorias.
- Adaptador real de `hasPendingOrders` inyectado desde `createServices`, respetando el tri-estado fail-closed de ADR-033.
- Swagger, README, `.env.example` y pruebas afectadas, en sus incrementos correspondientes.

## Alcance explícitamente excluido

- Pedidos de clientes, carritos, checkout, pagos a proveedores, facturación externa, ARCA o pasarelas.
- Compra automática a partir de sugerencias o deducción silenciosa de cantidades en camino.
- Modificación de `Product`, `withTransaction`, 04, 06 o 07. Única excepción autorizada en P5: agregar `purchaseOrderReceipt` al enum de `StockMovement` y aceptar ese tipo en la operación participante de `InventoryService`, sin migrar historial ni crear idempotencia propia.
- Endpoints, roles o códigos de error fuera del contrato de `reference/03-contratos-api.md` y ADR-008.
- Implementación, archivado de módulos e inicio de 09 o 10.

## Permisos resultantes

Los siete endpoints de `reference/03-contratos-api.md:33-39` son **exclusivos de `admin`**, incluidas las tres consultas (`GET`). `seller` no tiene autorización de lectura sobre sugerencias, listados ni detalle de pedidos: responde `403 FORBIDDEN`. Sin sesión válida responde `401 UNAUTHORIZED`. Las mutaciones exigen CSRF de ADR-001; los `GET` quedan exentos. Ver R04 y su matriz en `design.md`.

## Dependencias reales

1. `04-productos`: modelos `Product`/`Supplier`, relaciones y validaciones funcionales. Se mantiene abierto (127/140); no se exige archivado.
2. `05-inventario`: `InventoryService` como único propietario de `Product.stock` y `StockMovement`; funcional, abierto; no se exige archivado.
3. Utilidades ya existentes: `withTransaction`, `Counter`/`ensureCounter`, `IdempotencyRecord`, canonicalización y huellas de 05/06. No se modifica `withTransaction`.
4. `06-ventas`: funcional, con **cierre técnico local aprobado y cambio no archivado**. No se exige archivado formal.
5. `07-tickets`: cierre técnico local aprobado, sin archivar; **no bloquea** a 08. La corrección de la dependencia anterior («07 aplicado, probado y archivado») es parte de esta formalización.

## Impacto

- Capacidad OpenSpec: `pedidos-reposicion` (deltas en `specs/pedidos-reposicion/spec.md`).
- Superficie HTTP prevista: siete rutas canónicas, sin variantes propietarias.
- Documentación prevista: Swagger/OpenAPI, README y `.env.example` solo en P7.
- Pruebas previstas: unitarias puras, integración transaccional con Atlas y regresión de 04/05/06/07; se registrarán comandos y limitaciones reales.
- Estado: **P1–P7 implementados y verificados (54/54); cierre técnico local declarado el 2026-11-23 sin archivar**. Regresión única P7: 832 pruebas, 827 aprobadas, 0 fallidas, 5 omitidas (opt-in conocidas). No archivar este cambio sin autorización; 09 y 10 no iniciados.

## Decisiones abiertas y resueltas

Las alternativas A–E están clasificadas y registradas en `reference/07-registro-de-decisiones.md`. A, C y E fueron aprobadas e implementadas (A y E con sus correspondientes extensiones mínimas autorizadas); B fue aprobada formalmente e implementada en P6; D fue aprobada formalmente el 2026-11-23 (**no descontar** `pendingInOrder`, solo mostrarlo) y se formalizó en P7 preservando el algoritmo existente. No quedan decisiones abiertas. Ninguna decisión se presenta como aprobada por esta formalización cuando excede las fuentes; ver `design.md` §11 y `tasks.md` §"Decisiones: estado de aprobación e implementación".
