import { Router } from 'express';

/**
 * Nueve endpoints HTTP autorizados hasta P6. Las consultas también son
 * admin-only (03:33-36) y no registran CSRF; las mutaciones sí (ADR-001).
 * La recepción exige además la cabecera `Idempotency-Key` (ADR-003).
 */
export function createPurchaseOrderRouter({
  purchaseOrderController,
  authenticate,
  authorize,
  csrf
}) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin'));

  router.get('/suggestions', purchaseOrderController.getSuggestions);
  router.post('/', csrf, purchaseOrderController.create);
  router.get('/', purchaseOrderController.list);
  router.get('/:id', purchaseOrderController.getById);
  router.patch('/:id/confirm', csrf, purchaseOrderController.confirm);
  router.post('/:id/receipts', csrf, purchaseOrderController.receive);
  router.patch('/:id/close', csrf, purchaseOrderController.close);
  router.patch('/:id/cancel', csrf, purchaseOrderController.cancel);
  router.patch('/:id', csrf, purchaseOrderController.update);

  return router;
}
