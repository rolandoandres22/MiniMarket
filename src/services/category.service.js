import { HttpError, fieldError, notFound, validationError } from '../utils/httpError.js';
import { escapeRegex } from '../utils/normalize.js';
import { withTransaction } from '../utils/transaction.js';
import { PRODUCT_QUERY_UNAVAILABLE, resolveActiveProductQuery } from './activeProductQuery.js';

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
 * Construye un error 409 que informa qué campos originaron el conflicto.
 * @param {string} message Mensaje general del conflicto.
 * @param {Array} details Detalles por campo.
 * @returns {HttpError} Error listo para lanzar.
 */
function conflictWithDetails(message, details) {
  return new HttpError(409, 'CONFLICT', message, details);
}

/**
 * Convierte la violación del índice único de nombre en un conflicto por ese campo.
 * Cualquier otro error se propaga sin modificar.
 * @param {object} error Error capturado durante la escritura.
 * @returns {never} No devuelve valor: siempre termina lanzando.
 * @throws {HttpError} El error original o un 409 con el nombre repetido.
 */
function translateDuplicate(error) {
  if (error?.code !== 11000) {
    throw error;
  }

  throw conflictWithDetails('Ya existe una categoría con ese nombre', [
    fieldError('name', 'El nombre ya está registrado')
  ]);
}

/**
 * Crea el servicio de categorías con los modelos y la conexión inyectados.
 * Resuelve desde el inicio la consulta de productos activos que usará al desactivar.
 * @param {{CategoryModel: object, hasActiveProducts?: Function, connection?: object}} [options] Dependencias del servicio.
 * @returns {{create: Function, getById: Function, update: Function, setStatus: Function, list: Function}} Operaciones expuestas.
 */
export function createCategoryService({ CategoryModel, hasActiveProducts, connection } = {}) {
  const activeProductQuery = resolveActiveProductQuery(hasActiveProducts);

  /**
   * Inserta una categoría nueva y convierte un nombre repetido en conflicto.
   * @param {object} data Datos de la categoría a crear.
   * @returns {Promise<object>} Categoría recién creada.
   */
  async function create(data) {
    try {
      return await CategoryModel.create(data);
    } catch (error) {
      translateDuplicate(error);
    }
  }

  /**
   * Busca una categoría por identificador, validando antes su formato.
   * @param {*} id Identificador de la categoría.
   * @returns {Promise<object>} Categoría encontrada.
   * @throws {HttpError} Si el id es inválido o la categoría no existe.
   */
  async function getById(id) {
    const category = await CategoryModel.findById(assertObjectId(id));
    if (!category) {
      throw notFound('Categoría no encontrada');
    }

    return category;
  }

  /**
   * Modifica los campos de una categoría existente tras validar su identificador.
   * @param {*} id Identificador de la categoría.
   * @param {object} changes Campos a actualizar.
   * @returns {Promise<object>} Categoría con los cambios aplicados.
   * @throws {HttpError} Si el id es inválido, no existe o el nombre ya está registrado.
   */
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
   * Recupera la categoría dentro de la transacción para usarla durante la edición.
   * @param {string} id Identificador ya validado de la categoría.
   * @param {object|null} session Sesión de la transacción externa, si hay.
   * @returns {Promise<object>} Categoría encontrada.
   * @throws {HttpError} Si la categoría no existe.
   */
  async function findForUpdate(id, session) {
    const query = CategoryModel.findById(id);
    const category = await (session && typeof query.session === 'function'
      ? query.session(session)
      : query);

    if (!category) {
      throw notFound('Categoría no encontrada');
    }

    return category;
  }

  /**
   * Guarda fail-closed (ADR-027) ejecutado dentro de la transacción compartida
   * de ADR-032. Cualquier resultado distinto de `false` bloquea la baja.
   * @param {*} id Identificador de la categoría.
   * @param {boolean} isActive Estado que se quiere persistir.
   * @returns {Promise<object>} Categoría con el estado actualizado.
   */
  async function setStatus(id, isActive) {
    const categoryId = assertObjectId(id);

    /**
     * Ejecuta el cambio de estado dentro de la transacción compartida.
     * Verifica la categoría, controla los productos activos al desactivar y
     * escribe el estado con la sesión recibida.
     * @param {object|null} session Sesión de la transacción.
     * @returns {Promise<object>} Categoría actualizada.
     * @throws {HttpError} Si hay productos activos, la verificación falla o no existe la categoría.
     */
    const operation = async (session) => {
      await findForUpdate(categoryId, session);

      if (isActive === false) {
        let hasProducts;
        try {
          hasProducts = await (session
            ? activeProductQuery(categoryId, { session })
            : activeProductQuery(categoryId));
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

      const options = { new: true, runValidators: true };
      if (session) {
        options.session = session;
      }

      const category = await CategoryModel.findByIdAndUpdate(categoryId, { isActive }, options);
      if (!category) {
        throw notFound('Categoría no encontrada');
      }

      return category;
    };

    if (!connection || typeof connection.startSession !== 'function') {
      return operation(null);
    }

    return withTransaction(connection, operation);
  }

  /**
   * Lista categorías paginadas con filtros opcionales por estado y por nombre.
   * @param {{page?: number, limit?: number, isActive?: boolean, q?: string}} [options] Criterios de paginación y búsqueda.
   * @returns {Promise<{items: Array, page: number, limit: number, total: number, totalPages: number}>} Página de resultados con sus totales.
   */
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
