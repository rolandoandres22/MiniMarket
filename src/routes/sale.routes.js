import { Router } from 'express';

/**
 * I3 expone `POST /api/sales/preview`; I4 agrega `POST /api/sales`.
 * I5 agregó la consulta de detalle y la cancelación. D32 agrega `GET /`,
 * lectura paginada sin CSRF, registrada antes de `/:id`. El ticket de 07 es
 * una lectura autenticada: conserva autenticación y roles de ventas, pero no
 * registra el middleware CSRF. Las rutas estáticas se declaran antes de
 * `/:id` para mayor claridad.
 */
export function createSaleRouter({ saleController, ticketController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));
  router.get('/', saleController.list);
  router.post('/preview', csrf, saleController.preview);
  router.post('/', csrf, saleController.confirm);
  router.get('/:id/ticket', ticketController.getTicket);
  router.get('/:id', saleController.getById);
  router.patch('/:id/cancel', csrf, saleController.cancel);

  return router;
}
