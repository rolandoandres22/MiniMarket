import { Router } from 'express';

// IMPORTANTE: registrar entradas y ajustes modifica el stock usando la sesión de
// la cookie; CSRF evita que un sitio externo dispare esos cambios sin consentimiento.
/**
 * Define las rutas de inventario para administradores y vendedores.
 * Entradas y ajustes escriben el historial de movimientos y piden CSRF;
 * las consultas de stock y de movimientos solo leen.
 * @param {*} inventoryController Controlador de entradas, ajustes y consultas.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para las peticiones que mutan.
 * @returns {import('express').Router} Router de inventario.
 */
export function createInventoryRouter({ inventoryController, authenticate, authorize, csrf }) {
  const router = Router();

  router.use(authenticate);
  router.use(authorize('admin', 'seller'));

  router.post('/entries', csrf, inventoryController.registerEntry);
  router.post('/adjustments', csrf, inventoryController.registerAdjustment);
  router.get('/stock', inventoryController.getStock);
  router.get('/movements', inventoryController.listMovements);

  return router;
}