import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';

import { createServices } from '../../src/services/index.js';
import { validationError } from '../../src/utils/httpError.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { SupplierModel } from '../../src/models/supplier.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import { StockMovementModel } from '../../src/models/stockMovement.model.js';
import {
  connectTransactionDb,
  disconnectTestDb,
  resetTransactionData,
  transactionDbAvailable
} from '../helpers/productTransactionDb.js';

const DB_NAME = 'minimarket_test_04_transactions';
const JWT_SECRET = 'test-secret-for-04-transactions-32-caracteres';
const AVAILABLE = transactionDbAvailable(DB_NAME);

function services(overrides = {}) {
  return createServices({ connection: mongooseConnection(), jwtSecret: JWT_SECRET, ...overrides });
}

function mongooseConnection() {
  return ProductModel.db;
}

function payload(overrides = {}) {
  return {
    name: 'Producto transaccional',
    description: 'Base aislada 04',
    stock: 3,
    minStock: 1,
    barcode: 'TX-1',
    categoryId: undefined,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20,
    isActive: true,
    ...overrides
  };
}

/** Siembra directa: el esquema persistido exige salePriceCents y deriva barcodeNormalized. */
function directPayload(overrides = {}) {
  return {
    ...payload(overrides),
    salePriceCents: 1200,
    version: 1
  };
}

function assertHttpError(promise, status, code, field) {
  return assert.rejects(
    promise,
    (error) => {
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      if (field) {
        assert.ok(error.details.some((detail) => detail.field === field));
      }
      return true;
    }
  );
}

