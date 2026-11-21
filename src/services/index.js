import mongoose from 'mongoose';

import { UserModel } from '../models/user.model.js';
import { SessionModel } from '../models/session.model.js';
import { AdminIntegrityModel } from '../models/adminIntegrity.model.js';
import { CategoryModel } from '../models/category.model.js';
import { SupplierModel } from '../models/supplier.model.js';

import * as passwordService from './password.service.js';
import { createTokenService } from './token.service.js';
import { createCsrfService } from './csrf.service.js';
import { createSessionService } from './session.service.js';
import { createAuthService } from './auth.service.js';
import { createUserService } from './user.service.js';
import { createCategoryService } from './category.service.js';
import { createSupplierService } from './supplier.service.js';
import { resolveActiveProductQuery } from './activeProductQuery.js';

/**
 * Contenedor explícito de dependencias. Los modelos se pueden reemplazar en
 * pruebas; la aplicación real usa los modelos Mongoose de `02-auth`.
 */
export function createServices({
  connection = mongoose.connection,
  jwtSecret = '',
  csrfTtlMs,
  hasActiveProducts,
  models = {}
} = {}) {
  const resolvedModels = {
    UserModel: models.UserModel ?? UserModel,
    SessionModel: models.SessionModel ?? SessionModel,
    AdminIntegrityModel: models.AdminIntegrityModel ?? AdminIntegrityModel,
    CategoryModel: models.CategoryModel ?? CategoryModel,
    SupplierModel: models.SupplierModel ?? SupplierModel
  };

  const tokenService = createTokenService({ jwtSecret });
  const csrfService = createCsrfService(
    csrfTtlMs === undefined ? { jwtSecret } : { jwtSecret, ttlMs: csrfTtlMs }
  );
  const sessionService = createSessionService({ SessionModel: resolvedModels.SessionModel });

  const authService = createAuthService({
    ...resolvedModels,
    sessionService,
    tokenService,
    csrfService,
    passwordService,
    connection
  });

  const userService = createUserService({
    ...resolvedModels,
    sessionService,
    passwordService,
    connection
  });

  const activeProductQuery = resolveActiveProductQuery(hasActiveProducts);

  const categoryService = createCategoryService({
    CategoryModel: resolvedModels.CategoryModel,
    hasActiveProducts: activeProductQuery
  });

  const supplierService = createSupplierService({ SupplierModel: resolvedModels.SupplierModel });

  return {
    models: resolvedModels,
    passwordService,
    tokenService,
    csrfService,
    sessionService,
    authService,
    userService,
    categoryService,
    supplierService,
    hasActiveProducts: activeProductQuery
  };
}
