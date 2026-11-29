import { Router } from 'express';

/**
 * Configura las rutas del documento único de configuración del negocio.
 * Todo el router exige sesión: la lectura está abierta a los roles autenticados
 * y la actualización queda reservada al administrador con defensa CSRF.
 * @param {*} businessSettingsController Controlador de lectura y actualización.
 * @param {*} authenticate Middleware que valida la sesión activa.
 * @param {*} authorize Middleware que restringe el acceso por rol.
 * @param {*} csrf Middleware de doble envío para la petición que muta.
 * @returns {import('express').Router} Router de configuración del negocio.
 */
export function createBusinessSettingsRouter({
  businessSettingsController,
  authenticate,
  authorize,
  csrf
}) {
  const router = Router();

  router.use(authenticate);

  // IMPORTANTE: PATCH cambia la configuración usando la cookie de sesión, por eso
  // exige además el token CSRF. GET solo lee y no necesita esa defensa.
  // GET no muta: exento de CSRF (ADR-001). PATCH exige admin y doble envío.
  router.get('/', businessSettingsController.get);
  router.patch('/', authorize('admin'), csrf, businessSettingsController.update);

  // No hay ruta de ticket ni POST: 07 reutilizará este documento y añadirá el PDF.
  return router;
}
