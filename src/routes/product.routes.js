import { Router } from 'express';

export function createProductRouter({ productController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/', csrf, productController.create);
  router.get('/', productController.list);

  // ADR-034: las rutas estáticas van antes de `/:id`.
  router.get('/search', productController.search);
  router.get('/barcode/:code', productController.getByBarcode);

  router.patch('/:id/status', csrf, productController.setStatus);
  router.get('/:id', productController.getById);
  router.patch('/:id', csrf, productController.update);

  // No hay DELETE: la baja es lógica y el código no se libera (ADR-030).
  return router;
}
