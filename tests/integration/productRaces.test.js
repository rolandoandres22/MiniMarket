import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createServices } from '../../src/services/index.js';
import { CategoryModel } from '../../src/models/category.model.js';
import { ProductModel } from '../../src/models/product.model.js';
import {
  connectTransactionDb,
  disconnectTestDb,
  resetTransactionData,
  transactionDbAvailable
} from '../helpers/productTransactionDb.js';

const DB_NAME = 'minimarket_test_04_races';
const JWT_SECRET = 'test-secret-for-04-races-32-caracteres';
const RACES_ENABLED = process.env.PRODUCT_RACE_TESTS === '1';

/** Barrera: ambas transacciones leen antes de escribir para forzar WriteConflict real. */
function barrier(size, timeoutMs = 5000) {
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(release, timeoutMs);
  timer.unref?.();
  let arrived = 0;

  return async function arrive() {
    arrived += 1;
    if (arrived >= size) {
      clearTimeout(timer);
      release();
    }
    await ready;
  };
}

function directProduct(categoryId, barcode, isActive = true) {
  return {
    name: 'Producto de carrera',
    description: '',
    stock: 0,
    minStock: 0,
    barcode,
    categoryId,
    pricingMode: 'MANUAL',
    costPriceCents: null,
    profitPercentage: null,
    salePriceCents: 1000,
    isActive,
    version: 1
  };
}

function createPayload(categoryId, barcode, isActive = true) {
  return {
    name: 'Producto de carrera',
    barcode,
    categoryId,
    pricingMode: 'CALCULATED',
    costPriceCents: 1000,
    profitPercentage: 20,
    isActive
  };
}

function assertConflict(result) {
  assert.equal(result.status, 'rejected', 'la operación perdedora debe fallar');
  assert.equal(result.reason.status, 409, 'el perdedor debe recibir 409, nunca 500');
  assert.equal(result.reason.code, 'CONFLICT');
}

/**
 * Ejecuta una mutación de producto frente a la baja de categoría en la misma
 * base y conexión. Se usa el adaptador real que construye `createServices` a
 * partir de `ProductModel`; la consulta y la escritura de control se sincronizan
 * en la misma barrera para forzar el WriteConflict en Atlas.
 */
async function raceAgainstCategoryClose({ productWork, categoryWork, categoryId }) {
  const arrive = barrier(2);
  const originalUpdateOne = CategoryModel.updateOne;
  const originalCountDocuments = ProductModel.countDocuments;
  const originalStartSession = ProductModel.db.startSession;
  let sessions = 0;

  CategoryModel.updateOne = async function guardedUpdateOne(filter, update, options) {
    if (update?.$inc && update.$inc.guardRevision !== undefined) {
      await arrive();
    }
    return originalUpdateOne.call(this, filter, update, options);
  };

  // Envuelve el conteo sin romper la interfaz de query: createServices construye
  // el adaptador real de hasActiveProducts y le pasa la sesión de la transacción.
  ProductModel.countDocuments = function countedDocuments(filter) {
    const query = originalCountDocuments.call(this, filter);
    return {
      session(session) {
        query.session(session);
        return this;
      },
      then(resolve, reject) {
        return query
          .then(async (count) => {
            await arrive();
            return count;
          })
          .then(resolve, reject);
      }
    };
  };

  ProductModel.db.startSession = function countedStartSession(...args) {
    sessions += 1;
    return originalStartSession.apply(this, args);
  };

  try {
    const services = createServices({ connection: ProductModel.db, jwtSecret: JWT_SECRET });

    const results = await Promise.allSettled([
      productWork(services, categoryId),
      categoryWork(services, categoryId)
    ]);
    results.sessions = sessions;
    return results;
  } finally {
    ProductModel.db.startSession = originalStartSession;
    ProductModel.countDocuments = originalCountDocuments;
    CategoryModel.updateOne = originalUpdateOne;
  }
}

