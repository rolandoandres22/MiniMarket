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
 * Adaptador HTTP delgado: valida DTO/parámetros y delega en los servicios.
 * No contiene reglas comerciales ni escribe modelos directamente.
 */
export function createPurchaseOrderController({
  purchaseOrderService,
  purchaseOrderSuggestionService
} = {}) {
  if (!purchaseOrderService || !purchaseOrderSuggestionService) {
    throw new TypeError('createPurchaseOrderController requiere ambos servicios');
  }

  async function getSuggestions(_req, res) {
    const suggestions = await purchaseOrderSuggestionService.getSuggestions();
    res.json(suggestions);
  }

  async function create(req, res) {
    const dto = validatePurchaseOrderCreate(req.body);
    const order = await purchaseOrderService.create({ dto, userId: req.user.id });
    res.status(201).json(order);
  }

  async function list(req, res) {
    const query = validatePurchaseOrderListQuery(req.query);
    const orders = await purchaseOrderService.list(query);
    res.json(orders);
  }

  async function getById(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const order = await purchaseOrderService.getById(id);
    res.json(order);
  }

  async function update(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderUpdate(req.body);
    const order = await purchaseOrderService.update({ id, dto, userId: req.user.id });
    res.json(order);
  }

  async function confirm(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const order = await purchaseOrderService.confirm({ id, userId: req.user.id });
    res.json(order);
  }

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

  async function close(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderClose(req.body);
    const order = await purchaseOrderService.close({ id, dto, userId: req.user.id });
    res.json(order);
  }

  async function cancel(req, res) {
    const id = validatePurchaseOrderObjectId(req.params.id);
    const dto = validatePurchaseOrderCancel(req.body);
    const order = await purchaseOrderService.cancel({ id, dto, userId: req.user.id });
    res.json(order);
  }

  return { getSuggestions, create, list, getById, update, confirm, receive, close, cancel };
}
