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
import { createAuthController } from './controllers/auth.controller.js';
import { createUserController } from './controllers/user.controller.js';
import { createCategoryController } from './controllers/category.controller.js';
import { createSupplierController } from './controllers/supplier.controller.js';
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
 * Fábrica pura de la aplicación: no escucha puertos ni conecta a MongoDB.
 * Las dependencias se inyectan para poder probar sin infraestructura.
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
  app.set('trust proxy', trustProxy);

  app.use(requestId);
  app.use(createRequestLogger(logger));

  app.use(
    cors({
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

  const limiter = rateLimit({
    windowMs: rateLimitWindowMs,
    limit: rateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS',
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

  // Swagger UI necesita scripts inline: se relaja la CSP solo en esta ruta.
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
