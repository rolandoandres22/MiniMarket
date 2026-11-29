import { Router } from 'express';

// IMPORTANTE: alta, edición y cambio de estado escriben con la cookie de sesión
// y piden CSRF de doble envío. El listado y el detalle solo leen, sin esa defensa.
/**
 * Configura los endpoints de proveedores para administradores y vendedores.
 * Las operaciones de escritura pasan por el middleware CSRF; las dos consultas
 * quedan solo bajo autenticación y control de rol.
 * @param {*} supplierController Controlador de proveedores.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de proveedores.
 */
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
