import { HttpError, fieldError, notFound, validationError } from '../utils/httpError.js';
import { escapeRegex } from '../utils/normalize.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function assertObjectId(id) {
  const value = String(id ?? '');
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw validationError([fieldError('id', 'El identificador no tiene un formato válido')]);
  }

  return value;
}

function translateDuplicate(error) {
  if (error?.code !== 11000) {
    throw error;
  }

  throw new HttpError(409, 'CONFLICT', 'Ya existe un proveedor con ese CUIT', [
    fieldError('cuit', 'El CUIT ya está registrado')
  ]);
}

/**
 * Convierte los cambios validados en un update atómico de un documento.
 * `cuit: undefined` significa "sin CUIT" y se aplica con $unset para que el
 * índice parcial libere la clave anterior (ADR-025).
 */
function toUpdate(changes) {
  const update = { ...changes };
  if (Object.prototype.hasOwnProperty.call(update, 'cuit') && update.cuit === undefined) {
    delete update.cuit;
    update.$unset = { cuit: '' };
  }

  return update;
}

export function createSupplierService({ SupplierModel } = {}) {
  async function create(data) {
    try {
      return await SupplierModel.create(data);
    } catch (error) {
      translateDuplicate(error);
    }
  }

  async function getById(id) {
    const supplier = await SupplierModel.findById(assertObjectId(id));
    if (!supplier) {
      throw notFound('Proveedor no encontrado');
    }

    return supplier;
  }

  async function update(id, changes) {
    assertObjectId(id);

    try {
      const supplier = await SupplierModel.findByIdAndUpdate(id, toUpdate(changes), {
        new: true,
        runValidators: true
      });
      if (!supplier) {
        throw notFound('Proveedor no encontrado');
      }

      return supplier;
    } catch (error) {
      translateDuplicate(error);
    }
  }

  async function setStatus(id, isActive) {
    await getById(id);

    const supplier = await SupplierModel.findByIdAndUpdate(
      id,
      { isActive },
      { new: true, runValidators: true }
    );
    if (!supplier) {
      throw notFound('Proveedor no encontrado');
    }

    return supplier;
  }

  async function list({ page = 1, limit = 20, isActive, q } = {}) {
    const filter = {};
    if (isActive !== undefined) {
      filter.isActive = isActive;
    }
    if (q) {
      const pattern = { $regex: escapeRegex(q), $options: 'i' };
      filter.$or = [{ businessName: pattern }, { cuit: pattern }];
    }

    const [total, items] = await Promise.all([
      SupplierModel.countDocuments(filter),
      SupplierModel.find(filter)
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