if (!AVAILABLE) {
  test('integración transaccional de productos omitida: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('04-productos: transacciones reales en base aislada', () => {
    let connected = false;

    before(async () => {
      connected = await connectTransactionDb(DB_NAME);
      assert.ok(connected, 'debe existir MONGODB_URI de prueba');
    });

    after(async () => {
      if (connected) {
        await disconnectTestDb();
      }
    });

    beforeEach(async () => {
      await resetTransactionData();
    });

    test('un fallo después de la escritura de control revierte toda la transacción', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      await ProductModel.create(
        directPayload({ barcode: 'TX-1', categoryId: category._id.toString() })
      );
      const before = await CategoryModel.findById(category._id);
      const guardBefore = before.guardRevision ?? 0;

      await assertHttpError(
        services().productService.create(
          payload({ barcode: 'tx-1', categoryId: category._id.toString() })
        ),
        409,
        'CONFLICT',
        'barcode'
      );

      assert.equal(await ProductModel.countDocuments({}), 1);
      const after = await CategoryModel.findById(category._id);
      assert.equal(after.guardRevision ?? 0, guardBefore);
    });

    test('la escritura de control y el producto comparten sesión y orden', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      const originalCategoryUpdateOne = CategoryModel.updateOne;
      const originalProductSave = ProductModel.prototype.save;
      const events = [];
      let sessionRef;
      const categoryBefore = await CategoryModel.findById(category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;
      const updatedAtBefore = categoryBefore.updatedAt.toISOString();

      CategoryModel.updateOne = function tracedUpdateOne(filter, update, options) {
        events.push({
          type: 'categoryGuard',
          update,
          timestamps: options?.timestamps,
          session: options?.session
        });
        sessionRef = options?.session;
        return originalCategoryUpdateOne.call(this, filter, update, options);
      };
      ProductModel.prototype.save = function tracedSave(options = {}) {
        events.push({ type: 'productSave', session: options.session });
        return originalProductSave.call(this, options);
      };

      let created;
      try {
        created = await services().productService.create(
          payload({ barcode: 'TX-2', categoryId: category._id.toString() })
        );
      } finally {
        CategoryModel.updateOne = originalCategoryUpdateOne;
        ProductModel.prototype.save = originalProductSave;
      }

      assert.deepEqual(
        events.map((event) => event.type),
        ['categoryGuard', 'productSave']
      );
      assert.ok(sessionRef, 'la escritura de control debe usar una sesión transaccional');
      assert.equal(events[1].session, sessionRef, 'Product debe usar la misma sesión');
      assert.deepEqual(events[0].update, { $inc: { guardRevision: 1 } });
      assert.equal(events[0].timestamps, false);
      assert.equal(created.salePriceCents, 1200);

      const categoryAfterGuard = await CategoryModel.findById(category._id);
      assert.equal(categoryAfterGuard.guardRevision ?? 0, guardBefore + 1);
      assert.equal(categoryAfterGuard.updatedAt.toISOString(), updatedAtBefore);
      assert.equal('guardRevision' in categoryAfterGuard.toJSON(), false);

      let portContext;
      let statusUpdateSession;
      const originalProductUpdateOne = ProductModel.updateOne;
      const noPendingOrders = async (productId, context) => {
        portContext = { productId, session: context?.session };
        return false;
      };
      ProductModel.updateOne = function tracedStatusUpdate(filter, update, options) {
        statusUpdateSession = options?.session;
        return originalProductUpdateOne.call(this, filter, update, options);
      };

      try {
        await services({ hasPendingOrders: noPendingOrders }).productService.setStatus(created.id, {
          expectedVersion: 1,
          isActive: false
        });
      } finally {
        ProductModel.updateOne = originalProductUpdateOne;
      }

      assert.equal(portContext.productId, created.id);
      assert.ok(statusUpdateSession, 'el cambio de estado debe escribir con sesión');
      assert.equal(portContext.session, statusUpdateSession, 'el puerto y la escritura comparten sesión');
    });

    test('un reintento transitorio vuelve a leer la versión real y rechaza la obsoleta', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      const product = await ProductModel.create(
        directPayload({ barcode: 'TX-3', categoryId: category._id.toString() })
      );
      await ProductModel.updateOne(
        { _id: product._id },
        { $inc: { version: 1 }, $set: { name: 'Versión dos' } },
        { timestamps: false }
      );

      const originalFindById = ProductModel.findById;
      const originalUpdateOne = ProductModel.updateOne;
      const reads = [];
      let writeAttempts = 0;
      let firstRead = true;

      ProductModel.findById = function tracedFindById(id) {
        const query = originalFindById.call(this, id);
        return {
          session(session) {
            query.session(session);
            return this;
          },
          then(resolve, reject) {
            return query
              .then((document) => {
                if (document) {
                  if (firstRead) {
                    firstRead = false;
                    document.version = 1; // simula snapshot obsoleto del primer intento
                  }
                  reads.push(document.version);
                }
                return document;
              })
              .then(resolve, reject);
          }
        };
      };
      ProductModel.updateOne = function tracedUpdateOne(filter, update, options) {
        writeAttempts += 1;
        if (writeAttempts === 1) {
          throw Object.assign(new Error('TransientTransactionError simulado'), {
            errorLabels: ['TransientTransactionError']
          });
        }
        return originalUpdateOne.call(this, filter, update, options);
      };

      try {
        await assertHttpError(
          services().productService.update(product.id, {
            expectedVersion: 1,
            name: 'No debe persistir'
          }),
          409,
          'CONFLICT',
          'expectedVersion'
        );
      } finally {
        ProductModel.findById = originalFindById;
        ProductModel.updateOne = originalUpdateOne;
      }

      assert.deepEqual(reads, [1, 2]);
      assert.equal(writeAttempts, 1);
      const after = await ProductModel.findById(product._id);
      assert.equal(after.version, 2);
      assert.equal(after.name, 'Versión dos');
    });

    test('D9 #154: reintento transitorio sin cambios externos confirma una sola vez', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      const product = await ProductModel.create(
        directPayload({ barcode: 'TX-154', categoryId: category._id.toString() })
      );
      const before = await ProductModel.findById(product._id);
      const beforeVersion = before.version;
      const beforeUpdatedAt = before.updatedAt.toISOString();
      const categoryBefore = await CategoryModel.findById(category._id);
      const guardBefore = categoryBefore.guardRevision ?? 0;

      const originalFindById = ProductModel.findById;
      const originalUpdateOne = ProductModel.updateOne;
      const reads = [];
      const attempts = [];
      const applied = [];

      ProductModel.findById = function tracedFindById(id) {
        reads.push(String(id));
        return originalFindById.call(this, id);
      };
      ProductModel.updateOne = function tracedUpdateOne(filter, update, options) {
        attempts.push({
          versionInc: update.$inc?.version,
          updatedAt: update.$set?.updatedAt?.toISOString(),
          session: Boolean(options?.session)
        });
        if (attempts.length === 1) {
          throw Object.assign(new Error('TransientTransactionError simulado'), {
            errorLabels: ['TransientTransactionError']
          });
        }
        applied.push({
          versionInc: update.$inc.version,
          updatedAt: update.$set.updatedAt.toISOString()
        });
        return originalUpdateOne.call(this, filter, update, options);
      };

      let result;
      try {
        result = await services().productService.update(product.id, {
          expectedVersion: beforeVersion,
          name: 'Confirmado una sola vez'
        });
      } finally {
        ProductModel.findById = originalFindById;
        ProductModel.updateOne = originalUpdateOne;
      }

      assert.ok(reads.length >= 2, 'el reintento debe releer el producto');
      assert.deepEqual(reads.slice(0, 2), [product.id, product.id], 'sin cambios externos se releyó dos veces el mismo producto');
      assert.equal(new Set(reads).size, 1, 'ninguna relectura observó otro producto');
      assert.equal(attempts.length, 2, 'un intento transitorio y un reintento');
      assert.equal(applied.length, 1, 'solo una escritura alcanzó MongoDB');
      assert.equal(applied[0].versionInc, 1);
      assert.equal(result.version, beforeVersion + 1);
      assert.equal(new Date(result.updatedAt).toISOString(), applied[0].updatedAt);

      const after = await ProductModel.findById(product._id);
      assert.equal(after.version, beforeVersion + 1, 'version aumentó exactamente una vez');
      assert.equal(after.updatedAt.toISOString(), applied[0].updatedAt, 'updatedAt se perscribió una sola vez');
      assert.notEqual(after.updatedAt.toISOString(), beforeUpdatedAt);
      assert.equal(after.name, 'Confirmado una sola vez');
      assert.equal(await ProductModel.countDocuments({}), 1, 'no se duplicó el producto');
      assert.equal((await CategoryModel.findById(category._id)).guardRevision ?? 0, guardBefore);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('D9 #155: error 400 posterior al guard revierte Category y Product', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      const before = await CategoryModel.findById(category._id);
      const guardBefore = before.guardRevision ?? 0;
      const updatedAtBefore = before.updatedAt.toISOString();

      const originalCategoryUpdateOne = CategoryModel.updateOne;
      const originalSave = ProductModel.prototype.save;
      const events = [];
      let guardSession;

      CategoryModel.updateOne = function tracedUpdateOne(filter, update, options) {
        events.push('categoryGuard');
        guardSession = options?.session;
        return originalCategoryUpdateOne.call(this, filter, update, options);
      };
      ProductModel.prototype.save = async function tracedSave(options = {}) {
        events.push('productSave');
        if (options.session !== guardSession) {
          throw new Error('el guard y Product no comparten sesión');
        }
        throw validationError([
          { field: 'suppliers', message: 'Proveedor inválido detectado después de la escritura de control' }
        ]);
      };

      try {
        await assertHttpError(
          services().productService.create(
            payload({
              barcode: 'TX-155',
              categoryId: category._id.toString(),
              suppliers: [],
              primarySupplier: null
            })
          ),
          400,
          'VALIDATION_ERROR',
          'suppliers'
        );
      } finally {
        CategoryModel.updateOne = originalCategoryUpdateOne;
        ProductModel.prototype.save = originalSave;
      }

      // Condición inyectada: el orden natural valida proveedores antes del guard.
      // No se afirma que el flujo de producción detecte el proveedor en ese punto.
      assert.deepEqual(events, ['categoryGuard', 'productSave']);
      assert.ok(guardSession, 'la escritura de control usó una sesión transaccional');
      assert.equal(await ProductModel.countDocuments({}), 0);

      const after = await CategoryModel.findById(category._id);
      assert.equal(after.guardRevision ?? 0, guardBefore, 'guardRevision se revirtió');
      assert.equal(after.updatedAt.toISOString(), updatedAtBefore);
      assert.equal(await StockMovementModel.countDocuments({}), 0);
    });

    test('D9 #155: controles 400/404/409 por proveedor inválido sin escrituras', async () => {
      const category = await CategoryModel.create({ name: 'Transaccional', isActive: true });
      const activeSupplier = await SupplierModel.create({ businessName: 'Proveedor activo D9' });
      const inactiveSupplier = await SupplierModel.create({
        businessName: 'Proveedor inactivo D9',
        isActive: false
      });
      const ghostId = new Types.ObjectId().toString();
      const cases = [
        {
          name: '400 por identificador inválido',
          overrides: { suppliers: ['no-es-un-id'], primarySupplier: null },
          status: 400,
          code: 'VALIDATION_ERROR',
          field: 'suppliers'
        },
        {
          name: '400 por principal ajeno a suppliers',
          overrides: { suppliers: [activeSupplier._id.toString()], primarySupplier: ghostId },
          status: 400,
          code: 'VALIDATION_ERROR',
          field: 'primarySupplier'
        },
        {
          name: '404 por proveedor no persistido',
          overrides: { suppliers: [ghostId], primarySupplier: ghostId },
          status: 404,
          code: 'NOT_FOUND',
          field: 'suppliers'
        },
        {
          name: '409 por proveedor inactivo',
          overrides: {
            suppliers: [inactiveSupplier._id.toString()],
            primarySupplier: inactiveSupplier._id.toString()
          },
          status: 409,
          code: 'CONFLICT',
          field: 'suppliers'
        }
      ];

      for (const item of cases) {
        const categoryBefore = await CategoryModel.findById(category._id);
        const guardBefore = categoryBefore.guardRevision ?? 0;
        const updatedAtBefore = categoryBefore.updatedAt.toISOString();

        await assertHttpError(
          services().productService.create(
            payload({ barcode: `TX-155-${item.status}`, categoryId: category._id.toString(), ...item.overrides })
          ),
          item.status,
          item.code,
          item.field
        );

        const categoryAfter = await CategoryModel.findById(category._id);
        assert.equal(categoryAfter.guardRevision ?? 0, guardBefore, item.name);
        assert.equal(categoryAfter.updatedAt.toISOString(), updatedAtBefore, item.name);
        assert.equal(await ProductModel.countDocuments({}), 0, item.name);
        assert.equal(await StockMovementModel.countDocuments({}), 0, item.name);
      }
    });
  });
}
