import { section } from '../components/ui.js';
import { renderBusinessSettingsForm } from '../components/businessSettingsForm.js';

/** Pantalla independiente de configuración general del comercio. */
export function render() {
  return section('Configuración', '', [], renderBusinessSettingsForm());
}
