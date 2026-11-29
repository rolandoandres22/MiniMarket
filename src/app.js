import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';

import { createLogger } from './config/logger.js';
import { requestId } from './middlewares/requestId.js';
import { createRequestLogger } from './middlewares/requestLogger.js';
import { notFound } from './middlewares/notFound.js';
import { createErrorHandler } from './middlewares/errorHandler.js';
import { createAuthenticate } from './middlewares/authenticate.js';
import { authorize } from './middlewares/authorize.js';
import { createCsrfMiddleware } from './middlewares/csrf.js';
import { createLoginLimiter } from './middlewares/loginLimiter.js';
import { healthRouter } from './routes/health.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createUserRouter } from './routes/user.routes.js';
import { createCategoryRouter } from './routes/category.routes.js';
import { createSupplierRouter } from './routes/supplier.routes.js';
import { createProductRouter } from './routes/product.routes.js';
import { createInventoryRouter } from './routes/inventory.routes.js';
import { createBusinessSettingsRouter } from './routes/businessSettings.routes.js';
import { createSaleRouter } from './routes/sale.routes.js';
import { createPurchaseOrderRouter } from './routes/purchaseOrder.routes.js';
import { createReportRouter } from './routes/report.routes.js';
import { createAuthController } from './controllers/auth.controller.js';
import { createUserController } from './controllers/user.controller.js';
import { createCategoryController } from './controllers/category.controller.js';
import { createSupplierController } from './controllers/supplier.controller.js';
import { createProductController } from './controllers/product.controller.js';
import { createInventoryController } from './controllers/inventory.controller.js';
import { createBusinessSettingsController } from './controllers/businessSettings.controller.js';
import { createSaleController } from './controllers/sale.controller.js';
import { createTicketController } from './controllers/ticket.controller.js';
import { createPurchaseOrderController } from './controllers/purchaseOrder.controller.js';
import { createReportController } from './controllers/report.controller.js';
import { createServices } from './services/index.js';
import { swaggerServe, swaggerSetup, sendOpenApiJson } from './docs/swagger.js';

const CORS_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'];
const CORS_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Request-Id',
  'Idempotency-Key',
  'X-CSRF-Token'
];
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_RATE_LIMIT_MAX = 300;
const DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LOGIN_RATE_LIMIT_MAX = 5;

/**
 * Normaliza la configuración de proxy antes de entregársela a Express.
 * Express solo debe recibir `false` o una lista explícita de IP/CIDR.
 * Rechazar `true` aquí evita que una inyección directa en la fábrica
 * reintroduzca la confianza permisiva en `X-Forwarded-For`.
 * @param {false|''|undefined|string[]} value Valor leído de la configuración.
 * @returns {false|string[]} `false` o una lista inmutable de IP/CIDR.
 * @throws {TypeError} Si el valor no es `false`, vacío o una lista no vacía de textos.
 */
function resolveTrustedProxies(value) {
  if (value === undefined || value === '' || value === false) {
    return false;
  }

  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === 'string' && entry.trim() !== '')
  ) {
    return Object.freeze([...value]);
  }

  throw new TypeError('trust proxy debe ser false o una lista no vacía de IP/CIDR confiables.');
}

