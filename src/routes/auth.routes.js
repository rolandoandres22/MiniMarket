import { Router } from 'express';

// IMPORTANTE: logout y los PATCH mutan estado usando la cookie de sesión, por eso
// llevan el middleware CSRF de doble envío. `GET /me` solo lee y queda exento.
/**
 * Arma el router de autenticación con login, cierre de sesión y perfil.
 * El inicio de sesión está limitado por tasa; el resto exige sesión activa y
 * las operaciones que escriben piden además la defensa CSRF.
 * @param {*} authController Controlador con login, logout, me, updateMe y changePassword.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @param {*} loginLimiter Limitador de intentos de inicio de sesión.
 * @returns {import('express').Router} Router configurado de autenticación.
 */
export function createAuthRouter({ authController, authenticate, csrf, loginLimiter }) {
  const router = Router();

  router.post('/login', loginLimiter, authController.login);
  router.post('/logout', authenticate, csrf, authController.logout);
  router.get('/me', authenticate, authController.me);
  router.patch('/me', authenticate, csrf, authController.updateMe);
  router.patch('/change-password', authenticate, csrf, authController.changePassword);

  return router;
}
