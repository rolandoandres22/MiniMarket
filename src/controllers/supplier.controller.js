import {
  validateCreateSupplier,
  validateUpdateSupplier,
  validateSupplierStatus
} from '../validators/supplier.validator.js';
import { validateCatalogListing } from '../validators/listing.validator.js';

/**
 * Construye los manejadores HTTP de proveedores con el servicio inyectado.
 * Cada manejador valida la request cuando corresponde y responde con el JSON
 * que devuelve el servicio.
 * @param {object} supplierService Servicio que gestiona los proveedores.
 * @returns {object} Manejadores listos para registrar en las rutas.
 */
export function createSupplierController({ supplierService }) {
  /**
   * Valida el cuerpo, crea el proveedor y responde con el proveedor creado
   * y estado 201.
   * @param {object} req Request HTTP con `body`.
   * @param {object} res Response HTTP; se completa con `res.status(201).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el proveedor creado.
   */
  async function create(req, res) {
    const data = validateCreateSupplier(req.body);
    res.status(201).json(await supplierService.create(data));
  }

  /**
   * Valida los filtros de catálogo de la query, obtiene los proveedores
   * y los responde con estado 200.
   * @param {object} req Request HTTP con `query` de filtros y paginación.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el listado en JSON.
   */
  async function list(req, res) {
    const options = validateCatalogListing(req.query);
    res.status(200).json(await supplierService.list(options));
  }

  /**
   * Obtiene el proveedor indicado en la ruta y lo responde con estado 200.
   * @param {object} req Request HTTP con `params.id`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el proveedor en JSON.
   */
  async function getById(req, res) {
    res.status(200).json(await supplierService.getById(req.params.id));
  }

  /**
   * Valida los cambios del body, actualiza el proveedor de la ruta
   * y responde con el resultado y estado 200.
   * @param {object} req Request HTTP con `params.id` y `body`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el proveedor actualizado.
   */
  async function update(req, res) {
    const changes = validateUpdateSupplier(req.body);
    res.status(200).json(await supplierService.update(req.params.id, changes));
  }

  /**
   * Valida el estado del body, aplica la activación o desactivación al proveedor
   * de la ruta y responde con el resultado y estado 200.
   * @param {object} req Request HTTP con `params.id` y `body.isActive`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el proveedor actualizado.
   */
  async function setStatus(req, res) {
    const { isActive } = validateSupplierStatus(req.body);
    res.status(200).json(await supplierService.setStatus(req.params.id, isActive));
  }

  return { create, list, getById, update, setStatus };
}
