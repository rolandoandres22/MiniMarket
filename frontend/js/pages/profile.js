import { el } from '../core/dom.js';
import { getUser, clearUser } from '../core/auth.js';
import { dateTime, label } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { button, card, field, section } from '../components/ui.js';
import { authService } from '../services/authService.js';

export function render() {
  const user = getUser();

  const firstName = el('input', { class: 'input', value: user.firstName, maxLength: 50 });
  const lastName = el('input', { class: 'input', value: user.lastName, maxLength: 50 });
  const profileError = el('p', { class: 'form-error' });
  const saveProfile = button('Guardar datos', { variant: 'secondary' });

  const currentPassword = el('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const newPassword = el('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const passwordError = el('p', { class: 'form-error' });
  const savePassword = button('Cambiar contraseña', { variant: 'danger' });

  saveProfile.addEventListener('click', async () => {
    profileError.textContent = '';
    saveProfile.disabled = true;
    try {
      const updated = await authService.updateProfile({
        firstName: firstName.value.trim(),
        lastName: lastName.value.trim()
      });
      Object.assign(user, updated);
      notify('Datos actualizados', 'success');
    } catch (error) {
      profileError.textContent = errorMessage(error);
      notifyError(error);
    } finally {
      saveProfile.disabled = false;
    }
  });

  savePassword.addEventListener('click', async () => {
    passwordError.textContent = '';
    if (!currentPassword.value || !newPassword.value) {
      passwordError.textContent = 'Completá ambas contraseñas.';
      return;
    }
    savePassword.disabled = true;
    try {
      await authService.changePassword({
        currentPassword: currentPassword.value,
        newPassword: newPassword.value
      });
      clearUser();
      notify('Contraseña actualizada. Ingresá nuevamente.', 'success');
      window.location.hash = '#/login';
    } catch (error) {
      passwordError.textContent = errorMessage(error);
      notifyError(error);
    } finally {
      savePassword.disabled = false;
    }
  });

  const view = section('Mi perfil', 'Datos de la cuenta y seguridad');
  view.append(
    card(
      el('h2', { text: 'Datos personales' }),
      el('p', {}, el('strong', { text: 'Correo: ' }), user.email),
      el('p', {}, el('strong', { text: 'Rol: ' }), label(user.role)),
      el('p', { class: 'muted', text: `Miembro desde ${dateTime(user.createdAt)}` }),
      el('div', { class: 'form-grid' }, field('Nombre', firstName), field('Apellido', lastName)),
      profileError,
      saveProfile
    ),
    card(
      el('h2', { text: 'Seguridad' }),
      el('p', { class: 'muted', text: 'Cambiar la contraseña cierra todas las sesiones abiertas.' }),
      el('div', { class: 'form-grid' },
        field('Contraseña actual', currentPassword),
        field('Nueva contraseña', newPassword)
      ),
      passwordError,
      savePassword
    )
  );
  return view;
}