if (!RACES_ENABLED) {
  test('carreras Atlas omitidas: requiere PRODUCT_RACE_TESTS=1', { skip: true }, () => {});
} else if (!transactionDbAvailable(DB_NAME)) {
  test('carreras Atlas omitidas: falta MONGODB_URI', { skip: true }, () => {});
} else {
  describe('04-productos: carreras reales en base Atlas aislada', () => {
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

    test('alta de producto activo frente a baja de categoría: gana uno solo', async () => {
      const category = await CategoryModel.create({ name: 'Carrera activa', isActive: true });
      const results = await raceAgainstCategoryClose({
        categoryId: category._id.toString(),
        productWork: (services, id) =>
          services.productService.create(createPayload(id, 'RACE-ACTIVE')),
        categoryWork: (services, id) => services.categoryService.setStatus(id, false)
      });
      const [product, closed] = results;
      assert.ok(results.sessions >= 3, 'la carrera debe provocar al menos un reintento transaccional');

      const afterCategory = await CategoryModel.findById(category._id);
      const saved = await ProductModel.findOne({ barcode: 'RACE-ACTIVE' });

      if (product.status === 'fulfilled') {
        assertConflict(closed);
        assert.equal(afterCategory.isActive, true);
        assert.ok(saved, 'si gana el alta, el producto debe persistir');
        assert.equal(saved.isActive, true);
      } else {
        assertConflict(product);
        assert.equal(closed.status, 'fulfilled');
        assert.equal(afterCategory.isActive, false);
        assert.equal(saved, null, 'si gana la baja, no debe quedar producto activo');
      }
      assert.equal(await ProductModel.countDocuments({ isActive: true }), product.status === 'fulfilled' ? 1 : 0);
    });

    test('alta de producto inactivo frente a baja: la baja no se bloquea', async () => {
      const category = await CategoryModel.create({ name: 'Carrera inactiva', isActive: true });
      const results = await raceAgainstCategoryClose({
        categoryId: category._id.toString(),
        productWork: (services, id) =>
          services.productService.create(createPayload(id, 'RACE-INACTIVE', false)),
        categoryWork: (services, id) => services.categoryService.setStatus(id, false)
      });
      const [product, closed] = results;
      assert.ok(results.sessions >= 3, 'la carrera debe provocar al menos un reintento transaccional');

      const afterCategory = await CategoryModel.findById(category._id);
      const saved = await ProductModel.findOne({ barcode: 'RACE-INACTIVE' });

      assert.equal(closed.status, 'fulfilled', 'la baja debe prosperar sin productos activos');
      assert.equal(afterCategory.isActive, false);
      if (product.status === 'fulfilled') {
        assert.ok(saved, 'si gana el alta, el producto inactivo se conserva sin cascadas');
        assert.equal(saved.isActive, false);
      } else {
        assertConflict(product);
        assert.equal(saved, null, 'si gana la baja, el alta se rechaza sin producto');
      }
      assert.equal(await ProductModel.countDocuments({ isActive: true }), 0);
    });

    test('activación de producto frente a baja de categoría: gana uno solo', async () => {
      const category = await CategoryModel.create({ name: 'Carrera activación', isActive: true });
      const seed = await ProductModel.create(directProduct(category._id, 'RACE-ACTIVATE', false));

      const results = await raceAgainstCategoryClose({
        categoryId: category._id.toString(),
        productWork: (services) =>
          services.productService.setStatus(seed.id, { expectedVersion: 1, isActive: true }),
        categoryWork: (services, id) => services.categoryService.setStatus(id, false)
      });
      const [activation, closed] = results;
      assert.ok(results.sessions >= 3, 'la carrera debe provocar al menos un reintento transaccional');

      const afterCategory = await CategoryModel.findById(category._id);
      const afterProduct = await ProductModel.findById(seed._id);

      if (activation.status === 'fulfilled') {
        assertConflict(closed);
        assert.equal(afterCategory.isActive, true);
        assert.equal(afterProduct.isActive, true);
      } else {
        assertConflict(activation);
        assert.equal(closed.status, 'fulfilled');
        assert.equal(afterCategory.isActive, false);
        assert.equal(afterProduct.isActive, false);
      }
    });

    test('reasignación frente a baja de la categoría destino: gana uno solo', async () => {
      const source = await CategoryModel.create({ name: 'Carrera origen', isActive: true });
      const target = await CategoryModel.create({ name: 'Carrera destino', isActive: true });
      const seed = await ProductModel.create(directProduct(source._id, 'RACE-REASSIGN', true));

      const results = await raceAgainstCategoryClose({
        categoryId: target._id.toString(),
        productWork: (services) =>
          services.productService.update(seed.id, {
            expectedVersion: 1,
            categoryId: target._id.toString()
          }),
        categoryWork: (services, id) => services.categoryService.setStatus(id, false)
      });
      const [reassigned, closed] = results;
      assert.ok(results.sessions >= 3, 'la carrera debe provocar al menos un reintento transaccional');

      const afterSource = await CategoryModel.findById(source._id);
      const afterTarget = await CategoryModel.findById(target._id);
      const afterProduct = await ProductModel.findById(seed._id);

      assert.equal(afterSource.isActive, true, 'la categoría de origen no se toca');
      if (reassigned.status === 'fulfilled') {
        assertConflict(closed);
        assert.equal(afterTarget.isActive, true);
        assert.equal(String(afterProduct.categoryId), target._id.toString());
        assert.equal(afterProduct.isActive, true);
      } else {
        assertConflict(reassigned);
        assert.equal(closed.status, 'fulfilled');
        assert.equal(afterTarget.isActive, false);
        assert.equal(String(afterProduct.categoryId), source._id.toString());
      }
    });

    test('reasignación de producto inactivo frente a baja de la categoría destino', async () => {
      const source = await CategoryModel.create({ name: 'Carrera origen inactivo', isActive: true });
      const target = await CategoryModel.create({ name: 'Carrera destino inactivo', isActive: true });
      const seed = await ProductModel.create(directProduct(source._id, 'RACE-REASSIGN-IDLE', false));

      const results = await raceAgainstCategoryClose({
        categoryId: target._id.toString(),
        productWork: (services) =>
          services.productService.update(seed.id, {
            expectedVersion: 1,
            categoryId: target._id.toString()
          }),
        categoryWork: (services, id) => services.categoryService.setStatus(id, false)
      });
      const [reassigned, closed] = results;
      assert.ok(results.sessions >= 3, 'la carrera debe provocar al menos un reintento transaccional');

      const afterTarget = await CategoryModel.findById(target._id);
      const afterProduct = await ProductModel.findById(seed._id);

      assert.equal(closed.status, 'fulfilled', 'un producto inactivo no bloquea la baja');
      assert.equal(afterTarget.isActive, false);
      assert.equal(afterProduct.isActive, false, 'la reasignación no cambia el estado del producto');
      if (reassigned.status === 'fulfilled') {
        assert.equal(String(afterProduct.categoryId), target._id.toString());
      } else {
        assertConflict(reassigned);
        assert.equal(String(afterProduct.categoryId), source._id.toString());
      }
      assert.equal(await ProductModel.countDocuments({ isActive: true }), 0);
    });
  });
}
