import { Router } from 'express';

// IMPORTANTE: alta, cambio de estado y edición escriben con la cookie de sesión,
// por eso piden CSRF de doble envío. Las búsquedas y consultas solo leen.
/**
 * Expone los endpoints del catálogo para administradores y vendedores.
 * Las rutas estáticas de búsqueda se declaran antes de `/:id` para que Express
 * no las trate como un identificador, y la baja es lógica (sin DELETE).
 * @param {*} productController Controlador de productos y búsquedas.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de productos.
 */
export function createProductRouter({ productController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/', csrf, productController.create);
  router.get('/', productController.list);

  // ADR-034: las rutas estáticas van antes de `/:id`.
  router.get('/search', productController.search);
  router.get('/search/barcode', productController.searchByBarcode);
  router.get('/barcode/:code', productController.getByBarcode);

  router.patch('/:id/status', csrf, productController.setStatus);
  router.get('/:id', productController.getById);
  router.patch('/:id', csrf, productController.update);

  // No hay DELETE: la baja es lógica y el código no se libera (ADR-030).
  return router;
}
