import { Router } from 'express';

// IMPORTANTE: preview, confirmación y cancelación cambian estado con la cookie
// de sesión y llevan CSRF; las consultas y el ticket solo leen y quedan exentos.
/**
 * I3 expone `POST /api/sales/preview`; I4 agrega `POST /api/sales`.
 * I5 agregó la consulta de detalle y la cancelación. D32 agrega `GET /`,
 * lectura paginada sin CSRF, registrada antes de `/:id`. El ticket de 07 es
 * una lectura autenticada: conserva autenticación y roles de ventas, pero no
 * registra el middleware CSRF. Las rutas estáticas se declaran antes de
 * `/:id` para mayor claridad.
 * La fábrica arma el router con las dependencias inyectadas, incluida la lectura
 * de ventas propias reservada al seller en `/mine`.
 * @param {*} saleController Controlador de preview, confirmación, consultas y cancelación.
 * @param {*} ticketController Controlador del comprobante de venta.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de ventas.
 */
export function createSaleRouter({ saleController, ticketController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));
  router.get('/', saleController.list);
  // ADR-038: ruta estática antes de `/:id`; el router ya exige sesión y roles
  // de ventas, y esta lectura agregada queda reservada al seller.
  router.get('/mine', authorize('seller'), saleController.mine);
  router.post('/preview', csrf, saleController.preview);
  router.post('/', csrf, saleController.confirm);
  router.get('/:id/ticket', ticketController.getTicket);
  router.get('/:id', saleController.getById);
  router.patch('/:id/cancel', csrf, saleController.cancel);

  return router;
}
