import { Router } from 'express';

// IMPORTANTE: crear, confirmar, recibir, cerrar, cancelar y editar usan la cookie
// de sesión y llevan CSRF de doble envío. La recepción también pide Idempotency-Key
// para que un reintento no descuente dos veces el mismo stock.
/**
 * Nueve endpoints HTTP autorizados hasta P6. Las consultas también son
 * admin-only (03:33-36) y no registran CSRF; las mutaciones sí (ADR-001).
 * La recepción exige además la cabecera `Idempotency-Key` (ADR-003).
 * La fábrica toma el controlador y los middlewares inyectados y devuelve el
 * router con sesión y rol de administrador aplicados a todas las rutas.
 * @param {*} purchaseOrderController Controlador de sugerencias, pedidos y recepciones.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso a administradores.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de órdenes de compra.
 */
export function createPurchaseOrderRouter({
  purchaseOrderController,
  authenticate,
  authorize,
  csrf
}) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin'));

  router.get('/suggestions', purchaseOrderController.getSuggestions);
  router.post('/', csrf, purchaseOrderController.create);
  router.get('/', purchaseOrderController.list);
  router.get('/:id', purchaseOrderController.getById);
  router.patch('/:id/confirm', csrf, purchaseOrderController.confirm);
  router.post('/:id/receipts', csrf, purchaseOrderController.receive);
  router.patch('/:id/close', csrf, purchaseOrderController.close);
  router.patch('/:id/cancel', csrf, purchaseOrderController.cancel);
  router.patch('/:id', csrf, purchaseOrderController.update);

  return router;
}
