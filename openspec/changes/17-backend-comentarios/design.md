# Design: comentar el backend y publicar un mapa de funciones

## Context

Ver `proposal.md` para la motivación. Estado actual relevante para decidir el enfoque:

- El backend tiene 111 archivos JavaScript ejecutables: `src/` (110) y `api/index.js`.
- El conteo inicial del inventario es de 698 funciones con nombre; un sondeo preliminar con un criterio estrecho detectó 557 sin bloque JSDoc inmediatamente previo. El criterio definitivo se fija en la tarea 1.2 y se reutiliza en la verificación 8.1 para que ambas cifras sean comparables. Hay además ~137 callbacks anónimos (`(req, res, next) =>`, `map(...)`, `then(...)`) que no pueden llevar JSDoc nominativo sin reestructurar código.
- Ya existen comentarios útiles y referencias `ADR-0xx` en varios módulos (por ejemplo `saleConfirmationService.js`, `revisionToken.js`, `csrf.js`). Son parte del conocimiento del proyecto y no se reescriben.
- El árbol de trabajo tiene cambios previos sin commitear pertenecientes a los changes `12`–`16`. Cualquier restauración debe hacerse desde un backup propio, nunca con `git checkout`.
- OpenSpec tiene `openspec/specs/` vacío a propósito y este change no modifica comportamiento; por eso `.openspec.yaml` declara `skip_specs: true`.

Distribución aproximada por capa (archivos / funciones con nombre detectadas): config 3/11, utils 20/118, validadores 13/133, modelos 12/4, middlewares 8/9, servicios 26/269, `src/docs` 2/9, controladores 12/72, rutas 11/10, arranque y adaptadores 4/14, `api/index.js` incluido en ese último grupo.

## Goals / Non-Goals

**Goals:**

- Que cualquier función con nombre del backend pueda explicarse en una frase sin leer su cuerpo.
- Que las reglas de negocio no obvias digan **por qué** están implementadas, con `// IMPORTANTE:` y el estilo de tres líneas del ejemplo del usuario.
- Que un estudiante pueda seguir el flujo de una petición mediante el mapa Markdown: capas, archivos, funciones y relaciones.
- Que la cobertura documental sea verificable con un comando y que el diff demuestre que no se tocó código ejecutable.

**Non-Goals:**

- No documentar cada instrucción, ni convertir callbacks anónimos en funciones nominales.
- No cambiar firmas, nombres, orden de ejecución, endpoints, contratos OpenAPI, variables de entorno, modelos, datos ni tests.
- No incluir tests, frontend ni `scripts/`; tampoco generar documentación automática con TypeDoc/JSDoc HTML.
- No archivar changes activos, no hacer commit, push ni deploy.

## Decisions

1. **JSDoc inmediato y en español, una frase de propósito + tags reales.**
   El bloque va justo antes de la declaración (sin líneas en blanco entre `*/` y la función). `@param` usa exactamente el nombre de la firma; las opciones se documentan como `options.clave`. `@returns` describe el valor y, si es `async`, usa `Promise<...>`. `@throws` solo se agrega cuando el cuerpo lanza explícitamente un error (validación, `HttpError`, conflictos), no por errores hipotéticos de MongoDB.
   *Alternativa descartada:* documentar con comentarios `//` sueltos antes de la función; no es detectable por herramientas ni uniforme. *Alternativa descartada:* agregar `@throws` especulativo a todo; genera información falsa.

2. **`// IMPORTANTE:` solo para reglas de negocio no obvias, con lista cerrada.**
   Se usa en: atomicidad de ventas/cancelaciones/recepciones/ajustes; idempotencia por clave y fingerprint; JWT en cookie HTTPOnly + defensa CSRF; control de revisiones y `revisionToken`; centavos enteros y redondeo; stock negativo consentido; snapshots históricos inmutables; numeración atómica; normalización de barcode; reintentos transaccionales y fail-closed. Cada comentario va en el punto exacto donde se aplica la regla, con líneas cortas (~80 caracteres) y sin repetir lo que ya dice el JSDoc. Si una regla ya está explicada por un `ADR-0xx` existente, se conserva ese comentario y no se duplica.
   *Alternativa descartada:* comentar cada `if` o cada `await`; produce ruido y oculta las reglas importantes.

