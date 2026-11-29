import { Router } from 'express';

// IMPORTANTE: alta, edición, reseteo de contraseña y cambio de estado escriben
// con la cookie de sesión, por eso piden CSRF. Listar y ver detalle solo leen.
/**
 * Arma los endpoints de gestión de usuarios, restringidos al administrador.
 * Incluye alta, listado, detalle, edición, reseteo de contraseña y cambio de
 * estado; las operaciones que escriben pasan por la defensa CSRF.
 * @param {*} userController Controlador de usuarios.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso a administradores.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de usuarios.
 */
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
