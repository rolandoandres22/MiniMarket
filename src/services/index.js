import mongoose from 'mongoose';

import { UserModel } from '../models/user.model.js';
import { SessionModel } from '../models/session.model.js';
import { AdminIntegrityModel } from '../models/adminIntegrity.model.js';
import { CategoryModel } from '../models/category.model.js';
import { SupplierModel } from '../models/supplier.model.js';
import { ProductModel } from '../models/product.model.js';
import { StockMovementModel } from '../models/stockMovement.model.js';
import { IdempotencyRecordModel } from '../models/idempotencyRecord.model.js';
import { BusinessSettingsModel } from '../models/businessSettings.model.js';
import { CounterModel } from '../models/counter.model.js';
import { SaleModel } from '../models/sale.model.js';
import { PurchaseOrderModel } from '../models/purchaseOrder.model.js';

import * as passwordService from './password.service.js';
import { createTokenService } from './token.service.js';
import { createCsrfService } from './csrf.service.js';
import { createSessionService } from './session.service.js';
import { createAuthService } from './auth.service.js';
import { createUserService } from './user.service.js';
import { createCategoryService } from './category.service.js';
import { createSupplierService } from './supplier.service.js';
import { createProductService } from './productService.js';
import { createInventoryService } from './inventoryService.js';
import { resolveActiveProductQuery } from './activeProductQuery.js';
import { resolvePendingOrderQuery } from './pendingOrderPort.js';
import { createPendingOrderQuery } from './pendingOrderAdapter.js';
import { createBusinessSettingsService } from './businessSettingsService.js';
import { createSalePreviewService } from './salePreviewService.js';
import { createSaleConfirmationService } from './saleConfirmationService.js';
import { createSaleCancellationService } from './saleCancellationService.js';
import { createSaleListingService } from './saleListingService.js';
import { createSellerDashboardService } from './sellerDashboardService.js';
import { createPurchaseOrderService } from './purchaseOrderService.js';
import {
  collectPendingByProduct,
  createPurchaseOrderSuggestionService
} from './purchaseOrderSuggestionService.js';
import { createReportSalesService } from './reportSalesService.js';
import { createReportTopProductsService } from './reportTopProductsService.js';
import { createReportLowStockService } from './reportLowStockService.js';

/**
 * Contenedor explícito de dependencias: resuelve modelos y arma todos los
 * servicios de la API. Los modelos se pueden reemplazar en pruebas.
 *
 * @param {object} [connection=mongoose.connection] - Conexión usada en transacciones.
 * @param {string} [jwtSecret=''] - Clave de firma de credenciales.
 * @param {number} [csrfTtlMs] - Vigencia alternativa de la defensa contra CSRF.
 * @param {Function} [hasActiveProducts] - Consulta de productos activos inyectada.
 * @param {Function} [hasPendingOrders] - Consulta de pedidos pendientes inyectada.
 * @param {object} [models={}] - Modelos Mongoose a reemplazar en pruebas.
 * @returns {object} Modelos resueltos y servicios listos para inyectar en controladores.
 */
