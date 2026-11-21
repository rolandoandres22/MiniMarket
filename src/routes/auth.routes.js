import { Router } from 'express';

export function createAuthRouter({ authController, authenticate, csrf, loginLimiter }) {
  const router = Router();

  router.post('/login', loginLimiter, authController.login);
  router.post('/logout', authenticate, csrf, authController.logout);
  router.get('/me', authenticate, authController.me);
  router.patch('/me', authenticate, csrf, authController.updateMe);
  router.patch('/change-password', authenticate, csrf, authController.changePassword);

  return router;
}
