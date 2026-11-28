import { validateBusinessSettingsPatch } from '../validators/businessSettings.validator.js';

export function createBusinessSettingsController({ businessSettingsService }) {
  async function get(req, res) {
    res.status(200).json(await businessSettingsService.get());
  }

  async function update(req, res) {
    const changes = validateBusinessSettingsPatch(req.body);
    res.status(200).json(await businessSettingsService.update(changes));
  }

  return { get, update };
}
