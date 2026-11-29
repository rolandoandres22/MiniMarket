import {
  validateIdempotencyKey,
  validateInventoryAdjustment,
  validateInventoryEntry,
  validateInventoryMovementsQuery,
  validateInventoryStockQuery
} from '../validators/inventory.validator.js';

/**
 * Arma el controlador de inventario sobre el servicio de movimientos y consultas de stock.
 * @param {Object} inventoryService servicio que registra entradas y ajustes, y consulta stock y movimientos.
 * @returns {{ registerEntry: Function, registerAdjustment: Function, getStock: Function, listMovements: Function }} manejadores para las rutas de inventario.
 */
export function createInventoryController({ inventoryService }) {
  /**
   * Registra una entrada de stock usando la clave de idempotencia de la cabecera y los datos del cuerpo.
   * @param {Object} req request con `Idempotency-Key`, los datos en `req.body` y `req.user.id`.
   * @param {Object} res response donde se replica el resultado del servicio.
   * @returns {Promise<void>} respuesta con el estado y cuerpo indicados por el servicio.
   */
  async function registerEntry(req, res) {
    // IMPORTANTE: la clave `Idempotency-Key` se envía al servicio con cada entrada de stock.
    // Así un reintento de la misma petición no duplica el movimiento de inventario.
    const idempotencyKey = validateIdempotencyKey(req.get('Idempotency-Key'));
    const data = validateInventoryEntry(req.body);
    const result = await inventoryService.registerEntry({
      ...data,
      userId: req.user.id,
      idempotencyKey
    });
    res.status(result.status).json(result.body);
  }

  /**
   * Registra un ajuste de stock con la clave de idempotencia de la cabecera y el usuario autenticado.
   * @param {Object} req request con `Idempotency-Key`, los datos en `req.body` y `req.user.id`.
   * @param {Object} res response donde se refleja el resultado del servicio.
   * @returns {Promise<void>} respuesta con el estado y cuerpo devueltos por el servicio.
   */
  async function registerAdjustment(req, res) {
    const idempotencyKey = validateIdempotencyKey(req.get('Idempotency-Key'));
    const data = validateInventoryAdjustment(req.body);
    const result = await inventoryService.registerAdjustment({
      ...data,
      userId: req.user.id,
      idempotencyKey
    });
    res.status(result.status).json(result.body);
  }

  /**
   * Valida los filtros de `req.query` y consulta el stock resultante.
   * @param {Object} req request con los parámetros de consulta del stock.
   * @param {Object} res response con la consulta.
   * @returns {Promise<void>} respuesta 200 con el stock.
   */
  async function getStock(req, res) {
    const query = validateInventoryStockQuery(req.query);
    res.status(200).json(await inventoryService.getStock(query));
  }

  /**
   * Valida los filtros de `req.query` y responde con el historial de movimientos.
   * @param {Object} req request con los parámetros de consulta de movimientos.
   * @param {Object} res response con el historial.
   * @returns {Promise<void>} respuesta 200 con los movimientos.
   */
  async function listMovements(req, res) {
    const query = validateInventoryMovementsQuery(req.query);
    res.status(200).json(await inventoryService.listMovements(query));
  }

  return { registerEntry, registerAdjustment, getStock, listMovements };
}