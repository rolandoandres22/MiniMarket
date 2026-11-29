import {
  validateProductBarcodeSearch,
  validateProductListing,
  validateProductSearch
} from '../validators/productListing.validator.js';

/**
 * Construye el controlador de productos a partir del servicio de catálogo.
 * @param {Object} productService servicio que crea, lista, busca, edita y cambia estados de productos.
 * @returns {{ create: Function, list: Function, search: Function, searchByBarcode: Function, getByBarcode: Function, getById: Function, update: Function, setStatus: Function }} manejadores para las rutas de productos.
 */
export function createProductController({ productService }) {
  /**
   * Crea un producto pasando el cuerpo de la request directamente al servicio.
   * @param {Object} req request con los datos del producto en `req.body`.
   * @param {Object} res response con el producto creado.
   * @returns {Promise<void>} respuesta 201 con el producto creado.
   */
  async function create(req, res) {
    res.status(201).json(await productService.create(req.body));
  }

  /**
   * Valida los filtros de listado de `req.query` y responde con los productos que cumplen.
   * @param {Object} req request con los criterios de listado en `req.query`.
   * @param {Object} res response con el listado.
   * @returns {Promise<void>} respuesta 200 con los productos filtrados.
   */
  async function list(req, res) {
    const options = validateProductListing(req.query);
    res.status(200).json(await productService.list(options));
  }

  /**
   * Valida los parámetros de búsqueda de texto de `req.query` y responde con las coincidencias.
   * @param {Object} req request con los términos de búsqueda en `req.query`.
   * @param {Object} res response con los resultados.
   * @returns {Promise<void>} respuesta 200 con los productos encontrados.
   */
  async function search(req, res) {
    const options = validateProductSearch(req.query);
    res.status(200).json(await productService.search(options));
  }

  /**
   * Valida el barcode de `req.query` y devuelve los productos que coinciden con ese código.
   * @param {Object} req request con el filtro de barcode en `req.query`.
   * @param {Object} res response con los productos encontrados.
   * @returns {Promise<void>} respuesta 200 con los productos que coinciden.
   */
  async function searchByBarcode(req, res) {
    // IMPORTANTE: el filtro valida el barcode y consulta por prefijo normalizado.
    // `getByBarcode` exige coincidencia exacta; usar el filtro en listados
    // evita confundir coincidencias parciales con la resolución directa de un producto.
    const options = validateProductBarcodeSearch(req.query);
    res.status(200).json(await productService.searchByBarcode(options));
  }

  /**
   * Busca un producto por el código de barras indicado en la URL.
   * @param {Object} req request con `req.params.code`.
   * @param {Object} res response con el producto.
   * @returns {Promise<void>} respuesta 200 con el producto encontrado.
   */
  async function getByBarcode(req, res) {
    res.status(200).json(await productService.getByBarcode(req.params.code));
  }

  /**
   * Consulta un producto por el identificador indicado en la URL.
   * @param {Object} req request con `req.params.id`.
   * @param {Object} res response con el producto.
   * @returns {Promise<void>} respuesta 200 con el producto solicitado.
   */
  async function getById(req, res) {
    res.status(200).json(await productService.getById(req.params.id));
  }

  /**
   * Aplica al producto de la URL los cambios recibidos en el cuerpo.
   * @param {Object} req request con `req.params.id` y el parche en `req.body`.
   * @param {Object} res response con el producto modificado.
   * @returns {Promise<void>} respuesta 200 con el producto actualizado.
   */
  async function update(req, res) {
    res.status(200).json(await productService.update(req.params.id, req.body));
  }

  /**
   * Cambia el estado del producto indicado en la URL según el cuerpo de la request.
   * @param {Object} req request con `req.params.id` y el nuevo estado en `req.body`.
   * @param {Object} res response con el producto tras el cambio.
   * @returns {Promise<void>} respuesta 200 con el producto ya actualizado.
   */
  async function setStatus(req, res) {
    res.status(200).json(await productService.setStatus(req.params.id, req.body));
  }

  return { create, list, search, searchByBarcode, getByBarcode, getById, update, setStatus };
}
