# Spec Delta

## Purpose

Define el comportamiento observable de la API cuando se ejecuta en el runtime serverless de Vercel: la misma aplicación Express debe recibir y responder las solicitudes con bodies, cabeceras, cookies y códigos equivalentes a los de un servidor HTTP directo, sin exponer credenciales en registros.

## ADDED Requirements

### Requirement: Cuerpos JSON preservados en el runtime serverless

El sistema SHALL entregar a la aplicación los cuerpos JSON de las solicitudes `POST`, `PUT` y `PATCH` con el mismo contenido que el cliente envió, de modo que la lógica de negocio reciba los campos y pueda validarlos. El sistema SHALL conservar los cuerpos vacíos como ausentes y SHALL devolver el sobre uniforme de error ante JSON inválido.

#### Scenario: Login con cuerpo JSON en Vercel

- **GIVEN** una solicitud `POST /api/auth/login` con `Content-Type: application/json` y un cuerpo con `email` y `password`
- **WHEN** la solicitud se atiende en el runtime serverless
- **THEN** la autenticación recibe ambos campos en el cuerpo parseado
- **AND** la respuesta no es un `VALIDATION_ERROR` causado por campos ausentes

#### Scenario: Mutación PATCH con cuerpo JSON

- **GIVEN** una solicitud `PATCH` con `Content-Type: application/json` y un objeto con al menos una propiedad
- **WHEN** la solicitud atraviesa el runtime serverless
- **THEN** la aplicación recibe el objeto completo antes de ejecutar la mutación

#### Scenario: Cuerpo vacío

- **GIVEN** una solicitud `POST` sin cuerpo y sin longitud de contenido
- **WHEN** la solicitud atraviesa el runtime serverless
- **THEN** la aplicación no recibe un cuerpo inventado ni un objeto con propiedades falsas
- **AND** la respuesta sigue la validación normal de la ruta

#### Scenario: JSON malformado

- **GIVEN** una solicitud con `Content-Type: application/json` y un cuerpo que no es JSON válido
- **WHEN** la solicitud atraviesa el runtime serverless
- **THEN** la respuesta es `400` con `error.code = "VALIDATION_ERROR"`
- **AND** el sobre de error no incluye trazas internas ni el cuerpo recibido

### Requirement: Compatibilidad de la solicitud y la respuesta en el puente serverless

El sistema SHALL conservar método, ruta, cabeceras de petición, cookies, dirección remota y estado de respuesta al adaptar una solicitud del runtime serverless a la aplicación Express y su respuesta al formato esperado por la plataforma. El sistema SHALL NO alterar las políticas de autenticación, autorización, JWT, sesiones ni CSRF.

#### Scenario: GET sin cuerpo

- **GIVEN** una solicitud `GET` sin cuerpo
- **WHEN** se atiende en el runtime serverless
- **THEN** la aplicación recibe el mismo método y la misma ruta
- **AND** la respuesta conserva su código, cabeceras y cuerpo

#### Scenario: Cookies y cabecera CSRF

- **GIVEN** una mutación autenticada con cookies de sesión y CSRF y su cabecera `X-CSRF-Token`
- **WHEN** se atiende en el runtime serverless
- **THEN** la aplicación recibe esas cookies y esa cabecera sin modificación
- **AND** la defensa CSRF aplica las mismas reglas que en el servidor HTTP directo

#### Scenario: Respuesta con cookies de autenticación

- **GIVEN** una respuesta que establece cookies HTTPOnly de sesión y legibles de CSRF
- **WHEN** el runtime serverless devuelve esa respuesta al cliente
- **THEN** las cabeceras `Set-Cookie` conservan sus atributos y valores
- **AND** el cliente recibe el mismo código de estado y cuerpo que por HTTP directo

### Requirement: Redacción de credenciales en operaciones serverless

El sistema SHALL NO registrar contraseñas, tokens, cookies ni cuerpos completos de autenticación cuando atiende solicitudes en el runtime serverless.

#### Scenario: Log de una solicitud de login

- **GIVEN** una solicitud de login con credenciales y una respuesta que emite cookies
- **WHEN** se registran eventos durante su atención en el runtime serverless
- **THEN** los registros no contienen contraseñas, tokens, cookies ni el cuerpo completo
- **AND** la correlación por identificador de petición se mantiene sin exponer secretos
