import {
  validatePurchaseOrderCancel,
  validatePurchaseOrderClose,
  validatePurchaseOrderCreate,
  validatePurchaseOrderIdempotencyHeader,
  validatePurchaseOrderListQuery,
  validatePurchaseOrderObjectId,
  validatePurchaseOrderReceive,
  validatePurchaseOrderUpdate
} from '../validators/purchaseOrder.validator.js';

/**
 * Construye los manejadores HTTP de órdenes de compra con los servicios inyectados.
 * Cada manejador valida la request y responde con lo que devuelve el servicio;
 * aquí no se aplican reglas comerciales ni se escriben modelos directamente.
 * @param {object} purchaseOrderService Servicio que gestiona las órdenes.
 * @param {object} purchaseOrderSuggestionService Servicio que calcula sugerencias.
 * @returns {object} Manejadores listos para registrar en las rutas.
 * @throws {TypeError} Si no se entregan los dos servicios requeridos.
 */
export function createPurchaseOrderController({
  purchaseOrderService,
  purchaseOrderSuggestionService
} = {}) {
  if (!purchaseOrderService || !purchaseOrderSuggestionService) {
    throw new TypeError('createPurchaseOrderController requiere ambos servicios');
  }

  /**
   * Traduce una consulta sin parámetros en la lista de sugerencias de compra.
   * @param {object} _req Request HTTP; no aporta datos del cliente.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar las sugerencias como JSON.
   */
  async function getSuggestions(_req, res) {
    const suggestions = await purchaseOrderSuggestionService.getSuggestions();
    res.json(suggestions);
  }

  /**
   * Valida el cuerpo de una orden nueva, la crea para el usuario de la sesión
   * y responde con la orden creada y estado 201.
   * @param {object} req Request HTTP con `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.status(201).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden creada.
   */
  async function create(req, res) {
    const dto = validatePurchaseOrderCreate(req.body);
    const order = await purchaseOrderService.create({ dto, userId: req.user.id });
    res.status(201).json(order);
  }

  /**
   * Valida los filtros de la query, obtiene las órdenes que coinciden
   * y las devuelve como JSON.
   * @param {object} req Request HTTP con `query` de filtros y paginación.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el listado en JSON.
   */
  async function list(req, res) {
    const query = validatePurchaseOrderListQuery(req.query);
    const orders = await purchaseOrderService.list(query);
    res.json(orders);
  }

  /**
   * Valida el identificador de la ruta y responde con la orden encontrada.
   * @param {object} req Request HTTP con `params.id`.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden en JSON.
   */
  async function getById(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const order = await purchaseOrderService.getById(id);
    res.json(order);
  }

  /**
   * Valida el id de la ruta y el cuerpo de cambios, actualiza la orden
   * en nombre del usuario y responde con el resultado.
   * @param {object} req Request HTTP con `params.id`, `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden actualizada.
   */
  async function update(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderUpdate(req.body);
    const order = await purchaseOrderService.update({ id, dto, userId: req.user.id });
    res.json(order);
  }

  /**
   * Valida el id de la ruta, confirma la orden indicada y responde con ella.
   * @param {object} req Request HTTP con `params.id` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden confirmada.
   */
  async function confirm(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const order = await purchaseOrderService.confirm({ id, userId: req.user.id });
    res.json(order);
  }

  // IMPORTANTE: la recepción exige la cabecera `Idempotency-Key` y la pasa al servicio.
  // Así un reintento de la misma recepción no genera dos entradas de stock: la
  // clave identifica la operación, no el usuario ni la orden.
  /**
   * Valida id, cabecera de idempotencia y cuerpo de recepción; registra la
   * recepción y responde con la orden resultante y estado 201.
   * @param {object} req Request HTTP con `params.id`, `Idempotency-Key`, `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.status(201).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden recepcionada.
   */
  async function receive(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const idempotencyKey = validatePurchaseOrderIdempotencyHeader(req.get('Idempotency-Key'));
    const dto = validatePurchaseOrderReceive(req.body);
    const order = await purchaseOrderService.receive({
      id,
      dto,
      idempotencyKey,
      userId: req.user.id
    });
    res.status(201).json(order);
  }

  /**
   * Valida el id de la ruta y el cuerpo de cierre, cierra la orden
   * y responde con el resultado.
   * @param {object} req Request HTTP con `params.id`, `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden cerrada.
   */
  async function close(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderClose(req.body);
    const order = await purchaseOrderService.close({ id, dto, userId: req.user.id });
    res.json(order);
  }

  /**
   * Valida el id de la ruta y el motivo de cancelación, anula la orden
   * y responde con la orden cancelada.
   * @param {object} req Request HTTP con `params.id`, `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la orden cancelada.
   */
  async function cancel(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderCancel(req.body);
    const order = await purchaseOrderService.cancel({ id, dto, userId: req.user.id });
    res.json(order);
  }

  return { getSuggestions, create, list, getById, update, confirm, receive, close, cancel };
}
