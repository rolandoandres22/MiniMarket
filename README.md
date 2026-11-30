<div align="center">

# 🛒 MiniMarket

### Sistema web de gestión comercial e inventario

**Productos · Stock · Ventas · Proveedores · Pedidos · Reportes**

[🌐 Probar la aplicación](https://mini-market-livid.vercel.app/) · [📚 Swagger UI](https://mini-market-livid.vercel.app/api/docs/)

</div>

---

## 📌 Descripción

**MiniMarket** es una aplicación web orientada a la gestión de las operaciones de un comercio. Integra en una misma interfaz la administración de productos, categorías, proveedores e inventario, el registro de ventas, la gestión de pedidos de reposición y la consulta de reportes.

El proyecto utiliza una API REST desarrollada con **Node.js y Express**, una base de datos **MongoDB Atlas** mediante **Mongoose** y un frontend construido con **HTML, CSS y JavaScript**. La aplicación está desplegada en **Vercel**.

## ✨ Funcionalidades principales

| Módulo | Funcionalidad |
| --- | --- |
| 🔐 Autenticación | Inicio y cierre de sesión, acceso a operaciones protegidas según los permisos del usuario. |
| 📦 Productos | Administración del catálogo y consulta de productos por categorías y proveedores. |
| 🗂️ Categorías y proveedores | Gestión de los datos utilizados por el catálogo y el abastecimiento. |
| 📊 Inventario | Consulta de existencias, movimientos y controles de stock. |
| 🧾 Ventas | Registro y gestión de operaciones de venta. |
| 🚚 Pedidos | Gestión de pedidos de reposición a proveedores. |
| 📈 Reportes | Consulta de indicadores y reportes comerciales. |
| 📚 Documentación API | Exploración de endpoints mediante Swagger UI y OpenAPI. |

## 🧰 Tecnologías

| Componente | Tecnologías |
| --- | --- |
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express |
| Base de datos | MongoDB Atlas, Mongoose |
| Autenticación | JWT, cookies HTTPOnly y protección CSRF |
| API | REST, OpenAPI y Swagger UI |
| Despliegue | Vercel |
| Control de versiones | Git y GitHub |

## 🌐 Versión en línea

- **Aplicación:** https://mini-market-livid.vercel.app/
- **Swagger UI:** https://mini-market-livid.vercel.app/api/docs/

> **Atención:** la versión desplegada se conecta a una base de datos real. Las operaciones de escritura realizadas desde la aplicación o Swagger pueden modificar datos persistentes.

## 🚀 Instalación y ejecución local

### Requisitos

- Node.js y npm, en versiones compatibles con las dependencias del proyecto.
- Una instancia de MongoDB accesible y sus credenciales de conexión.
- Git para clonar el repositorio.

### 1. Clonar el proyecto

```bash
git clone https://github.com/rolandoandres22/MiniMarket.git
cd MiniMarket
```

### 2. Instalar las dependencias

```bash
npm install
```

### 3. Configurar el entorno

Creá un archivo `.env` en la raíz a partir de `.env.example` y completá las variables requeridas para la conexión a MongoDB y la autenticación.

```bash
cp .env.example .env
```

> No publiques el archivo `.env`, credenciales, secretos JWT ni contraseñas. El archivo `.env.example` contiene únicamente valores de referencia.

### 4. Iniciar la aplicación

Para ejecutar el backend y el frontend durante el desarrollo:

```bash
npm run dev:web
```

También podés iniciar los componentes por separado:

```bash
npm run dev           # API con recarga automática
npm run dev:frontend  # Frontend de desarrollo
```

En la configuración habitual, la API se expone en `http://localhost:3000/api` y el frontend en `http://localhost:5173`.

## 📁 Estructura del proyecto

```text
MiniMarket/
├── api/
│   └── index.js                  # Entrada de la API en Vercel
│
├── frontend/                     # Aplicación web: HTML, CSS y JavaScript
│   └── js/
│       ├── core/
│       │   └── api.js            # Cliente HTTP y comunicación con la API
│       ├── pages/                # Lógica de las pantallas
│       │   ├── login.js
│       │   ├── products.js
│       │   └── dashboard.js
│       └── services/
│           └── authService.js    # Servicio de autenticación
│
├── src/                          # Backend Node.js / Express / Mongoose
│   ├── config/                   # Configuración y conexión a MongoDB
│   │   └── database.js
│   ├── controllers/              # Controladores de los endpoints
│   │   └── auth.controller.js
│   ├── docs/                     # Documentación de la API
│   │   ├── openapi.js            # Especificación OpenAPI
│   │   └── swagger.js            # Configuración de Swagger UI
│   ├── middlewares/              # Autenticación, CSRF y otros filtros
│   │   ├── authenticate.js
│   │   └── csrf.js
│   ├── models/                   # Modelos de MongoDB / Mongoose
│   ├── routes/                   # Rutas REST
│   ├── services/                 # Lógica de negocio
│   ├── utils/                    # Funciones auxiliares
│   ├── validators/               # Validación de datos
│   │   └── user.validator.js
│   ├── app.js                    # Configuración de Express
│   ├── server.js                 # Entrada del backend local
│   └── vercelHandler.js          # Adaptador HTTP para Vercel
│
├── scripts/                      # Herramientas de desarrollo y mantenimiento
│   ├── devAll.js                 # Backend y frontend en desarrollo
│   ├── serveFrontend.js          # Servidor/proxy del frontend
│   ├── seedAdmin.js              # Creación inicial de administrador
│   ├── prepareEntregaDb.js       # Preparación de base de datos aislada
│   └── migrateBarcodeIndex.js    # Migración de índice de códigos de barras
│
├── .env.example                  # Plantilla de variables de entorno
├── .gitignore                    # Exclusiones del repositorio
├── .vercelignore                 # Exclusiones del despliegue
├── README.md                     # Documentación principal
├── package.json                  # Scripts y dependencias
├── package-lock.json             # Versiones de dependencias
└── vercel.json                   # Configuración de Vercel
```

*El árbol muestra las carpetas principales, no la totalidad de los archivos.*

## 📚 API REST y Swagger

La documentación interactiva permite consultar los endpoints disponibles, sus parámetros, los cuerpos esperados y los códigos de respuesta.

- **Local:** `http://localhost:3000/api/docs/`
- **Producción:** https://mini-market-livid.vercel.app/api/docs/

Para probar un endpoint, expandilo en Swagger UI, seleccioná **Try it out**, completá los parámetros y ejecutá la solicitud.

Algunas operaciones requieren una sesión autenticada. Las solicitudes que modifican información también pueden requerir la cabecera **`X-CSRF-Token`**. Swagger utiliza el mismo origen que la API desplegada.

## 🔒 Seguridad

MiniMarket implementa mecanismos de protección para el acceso y las operaciones sensibles, entre ellos:

- Autenticación basada en JWT mediante cookies HTTPOnly.
- Verificación CSRF para operaciones que modifican datos.
- Validación de entradas en el backend.
- Separación de credenciales mediante variables de entorno.

> La publicación del código no incluye la base de datos MongoDB Atlas ni las credenciales de producción.

## ☁️ Despliegue en Vercel

La configuración de `vercel.json` permite publicar el frontend y dirigir las solicitudes bajo `/api/` al backend serverless. Los recursos estáticos de Swagger UI se incluyen en el empaquetado de la Function para que la documentación funcione en producción.

Para desplegar una copia del proyecto, importá el repositorio en Vercel y configurá las variables de entorno necesarias siguiendo `.env.example`. La base de datos MongoDB Atlas debe admitir conexiones desde el entorno de despliegue y contar con controles de acceso apropiados.

## 👨‍💻 Proyecto

MiniMarket fue desarrollado como proyecto de aplicación web para la gestión comercial de un minimercado.
