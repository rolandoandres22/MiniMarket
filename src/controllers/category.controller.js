import {
  validateCreateCategory,
  validateUpdateCategory,
  validateCategoryStatus
} from '../validators/category.validator.js';
import { validateCatalogListing } from '../validators/listing.validator.js';

/**
 * Construye el controlador de categorías apoyado en el servicio de catálogo.
 * @param {Object} categoryService servicio que crea, lista, consulta, edita y activa categorías.
 * @returns {{ create: Function, list: Function, getById: Function, update: Function, setStatus: Function }} manejadores para las rutas de categorías.
 */
export function createCategoryController({ categoryService }) {
  /**
   * Valida los datos del cuerpo y crea una categoría nueva en el catálogo.
   * @param {Object} req request con la categoría en `req.body`.
   * @param {Object} res response con la categoría creada.
   * @returns {Promise<void>} respuesta 201 con la categoría creada.
   */
  async function create(req, res) {
    const data = validateCreateCategory(req.body);
    res.status(201).json(await categoryService.create(data));
  }

  /**
   * Valida los filtros de `req.query` y responde con el listado de categorías.
   * @param {Object} req request con los criterios de listado en `req.query`.
   * @param {Object} res response con el listado.
   * @returns {Promise<void>} respuesta 200 con las categorías que cumplen los filtros.
   */
  async function list(req, res) {
    const options = validateCatalogListing(req.query);
    res.status(200).json(await categoryService.list(options));
  }

  /**
   * Consulta una categoría por el identificador de la URL y responde con ella.
   * @param {Object} req request con `req.params.id`.
   * @param {Object} res response con la categoría encontrada.
   * @returns {Promise<void>} respuesta 200 con la categoría solicitada.
   */
  async function getById(req, res) {
    res.status(200).json(await categoryService.getById(req.params.id));
  }

  /**
   * Valida el parche del cuerpo y lo aplica a la categoría indicada en la URL.
   * @param {Object} req request con `req.params.id` y los cambios en `req.body`.
   * @param {Object} res response con la categoría modificada.
   * @returns {Promise<void>} respuesta 200 con la categoría actualizada.
   */
  async function update(req, res) {
    const changes = validateUpdateCategory(req.body);
    res.status(200).json(await categoryService.update(req.params.id, changes));
  }

  /**
   * Valida el estado del cuerpo y activa o desactiva la categoría indicada en la URL.
   * @param {Object} req request con `req.params.id` e `isActive` en `req.body`.
   * @param {Object} res response con la categoría tras el cambio.
   * @returns {Promise<void>} respuesta 200 con la categoría ya actualizada.
   */
  async function setStatus(req, res) {
    const { isActive } = validateCategoryStatus(req.body);
    res.status(200).json(await categoryService.setStatus(req.params.id, isActive));
  }

  return { create, list, getById, update, setStatus };
}
