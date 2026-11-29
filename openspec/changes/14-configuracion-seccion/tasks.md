# Tasks

## 1. Extraer el formulario de negocio y limpiar Mi perfil

- [x] 1.1 Crear `frontend/js/components/businessSettingsForm.js` moviendo desde `profile.js` los cuatro inputs (`name` 150, `address` 200, `phone` 30, `footer` 500), el cuadro de error y el botón «Guardar configuración», con la carga `settingsService.get()`, el guardado `settingsService.update()`, el footer condicional y los textos actuales; verificar con una suite DOM falsa que aparecen los cuatro campos y el botón, y que ante `404` el formulario queda vacío y sin valores inventados.
- [x] 1.2 Quitar de `frontend/js/pages/profile.js` el bloque `if (hasRole('admin'))`, el import de `settingsService` y cualquier import sin uso; verificar con prueba DOM que ni admin ni seller ven «Datos del negocio (tickets)» ni «Guardar configuración», y que sí permanecen «Datos personales» y «Seguridad».
- [x] 1.3 Verificar que la edición de nombre/apellido y el cambio de contraseña siguen enviando las mismas peticiones y mostrando los mismos mensajes; confirmar con las suites focales de perfil que `role`, `email` e `isActive` no se alteran.
- [x] 1.4 Comprobar que no hace falta modificar CSS: el componente reutiliza `card`, `field`, `button` y `form-grid`; verificar con `git diff --check` y revisión de clases que no se agregó una hoja de estilos paralela.

## 2. Pantalla nueva, menú y protección de ruta

- [x] 2.1 Crear `frontend/js/pages/settings.js` como página delgada que usa `section('Configuración', ...)` y agrega el componente extraído; verificar con DOM falso que el título activo es «Configuración» y que no define campos propios ni llama directamente al servicio.
- [x] 2.2 Registrar en `frontend/js/app.js` la ruta `/settings` con `{ render: settings, roles: ['admin'] }` sin modificar `core/router.js`; verificar que un admin renderiza la página y que un seller que escriba `#/settings` recibe el aviso «No tenés permiso para acceder a esa sección.» y termina en `#/dashboard` sin invocar `render()`.
- [x] 2.3 Insertar en `NAV_ITEMS` de `frontend/js/components/layout.js` la opción «Configuración» con `path: '/settings'` y `roles: ['admin']`, inmediatamente debajo de «Mi perfil»; verificar con prueba de shell que admin la ve y seller no, mientras «Mi perfil» sigue visible para ambos.

## 3. Contratos, backend y documentación

- [x] 3.1 Confirmar que `frontend/js/services/settingsService.js`, `src/routes/businessSettings.routes.js`, su controlador/validador/servicio/modelo y `src/docs/openapi.js` quedan sin cambios; verificar con `git diff --name-only` que no aparecen en el diff y que el OpenAPI conserva 55 operaciones y 42 paths.
- [x] 3.2 Verificar que `GET /api/business-settings` sigue autenticado y que `PATCH` sigue exigiendo `admin` + CSRF ejecutando sin cambios `tests/integration/businessSettingsRoutes.test.js` (o la suite focal equivalente); registrar comando y resultado antes de marcar la casilla.
- [x] 3.3 Actualizar `README.md` solo para mencionar la ruta frontend `#/settings`, su rol y que los endpoints no cambiaron, sin tocar la tabla de API ni campos; verificar con lectura dirigida que no se agregaron endpoints ni defaults comerciales.
- [x] 3.4 Verificar que no hay cambios en `.env.example`, Vercel, bases de datos ni migraciones; confirmar con `git status --short --untracked-files=all` que el diff se limita al frontend, pruebas y documentación prevista.

## 4. Pruebas focales, regresión y evidencia

- [x] 4.1 Agregar una suite DOM falsa nueva que cubra menú admin/seller, acceso directo de seller a `#/settings`, carga y guardado desde la nueva pantalla, perfil sin formulario y conservación del snapshot histórico; ejecutar `node --test --test-concurrency=1` sobre esa suite y registrar totales y código de salida.
- [x] 4.2 Ejecutar juntas las suites focales de frontend afectadas (perfil, sección y configuración) con `node --test --test-concurrency=1`; registrar comando exacto, resultados y código de salida real.
- [x] 4.3 Ejecutar sin cambios las suites de regresión de `businessSettingsRoutes` y `ticketHistory` para confirmar permisos backend e historicidad de tickets; registrar que no se modificaron sus archivos ni snapshots.
- [x] 4.4 Ejecutar `npm test` completo y registrar pruebas, aprobadas, fallidas, omitidas, suites y código de salida en un log temporal; corregir cualquier regresión antes de marcar la casilla.
- [x] 4.5 Ejecutar `openspec validate 14-configuracion-seccion --strict`, `openspec validate --specs --strict` y `git diff --check`; registrar salida real y confirmar que no hay avisos nuevos distintos de los LF→CRLF preexistentes.
- [x] 4.6 Actualizar `modules/10-entrega.md` con dependencias, archivos modificados, comandos, resultados y limitación de verificación visual; marcar casillas solo cuando cada verificación se haya ejecutado y dejar constancia de que no se archivó el change.

## Workflow follow-up

- No archivar este change hasta que el usuario verifique visualmente menú, ruta `#/settings`, formulario y perfil en el navegador.
- Tampoco archivar `13-stock-busqueda-productos` hasta su verificación visual; este change es independiente.
- Si la revisión visual es satisfactoria, archivar con el workflow de OpenSpec y verificar la spec resultante.