/**
 * Fábrica pura de la aplicación: no escucha puertos ni conecta a MongoDB.
 * Las dependencias se inyectan para poder probar sin infraestructura.
 * Arma los middlewares globales, monta cada router bajo `/api` y coloca al
 * final los manejadores de ruta no encontrada y de errores.
 * @param {Object} [options] Dependencias y ajustes inyectados.
 * @param {string[]} [options.corsOrigins] Orígenes HTTP autorizados por CORS.
 * @param {number} [options.rateLimitWindowMs] Ventana del limitador global en milisegundos.
 * @param {number} [options.rateLimitMax] Máximo de solicitudes por ventana.
 * @param {number} [options.loginRateLimitWindowMs] Ventana del limitador de inicio de sesión.
 * @param {number} [options.loginRateLimitMax] Intentos de inicio de sesión permitidos.
 * @param {string} [options.jwtSecret] Clave usada por el servicio de tokens.
 * @param {string} [options.nodeEnv] Entorno en el que se ejecuta la app.
 * @param {string} [options.csrfCookieDomain] Dominio de la cookie legible del token CSRF.
 * @param {false|string[]} [options.trustProxy] Proxies en los que se confía para la IP del cliente.
 * @param {Object} [options.logger] Registrador estructurado inyectado.
 * @param {boolean} [options.includeTestRoutes] Activa rutas que fuerzan errores en pruebas.
 * @param {Function} [options.hasActiveProducts] Consulta si existe algún producto activo.
 * @param {Object} [options.models] Modelos Mongoose inyectados en los servicios.
 * @param {Object} [options.services] Servicios ya construidos; si faltan se crean.
 * @param {Object} [options.loginLimiter] Limitador de inicio de sesión ya construido.
 * @param {Object} [options.cookieOptions] Ajustes de las cookies de autenticación.
 * @returns {import('express').Express} La app lista para `listen()` o para el adaptador serverless.
 */
