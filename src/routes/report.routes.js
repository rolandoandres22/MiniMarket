import { Router } from 'express';

/**
 * Los reportes son exclusivos de admin (01:15, 03:40-42). La protección se
 * aplica al router completo para que futuras rutas de 09 la hereden. Los GET
 * están exentos de CSRF (ADR-001); registran `/sales` (I1), `/top-products`
 * (I2) y `/low-stock` (I3).
 * La fábrica comprueba sus dependencias antes de armar el router y devuelve
 * las tres consultas ya protegidas por sesión y rol de administrador.
 * @param {*} reportController Controlador con los tres informes.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso a administradores.
 * @returns {import('express').Router} Router de reportes.
 * @throws {TypeError} Si falta el controlador o alguno de los middlewares.
 */
export function createReportRouter({ reportController, authenticate, authorize } = {}) {
  if (!reportController || !authenticate || !authorize) {
    throw new TypeError('createReportRouter requiere reportController, authenticate y authorize');
  }

  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin'));

  router.get('/sales', reportController.getSalesReport);
  router.get('/top-products', reportController.getTopProductsReport);
  router.get('/low-stock', reportController.getLowStockReport);

  return router;
}