3. **Callbacks anónimos no se renombran.**
   Se respetan las firmas y el orden de ejecución. Su intención se aclara, si hace falta, con un `//` breve en el punto de llamada; solo entran al mapa las funciones con nombre.
   *Alternativa descartada:* extraer callbacks a funciones nominales para poder documentarlos; cambia la estructura del código y excede un cambio documental.

4. **Aplicación por capas, de abajo hacia arriba, con verificación al final de cada lote.**
   Orden: config/utils/validadores → modelos/middlewares → servicios → `src/docs` → controladores → rutas → app/server/`vercelHandler`/`api/index.js` → mapa y documentación. El orden sigue las dependencias: una capa superior usa a la inferior, así que el JSDoc de la inferior sirve de contexto al documentar la superior.
   *Alternativa descartada:* recorrer los archivos en orden alfabético; mezcla capas y dificulta revisar el diff por responsabilidad.

5. **Backup previo y rollback sin Git.**
   Antes del primer lote se copian los 111 archivos a `%TEMP%/opencode/17-backend-comentarios-backup/` preservando la estructura. Si hay que retroceder, se restauran los archivos desde ese backup. No se usa `git restore`/`git checkout` porque borraría trabajo ajeno sin commitear.
   *Alternativa descartada:* confiar en `git diff` para revertir; el diff incluye cambios de los changes `12`–`16`.

6. **Mapa estático, no generador nuevo.**
   `docs/MAPA_FUNCIONES_BACKEND.md` se arma desde el mismo inventario usado para la cobertura y se actualiza a mano. Incluye: flujo de capas, tabla módulo → archivos → funciones con descripción de una línea, y enlaces relativos a los archivos. Se indica la fecha del inventario para que el lector sepa que es una foto del estado actual.
   *Alternativa descartada:* agregar un script generador en `scripts/`; amplía el alcance y introduce una dependencia de mantenimiento que el examen no necesita.

7. **`skip_specs: true` y ningún capability nuevo.**
   No se crea un requisito OpenSpec artificial para documentar comentarios. Los artefactos `proposal`, `design` y `tasks` son suficientes y `openspec validate --strict` debe pasar con `specs` en estado `skipped`.

## Risks / Trade-offs

- **[Riesgo] Insertar un comentario cambie accidentalmente una línea ejecutable** → Mitigación: backup previo, `node --check` por lote, y verificación final comparando el código con las líneas de comentario eliminadas contra el backup.
- **[Riesgo] JSDoc con parámetros o tipos incorrectos** → Mitigación: tomar los nombres de la firma real y revisar el diff de cada lote antes de seguir; el script de cobertura comprueba presencia, no exactitud semántica.
- **[Riesgo] Exceso de comentarios haga ilegible el código** → Mitigación: una frase por función, `IMPORTANTE` limitado a la lista cerrada y máximo unos pocos por archivo.
- **[Riesgo] El mapa quede desactualizado frente al código** → Mitigación: genera el mapa al final, desde el inventario final, y registrar la fecha en el propio documento.
- **[Riesgo] `git diff --check` reporte avisos LF→CRLF preexistentes** → Mitigación: preservar los finales de línea originales con el editor; interpretar esos avisos como conocidos, no como regresión, y verificar que no aparezcan nuevos.
- **[Riesgo] Una sesión no alcance para 698 funciones** → Mitigación: tareas separadas por capa, cada una con su propia verificación; se puede retomar sin rehacer el trabajo previo.

## Migration Plan

No hay migración de datos ni despliegue. Secuencia de trabajo:

1. Confirmar estado del change y generar inventario + backup.
2. Comentar por capas, verificando `node --check` después de cada lote.
3. Crear `docs/MAPA_FUNCIONES_BACKEND.md` y actualizar README, ficha de entrega y registro de decisiones.
4. Ejecutar cobertura JSDoc, suites focales, `npm test`, validaciones OpenSpec y `git diff --check`.
5. Presentar evidencia. El archivado queda como paso posterior sujeto a autorización expresa; no se hace commit, push ni deploy.

Rollback: restaurar desde el backup de `%TEMP%` solo los archivos del lote afectado, sin tocar el resto del árbol de trabajo.

## Open Questions

Ninguna: alcance (`src/` + `api/index.js`), formato, `skip_specs` y exclusión de `scripts/` ya quedaron decididos en la propuesta y en la conversación previa.
