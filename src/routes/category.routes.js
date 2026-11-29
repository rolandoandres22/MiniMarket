import { Router } from 'express';

// IMPORTANTE: alta, edición y cambio de estado escriben con la cookie de sesión,
// por eso piden CSRF de doble envío. Los dos GET solo consultan y quedan exentos.
/**
 * Registra los endpoints de categorías para administradores y vendedores.
 * Todas las rutas requieren sesión y uno de esos dos roles; las escrituras
 * piden además la defensa CSRF antes de llegar al controlador.
 * @param {*} categoryController Controlador de categorías.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de categorías.
 */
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
