# Spec Delta

## MODIFIED Requirements

### Requirement: Documentación Swagger inicial

El sistema SHALL publicar OpenAPI 3.0.3 en `/api/docs.json` y Swagger UI en `/api/docs`, documentando salud, sobre de error y seguridad. La UI SHALL servir sus assets desde el mismo origen en local y en Vercel. El documento SHALL declarar un servidor relativo al origen actual para que «Try it out» use el despliegue. La CSP SHALL relajarse solo en `/api/docs`; la cookie HTTPOnly y CSRF SHALL permanecer vigentes.

#### Scenario: Especificación disponible

- **GIVEN** la aplicación en ejecución
- **WHEN** se solicita `GET /api/docs.json`
- **THEN** responde `200` con `openapi` versión `3.0.3`
- **AND** contiene la ruta `/api/health` con su respuesta `200`
- **AND** define el esquema `ErrorResponse`

#### Scenario: Interfaz de documentación

- **GIVEN** un navegador sin autenticación
- **WHEN** se solicita `GET /api/docs`
- **THEN** se sirve Swagger UI correctamente
- **AND** la política de seguridad de contenido se relaja solo en esa ruta
- **AND** el resto de la API conserva las protecciones de Helmet

#### Scenario: Assets de la interfaz en Vercel

- **GIVEN** una Function de Vercel creada desde `api/index.js` y la configuración de empaquetado vigente
- **WHEN** el navegador solicita `swagger-ui.css`, `swagger-ui-bundle.js` y `swagger-ui-standalone-preset.js` bajo `/api/docs/`
- **THEN** cada respuesta tiene el tipo MIME correspondiente a CSS o JavaScript y un cuerpo no vacío
- **AND** ninguna respuesta es el HTML de la interfaz
- **AND** `swagger-ui-init.js` continúa entregándose como `application/javascript`
- **AND** la respuesta por stream no genera una excepción asíncrona al terminar en el adaptador

#### Scenario: Prueba de operaciones contra el despliegue

- **GIVEN** un usuario que abre la documentación en cualquier origen
- **WHEN** inspecciona `servers` en `/api/docs.json`
- **THEN** la URL declarada es relativa al mismo origen
- **AND** «Try it out» no apunta a `http://localhost:3000` cuando la UI está desplegada

#### Scenario: Seguridad transversal intacta

- **GIVEN** la UI cargada desde el mismo origen que la API
- **WHEN** se ejecuta una operación protegida desde Swagger UI
- **THEN** la cookie HTTPOnly viaja por ser una petición del mismo origen
- **AND** una mutación sin `X-CSRF-Token` sigue siendo rechazada por la defensa CSRF
- **AND** `/api/docs.json` conserva la CSP global de Helmet
