# Plan SDD: módulos independientes

Los prompts **no constituyen un prompt maestro**. Una ficha por etapa; no avanzar sin verificar requisitos y pruebas.

| Orden | Ficha | Dependencias |
|---|---|---|
| 01 | `modules/01-base.md` | Ninguna |
| 02 | `modules/02-auth.md` | 01 |
| 03 | `modules/03-catalogos.md` | 02 |
| 04 | `modules/04-productos.md` | 03 |
| 05 | `modules/05-inventario.md` | 04 |
| 06 | `modules/06-ventas.md` | 05 |
| 07 | `modules/07-tickets.md` | 06 |
| 08 | `modules/08-pedidos.md` | 05, 06; integrar bloqueo de desactivación de productos |
| 09 | `modules/09-reportes.md` | 06, 08 |
| 10 | `modules/10-entrega.md` | 01–09 |

En cada etapa: **especificación → diseño técnico → tareas checklist → implementación → pruebas → evidencia**. Dejar en la ficha un resumen verificable de resultados, sin tachar fallos.
