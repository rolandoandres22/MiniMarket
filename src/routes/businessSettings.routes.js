import { Router } from 'express';

export function createBusinessSettingsRouter({
  businessSettingsController,
  authenticate,
  authorize,
  csrf
}) {
  const router = Router();

  router.use(authenticate);

  // GET no muta: exento de CSRF (ADR-001). PATCH exige admin y doble envío.
  router.get('/', businessSettingsController.get);
  router.patch('/', authorize('admin'), csrf, businessSettingsController.update);

  // No hay ruta de ticket ni POST: 07 reutilizará este documento y añadirá el PDF.
  return router;
}
