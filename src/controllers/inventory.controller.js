import {
  validateIdempotencyKey,
  validateInventoryAdjustment,
  validateInventoryEntry,
  validateInventoryMovementsQuery,
  validateInventoryStockQuery
} from '../validators/inventory.validator.js';

export function createInventoryController({ inventoryService }) {
  async function registerEntry(req, res) {
    const idempotencyKey = validateIdempotencyKey(req.get('Idempotency-Key'));
    const data = validateInventoryEntry(req.body);
    const result = await inventoryService.registerEntry({
      ...data,
      userId: req.user.id,
      idempotencyKey
    });
    res.status(result.status).json(result.body);
  }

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

  async function getStock(req, res) {
    const query = validateInventoryStockQuery(req.query);
    res.status(200).json(await inventoryService.getStock(query));
  }

  async function listMovements(req, res) {
    const query = validateInventoryMovementsQuery(req.query);
    res.status(200).json(await inventoryService.listMovements(query));
  }

  return { registerEntry, registerAdjustment, getStock, listMovements };
}