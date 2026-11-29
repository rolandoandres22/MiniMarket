import { HttpError, fieldError, notFound, validationError } from '../utils/httpError.js';
import { escapeRegex } from '../utils/normalize.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

/**
 * Comprueba que el identificador tenga formato de ObjectId de 24 caracteres hexadecimales.
 * @param {*} id Valor a comprobar.
 * @returns {string} Identificador convertido a cadena.
 * @throws {HttpError} Si el formato no es válido.
 */
function assertObjectId(id) {
  const value = String(id ?? '');
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw validationError([fieldError('id', 'El identificador no tiene un formato válido')]);
  }

  return value;
}

/**
 * Convierte la violación del índice único de CUIT en un conflicto por ese campo.
 * Los errores que no son duplicados se propagan sin modificar.
 * @param {object} error Error capturado durante la escritura.
 * @returns {never} No devuelve valor: siempre termina lanzando.
 * @throws {HttpError} El error original o un 409 con el CUIT repetido.
 */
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
 * @param {object} changes Campos ya validados del proveedor.
 * @returns {object} Documento de actualización listo para MongoDB.
 */
function toUpdate(changes) {
  const update = { ...changes };
  if (Object.prototype.hasOwnProperty.call(update, 'cuit') && update.cuit === undefined) {
    delete update.cuit;
    update.$unset = { cuit: '' };
  }

  return update;
}

/**
 * Crea el servicio de proveedores sobre el modelo inyectado.
 * @param {{SupplierModel: object}} [options] Dependencias del servicio.
 * @returns {{create: Function, getById: Function, update: Function, setStatus: Function, list: Function}} Operaciones expuestas.
 */
export function createSupplierService({ SupplierModel } = {}) {
  /**
   * Inserta un proveedor nuevo y convierte un CUIT repetido en conflicto.
   * @param {object} data Datos del proveedor a crear.
   * @returns {Promise<object>} Proveedor recién creado.
   */
  async function create(data) {
    try {
      return await SupplierModel.create(data);
    } catch (error) {
      translateDuplicate(error);
    }
  }

  /**
   * Busca un proveedor por identificador, validando antes su formato.
   * @param {*} id Identificador del proveedor.
   * @returns {Promise<object>} Proveedor encontrado.
   * @throws {HttpError} Si el id es inválido o el proveedor no existe.
   */
  async function getById(id) {
    const supplier = await SupplierModel.findById(assertObjectId(id));
    if (!supplier) {
      throw notFound('Proveedor no encontrado');
    }

    return supplier;
  }

  /**
   * Modifica los campos de un proveedor existente tras validar su identificador.
   * @param {*} id Identificador del proveedor.
   * @param {object} changes Campos a actualizar.
   * @returns {Promise<object>} Proveedor con los cambios aplicados.
   * @throws {HttpError} Si el id es inválido, no existe o el CUIT ya está registrado.
   */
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

  /**
   * Activa o desactiva un proveedor existente, comprobando primero que esté presente.
   * @param {*} id Identificador del proveedor.
   * @param {boolean} isActive Estado que se quiere persistir.
   * @returns {Promise<object>} Proveedor con el estado actualizado.
   * @throws {HttpError} Si el id es inválido o el proveedor no existe.
   */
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

  /**
   * Lista proveedores paginados con filtros por estado y por razón social o CUIT.
   * @param {{page?: number, limit?: number, isActive?: boolean, q?: string}} [options] Criterios de paginación y búsqueda.
   * @returns {Promise<{items: Array, page: number, limit: number, total: number, totalPages: number}>} Página de resultados con sus totales.
   */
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
