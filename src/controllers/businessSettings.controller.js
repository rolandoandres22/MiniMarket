import { validateBusinessSettingsPatch } from '../validators/businessSettings.validator.js';

/**
 * Construye el controlador de configuración del negocio usando su servicio.
 * Expone la lectura completa y la actualización parcial ya validada de la configuración.
 * @param {Object} businessSettingsService servicio que lee y persiste la configuración.
 * @returns {{ get: Function, update: Function }} manejadores para las rutas de configuración.
 */
export function createBusinessSettingsController({ businessSettingsService }) {
  /**
   * Responde con la configuración vigente del negocio, sin usar parámetros de la request.
   * @param {Object} req request sin datos relevantes para esta consulta.
   * @param {Object} res response que recibe la configuración.
   * @returns {Promise<void>} respuesta 200 con la configuración devuelta por el servicio.
   */
  async function get(req, res) {
    res.status(200).json(await businessSettingsService.get());
  }

  /**
   * Valida el parche del cuerpo y lo aplica a la configuración del negocio.
   * @param {Object} req request con los cambios en `req.body`.
   * @param {Object} res response con la configuración resultante.
   * @returns {Promise<void>} respuesta 200 con la configuración actualizada.
   */
  async function update(req, res) {
    const changes = validateBusinessSettingsPatch(req.body);
    res.status(200).json(await businessSettingsService.update(changes));
  }

  return { get, update };
}