export function createApp({
  corsOrigins = [],
  rateLimitWindowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
  rateLimitMax = DEFAULT_RATE_LIMIT_MAX,
  loginRateLimitWindowMs = DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS,
  loginRateLimitMax = DEFAULT_LOGIN_RATE_LIMIT_MAX,
  jwtSecret = '',
  nodeEnv = 'development',
  csrfCookieDomain = '',
  trustProxy = false,
  logger = createLogger({ level: 'silent' }),
  includeTestRoutes = false,
  hasActiveProducts,
  models,
  services,
  loginLimiter,
  cookieOptions
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', resolveTrustedProxies(trustProxy));

  app.use(requestId);
  app.use(createRequestLogger(logger));

  // IMPORTANTE: CORS usa `credentials: true` y una lista exacta de orígenes.
  // IMPORTANTE: el JWT viaja en cookie HTTPOnly, así que el navegador debe poder enviarla;
  // IMPORTANTE: con `*` el navegador rechaza las respuestas con credenciales.
  app.use(
    cors({
      /**
       * Decide si el origen de la solicitud tiene permiso CORS.
       * Acepta peticiones sin cabecera `Origin` (por ejemplo, clientes servidor)
       * y autoriza el resto solo cuando el origen está en la lista configurada.
       * @param {string|undefined} origin Origen informado por el navegador.
       * @param {Function} callback Función de `cors` que recibe error y resultado.
       * @returns {void}
       */
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }

        callback(null, corsOrigins.includes(origin));
      },
      credentials: true,
      methods: CORS_METHODS,
      allowedHeaders: CORS_HEADERS,
      optionsSuccessStatus: 204,
      maxAge: 600
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // IMPORTANTE: este limitador se aplica a todas las rutas `/api`, no solo al login.
  // IMPORTANTE: responde 429 con el sobre de errores del proyecto antes de llegar
  // IMPORTANTE: a los routers, para frenar el abuso sin cambiar cada endpoint.
  const limiter = rateLimit({
    windowMs: rateLimitWindowMs,
    limit: rateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    /**
     * Exime al preflight CORS del conteo para que no agote el cupo del cliente.
     * @param {Object} req Solicitud entrante.
     * @returns {boolean} `true` cuando el método es OPTIONS.
     */
    skip: (req) => req.method === 'OPTIONS',
    /**
     * Devuelve el error 429 usando el formato de respuesta del proyecto.
     * @param {Object} req Solicitud que superó el límite.
     * @param {Object} res Respuesta Express con la que se emite el error.
     * @returns {void}
     */
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Demasiadas solicitudes',
          details: []
        }
      });
    }
  });

  app.use('/api', limiter);

  // IMPORTANTE: Swagger UI necesita scripts inline: se relaja la CSP solo en esta ruta.
  // IMPORTANTE: el Helmet global se monta después, así el resto de la API conserva
  // IMPORTANTE: sus cabeceras de seguridad sin cambios.
  app.use('/api/docs', helmet({ contentSecurityPolicy: false }), swaggerServe, swaggerSetup);

  // El resto de la API conserva las protecciones por defecto de Helmet.
  app.use(helmet());

  app.get('/api/docs.json', sendOpenApiJson);
  app.use('/api', healthRouter);

  const resolvedServices = services ?? createServices({
    jwtSecret,
    hasActiveProducts,
    models: models ?? {}
  });
  const authController = createAuthController({
    authService: resolvedServices.authService,
    nodeEnv,
    csrfCookieDomain,
    cookieOptions
  });
  const userController = createUserController({ userService: resolvedServices.userService });
  const categoryController = createCategoryController({
    categoryService: resolvedServices.categoryService
  });
  const supplierController = createSupplierController({
    supplierService: resolvedServices.supplierService
  });
  const productController = createProductController({
    productService: resolvedServices.productService
  });
  const inventoryController = createInventoryController({
    inventoryService: resolvedServices.inventoryService
  });
  const businessSettingsController = createBusinessSettingsController({
    businessSettingsService: resolvedServices.businessSettingsService
  });
  const saleController = createSaleController({
    salePreviewService: resolvedServices.salePreviewService,
    saleConfirmationService: resolvedServices.saleConfirmationService,
    saleCancellationService: resolvedServices.saleCancellationService,
    saleListingService: resolvedServices.saleListingService,
    sellerDashboardService: resolvedServices.sellerDashboardService
  });
  const ticketController = createTicketController({
    // Misma proyección y mismas reglas de propiedad que GET /api/sales/:id.
    saleQueryService: resolvedServices.saleCancellationService,
    logger
  });
  const purchaseOrderController = createPurchaseOrderController({
    purchaseOrderService: resolvedServices.purchaseOrderService,
    purchaseOrderSuggestionService: resolvedServices.purchaseOrderSuggestionService
  });
  const reportController = createReportController({
    reportSalesService: resolvedServices.reportSalesService,
    reportTopProductsService: resolvedServices.reportTopProductsService,
    reportLowStockService: resolvedServices.reportLowStockService
  });
  const authenticate = createAuthenticate({
    tokenService: resolvedServices.tokenService,
    sessionService: resolvedServices.sessionService,
    UserModel: resolvedServices.models.UserModel
  });
  const csrf = createCsrfMiddleware({ csrfService: resolvedServices.csrfService });
  const resolvedLoginLimiter = loginLimiter ?? createLoginLimiter({
    max: loginRateLimitMax,
    windowMs: loginRateLimitWindowMs
  });

  app.use('/api/auth', createAuthRouter({
    authController,
    authenticate,
    csrf,
    loginLimiter: resolvedLoginLimiter
  }));
  app.use('/api/users', createUserRouter({
    userController,
    authenticate,
    authorize,
    csrf
  }));

  app.use('/api/categories', createCategoryRouter({
    categoryController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/suppliers', createSupplierRouter({
    supplierController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/products', createProductRouter({
    productController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/inventory', createInventoryRouter({
    inventoryController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/business-settings', createBusinessSettingsRouter({
    businessSettingsController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/sales', createSaleRouter({
    saleController,
    ticketController,
    authenticate,
    authorize,
    csrf
  }));
  app.use('/api/purchase-orders', createPurchaseOrderRouter({
    purchaseOrderController,
    authenticate,
    authorize,
    csrf
  }));
  // Los GET heredan autenticación y rol admin desde el router; no CSRF.
  app.use('/api/reports', createReportRouter({
    reportController,
    authenticate,
    authorize
  }));

  if (includeTestRoutes) {
    app.get('/api/__test__/error', () => {
      throw new Error('Fallo interno de prueba');
    });

    app.get('/api/__test__/conflict', (req, res, next) => {
      const error = new Error('Conflicto de prueba');
      error.status = 409;
      error.code = 'CONFLICT';
      next(error);
    });
  }

  app.use(notFound);
  app.use(createErrorHandler(logger));

  return app;
}
