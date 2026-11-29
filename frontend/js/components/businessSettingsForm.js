import { el } from '../core/dom.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { button, card, field } from './ui.js';
import { settingsService } from '../services/settingsService.js';

/** Formulario de datos del negocio extraído de Mi perfil y reutilizado en Configuración. */
export function renderBusinessSettingsForm() {
  const name = el('input', { class: 'input', maxLength: 150 });
  const address = el('input', { class: 'input', maxLength: 200 });
  const phone = el('input', { class: 'input', maxLength: 30 });
  const footer = el('input', { class: 'input', maxLength: 500 });
  const errorBox = el('p', { class: 'form-error' });
  const save = button('Guardar configuración', { variant: 'secondary' });

  save.addEventListener('click', async () => {
    errorBox.textContent = '';
    if (!name.value.trim() || !address.value.trim() || !phone.value.trim()) {
      errorBox.textContent = 'Nombre, dirección y teléfono son obligatorios.';
      return;
    }
    save.disabled = true;
    try {
      await settingsService.update({
        name: name.value.trim(),
        address: address.value.trim(),
        phone: phone.value.trim(),
        ...(footer.value.trim() ? { footer: footer.value.trim() } : {})
      });
      notify('Configuración comercial guardada', 'success');
    } catch (error) {
      errorBox.textContent = errorMessage(error);
      notifyError(error);
    } finally {
      save.disabled = false;
    }
  });

  const view = card(
    el('h2', { text: 'Datos del negocio (tickets)' }),
    el('p', { class: 'muted', text: 'Se usa en los comprobantes nuevos; no modifica ventas históricas.' }),
    el('div', { class: 'form-grid' },
      field('Nombre', name),
      field('Dirección', address),
      field('Teléfono', phone),
      field('Pie de ticket', footer)
    ),
    errorBox,
    save
  );

  settingsService.get().then((settings) => {
    name.value = settings.name ?? '';
    address.value = settings.address ?? '';
    phone.value = settings.phone ?? '';
    footer.value = settings.footer ?? '';
  }).catch(() => {
    // Sin configuración previa: el formulario queda listo para crearla.
  });

  return view;
}