export function createServices({
  connection = mongoose.connection,
  jwtSecret = '',
  csrfTtlMs,
  hasActiveProducts,
  hasPendingOrders,
  models = {}
} = {}) {
  const resolvedModels = {
    UserModel: models.UserModel ?? UserModel,
    SessionModel: models.SessionModel ?? SessionModel,
    AdminIntegrityModel: models.AdminIntegrityModel ?? AdminIntegrityModel,
    CategoryModel: models.CategoryModel ?? CategoryModel,
    SupplierModel: models.SupplierModel ?? SupplierModel,
    ProductModel: models.ProductModel ?? ProductModel,
    StockMovementModel: models.StockMovementModel ?? StockMovementModel,
    IdempotencyRecordModel: models.IdempotencyRecordModel ?? IdempotencyRecordModel,
    BusinessSettingsModel: models.BusinessSettingsModel ?? BusinessSettingsModel,
    CounterModel: models.CounterModel ?? CounterModel,
    SaleModel: models.SaleModel ?? SaleModel,
    PurchaseOrderModel: models.PurchaseOrderModel ?? PurchaseOrderModel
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

  const activeProductQuery = resolveActiveProductQuery(
    hasActiveProducts,
    resolvedModels.ProductModel
  );
  // Prioridad ADR-033: adaptador explícito > adaptador real de 08 > unavailable.
  const realPendingOrderQuery = createPendingOrderQuery(resolvedModels.PurchaseOrderModel);
  const pendingOrderQuery = resolvePendingOrderQuery(hasPendingOrders ?? realPendingOrderQuery);

  const categoryService = createCategoryService({
    CategoryModel: resolvedModels.CategoryModel,
    hasActiveProducts: activeProductQuery,
    connection
  });

  const supplierService = createSupplierService({ SupplierModel: resolvedModels.SupplierModel });

  const productService = createProductService({
    ProductModel: resolvedModels.ProductModel,
    CategoryModel: resolvedModels.CategoryModel,
    SupplierModel: resolvedModels.SupplierModel,
    connection,
    hasPendingOrders: pendingOrderQuery
  });

  const inventoryService = createInventoryService({
    ProductModel: resolvedModels.ProductModel,
    StockMovementModel: resolvedModels.StockMovementModel,
    IdempotencyRecordModel: resolvedModels.IdempotencyRecordModel,
    connection
  });

  const businessSettingsService = createBusinessSettingsService({
    BusinessSettingsModel: resolvedModels.BusinessSettingsModel
  });

  // El preview solo necesita lectura de ProductModel y la clave ya derivada
  // para el token. No se registran modelos de escritura adicionales en I3.
  const salePreviewService = createSalePreviewService({
    ProductModel: resolvedModels.ProductModel,
    jwtSecret
  });

  // I4: la confirmación comparte los modelos y servicios ya resueltos; no
  // duplica la lógica de inventario ni la lectura de la configuración.
  const saleConfirmationService = createSaleConfirmationService({
    ProductModel: resolvedModels.ProductModel,
    SaleModel: resolvedModels.SaleModel,
    CounterModel: resolvedModels.CounterModel,
    StockMovementModel: resolvedModels.StockMovementModel,
    IdempotencyRecordModel: resolvedModels.IdempotencyRecordModel,
    businessSettingsService,
    inventoryService,
    connection,
    jwtSecret
  });

  // I5: la cancelación reutiliza el inventario transaccional de I4; no crea
  // IdempotencyRecord ni consume el contador de numeración.
  const saleCancellationService = createSaleCancellationService({
    SaleModel: resolvedModels.SaleModel,
    inventoryService,
    connection
  });

  // D32: el listado es una lectura paginada sobre el mismo SaleModel. No
  // comparte transacciones, idempotencia ni reglas de propiedad del detalle.
  const saleListingService = createSaleListingService({
    SaleModel: resolvedModels.SaleModel
  });

  // ADR-038: lectura agregada del seller; una sola agregación sobre SaleModel.
  const sellerDashboardService = createSellerDashboardService({
    SaleModel: resolvedModels.SaleModel
  });

  // P4: pedidos y sugerencias comparten los modelos ya resueltos. No se crea
  // un contador paralelo; el adaptador de ADR-033 se resolvió arriba.
  const purchaseOrderService = createPurchaseOrderService({
    PurchaseOrderModel: resolvedModels.PurchaseOrderModel,
    SupplierModel: resolvedModels.SupplierModel,
    ProductModel: resolvedModels.ProductModel,
    CounterModel: resolvedModels.CounterModel,
    IdempotencyRecordModel: resolvedModels.IdempotencyRecordModel,
    inventoryService,
    connection
  });

  const purchaseOrderSuggestionService = createPurchaseOrderSuggestionService({
    PurchaseOrderModel: resolvedModels.PurchaseOrderModel,
    SupplierModel: resolvedModels.SupplierModel,
    ProductModel: resolvedModels.ProductModel
  });

  // 09-I1: reporte de ventas de solo lectura sobre el mismo SaleModel; sin
  // transacciones, movimientos ni escrituras.
  const reportSalesService = createReportSalesService({ SaleModel: resolvedModels.SaleModel });

  // 09-I2: ranking histórico de solo lectura sobre el mismo SaleModel; sin
  // consultar Product, sin movimientos ni escrituras.
  const reportTopProductsService = createReportTopProductsService({
    SaleModel: resolvedModels.SaleModel
  });

  // 09-I3: catálogo activo y saldos derivados de pedidos `pending`. Se inyecta
  // la función pura ya verificada de 08; el reporte no modifica ese servicio.
  const reportLowStockService = createReportLowStockService({
    ProductModel: resolvedModels.ProductModel,
    PurchaseOrderModel: resolvedModels.PurchaseOrderModel,
    collectPendingByProduct
  });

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
    productService,
    inventoryService,
    businessSettingsService,
    salePreviewService,
    saleConfirmationService,
    saleCancellationService,
    saleListingService,
    sellerDashboardService,
    purchaseOrderService,
    purchaseOrderSuggestionService,
    reportSalesService,
    reportTopProductsService,
    reportLowStockService,
    hasActiveProducts: activeProductQuery,
    hasPendingOrders: pendingOrderQuery
  };
}
