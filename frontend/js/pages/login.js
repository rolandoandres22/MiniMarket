import { el } from '../core/dom.js';
import { getUser, login } from '../core/auth.js';
import { navigate } from '../core/router.js';
import { errorMessage } from '../core/api.js';
import { notifyError } from '../core/notifications.js';
import { button, field } from '../components/ui.js';

export function render() {
  if (getUser()) {
    return el(
      'div',
      { class: 'login-page' },
      el(
        'div',
        { class: 'login__panel' },
        el('h1', { text: 'MiniMarket' }),
        el('p', { text: 'Ya iniciaste sesión.' }),
        button('Ir al dashboard', { onClick: () => navigate('/dashboard') })
      )
    );
  }

  const email = el('input', {
    class: 'input',
    type: 'email',
    autocomplete: 'username',
    placeholder: 'usuario@ejemplo.com',
    required: true
  });
  const password = el('input', {
    class: 'input',
    type: 'password',
    autocomplete: 'current-password',
    placeholder: 'Contraseña',
    required: true
  });
  const errorBox = el('p', { class: 'form-error', attrs: { role: 'alert' } });
  const submit = button('Ingresar', { type: 'submit' });

  const form = el(
    'form',
    {
      class: 'login__form',
      onSubmit: async (event) => {
        event.preventDefault();
        errorBox.textContent = '';

        if (!email.value.trim() || !password.value) {
          errorBox.textContent = 'Ingresá correo y contraseña.';
          return;
        }

        submit.disabled = true;
        submit.textContent = 'Ingresando...';

        try {
          await login({ email: email.value.trim(), password: password.value });
          navigate('/dashboard');
        } catch (error) {
          errorBox.textContent = errorMessage(error);
          notifyError(error);
        } finally {
          submit.disabled = false;
          submit.textContent = 'Ingresar';
        }
      }
    },
    field('Correo electrónico', email),
    field('Contraseña', password),
    errorBox,
    submit
  );

  return el(
    'div',
    { class: 'login-page' },
    el(
      'div',
      { class: 'login__panel' },
      el('span', { class: 'login__logo', text: 'M' }),
      el('h1', { text: 'MiniMarket' }),
      el('p', { class: 'muted', text: 'Ingresá con tu usuario para continuar.' }),
      form,
      el('p', { class: 'login__foot muted', text: 'Sesión segura de 8 horas · acceso según rol' })
    ),
    el(
      'div',
      { class: 'login__art' },
      el('h2', { text: 'Ventas, stock y reposición en un solo lugar' }),
      el('p', { text: 'Punto de venta, catálogos, inventario y reportes conectados a la API real.' })
    )
  );
}
