import { Router } from 'express';

export function createCategoryRouter({ categoryController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/', csrf, categoryController.create);
  router.get('/', categoryController.list);
  router.get('/:id', categoryController.getById);
  router.patch('/:id', csrf, categoryController.update);
  router.patch('/:id/status', csrf, categoryController.setStatus);

  return router;
}
