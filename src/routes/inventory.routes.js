import { Router } from 'express';

export function createInventoryRouter({ inventoryController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/entries', csrf, inventoryController.registerEntry);
  router.post('/adjustments', csrf, inventoryController.registerAdjustment);
  router.get('/stock', inventoryController.getStock);
  router.get('/movements', inventoryController.listMovements);

  return router;
}