import { HttpError, fieldError, notFound, validationError } from '../utils/httpError.js';
import { escapeRegex } from '../utils/normalize.js';
import { PRODUCT_QUERY_UNAVAILABLE, resolveActiveProductQuery } from './activeProductQuery.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function assertObjectId(id) {
  const value = String(id ?? '');
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw validationError([fieldError('id', 'El identificador no tiene un formato válido')]);
  }

  return value;
}

function conflictWithDetails(message, details) {
  return new HttpError(409, 'CONFLICT', message, details);
}

function translateDuplicate(error) {
  if (error?.code !== 11000) {
    throw error;
  }

  throw conflictWithDetails('Ya existe una categoría con ese nombre', [
    fieldError('name', 'El nombre ya está registrado')
  ]);
}

export function createCategoryService({ CategoryModel, hasActiveProducts } = {}) {
  const activeProductQuery = resolveActiveProductQuery(hasActiveProducts);

  async function create(data) {
    try {
      return await CategoryModel.create(data);
    } catch (error) {
      translateDuplicate(error);
    }
  }

  async function getById(id) {
    const category = await CategoryModel.findById(assertObjectId(id));
    if (!category) {
      throw notFound('Categoría no encontrada');
    }

    return category;
  }

  async function update(id, changes) {
    assertObjectId(id);

    try {
      const category = await CategoryModel.findByIdAndUpdate(id, changes, {
        new: true,
        runValidators: true
      });
      if (!category) {
        throw notFound('Categoría no encontrada');
      }

      return category;
    } catch (error) {
      translateDuplicate(error);
    }
  }

  /**
   * Guarda fail-closed (ADR-027). La comprobación se hace antes de escribir.
   * Cualquier resultado distinto de `false` bloquea la desactivación.
   */
  async function setStatus(id, isActive) {
    await getById(id);

    if (isActive === false) {
      let hasProducts;
      try {
        hasProducts = await activeProductQuery(id);
      } catch {
        hasProducts = PRODUCT_QUERY_UNAVAILABLE;
      }

      if (hasProducts === true) {
        throw conflictWithDetails('La categoría tiene productos activos', [
          fieldError('isActive', 'No se puede desactivar una categoría con productos activos')
        ]);
      }

      if (hasProducts !== false) {
        throw conflictWithDetails('Verificación de productos activos no disponible', [
          fieldError('isActive', 'Verificación de productos activos no disponible')
        ]);
      }
    }

    const category = await CategoryModel.findByIdAndUpdate(
      id,
      { isActive },
      { new: true, runValidators: true }
    );
    if (!category) {
      throw notFound('Categoría no encontrada');
    }

    return category;
  }

  async function list({ page = 1, limit = 20, isActive, q } = {}) {
    const filter = {};
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }
    if (q) {
      filter.name = { $regex: escapeRegex(q), $options: 'i' };
    }

    const [total, items] = await Promise.all([
      CategoryModel.countDocuments(filter),
      CategoryModel.find(filter)
        .sort({ createdAt: -1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
    ]);

    return {
      items,
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit)
    };
  }

  return { create, getById, update, setStatus, list };
}
