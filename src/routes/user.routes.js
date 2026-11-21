import { Router } from 'express';

export function createUserRouter({ userController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin'));

  router.post('/', csrf, userController.create);
  router.get('/', userController.list);
  router.get('/:id', userController.getById);
  router.patch('/:id', csrf, userController.update);
  router.patch('/:id/password', csrf, userController.resetPassword);
  router.patch('/:id/status', csrf, userController.setStatus);

  return router;
}
