import { Router } from 'express';

export function createSupplierRouter({ supplierController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/', csrf, supplierController.create);
  router.get('/', supplierController.list);
  router.get('/:id', supplierController.getById);
  router.patch('/:id', csrf, supplierController.update);
  router.patch('/:id/status', csrf, supplierController.setStatus);

  return router;
}
