import { el } from '../core/dom.js';
import { dateTime, label } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, confirmDialog, emptyState, field, modal, pagination, section, selectInput, table } from '../components/ui.js';
import { userService } from '../services/userService.js';

export function render() {
  const listArea = el('div', {});
  const paging = el('div', {});
  let state = { page: 1, limit: 20, total: 0, totalPages: 1 };

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando usuarios...' }));
    try {
      const data = await userService.list({ page: state.page, limit: state.limit });
      state = { page: data.page, limit: data.limit, total: data.total, totalPages: data.totalPages };
      listArea.replaceChildren(
        data.items?.length
          ? table(
              [
                { label: 'Nombre', render: (row) => el('strong', { text: `${row.firstName} ${row.lastName}`.trim() }) },
                { label: 'Correo', render: (row) => row.email },
                { label: 'Rol', render: (row) => badge(label(row.role), row.role === 'admin' ? 'info' : 'neutral') },
                { label: 'Estado', render: (row) => badge(row.isActive ? 'Activo' : 'Inactivo', row.isActive ? 'success' : 'warning') },
                { label: 'Creado', render: (row) => dateTime(row.createdAt) },
                {
                  label: 'Acciones',
                  render: (row) => el('div', { class: 'row-actions' },
                    button('Editar', { variant: 'ghost', onClick: () => openForm(row) }),
                    button('Clave', { variant: 'ghost', onClick: () => openPassword(row) }),
                    button(row.isActive ? 'Desactivar' : 'Activar', {
                      variant: 'link',
                      onClick: () => toggleStatus(row)
                    })
                  )
                }
              ],
              data.items
            )
          : emptyState('No hay usuarios')
      );
      paging.replaceChildren(pagination(state, (page) => { state.page = page; load(); }));
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function toggleStatus(user) {
    const confirmed = await confirmDialog({
      title: 'Cambiar estado',
      message: `¿Cambiar el estado de ${user.email}?`,
      confirmLabel: 'Confirmar',
      destructive: user.isActive
    });
    if (!confirmed) return;
    try {
      await userService.setStatus(user.id, { isActive: !user.isActive });
      notify('Estado actualizado', 'success');
      load();
    } catch (error) {
      notifyError(error);
    }
  }

  function openForm(user = null) {
    const firstName = el('input', { class: 'input', value: user?.firstName ?? '', maxLength: 50 });
    const lastName = el('input', { class: 'input', value: user?.lastName ?? '', maxLength: 50 });
    const email = el('input', { class: 'input', type: 'email', value: user?.email ?? '', maxLength: 254 });
    const password = el('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    const role = selectInput([
      { value: 'seller', label: 'Vendedor' },
      { value: 'admin', label: 'Administrador' }
    ], user?.role ?? 'seller');
    const isActive = el('input', { type: 'checkbox', checked: user ? user.isActive : true });
    const errorBox = el('p', { class: 'form-error' });
    const submit = button(user ? 'Guardar' : 'Crear usuario', { type: 'submit' });

    const form = el('form', { class: 'form-grid' },
      field('Nombre', firstName),
      field('Apellido', lastName),
      field('Correo', email),
      user ? null : field('Contraseña', password, 'Mínimo 8 bytes, con letra y número'),
      field('Rol', role),
      el('label', { class: 'checkbox' }, isActive, el('span', { text: 'Usuario activo' })),
      errorBox,
      submit
    );
    const instance = modal({
      title: user ? `Editar ${user.email}` : 'Nuevo usuario',
      content: form
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.textContent = '';
      if (!firstName.value.trim() || !lastName.value.trim() || !email.value.trim()) {
        errorBox.textContent = 'Nombre, apellido y correo son obligatorios.';
        return;
      }

      const payload = {
        firstName: firstName.value.trim(),
        lastName: lastName.value.trim(),
        email: email.value.trim(),
        role: role.value,
        isActive: isActive.checked
      };
      if (!user) payload.password = password.value;

      submit.disabled = true;
      try {
        if (user) await userService.update(user.id, payload);
        else await userService.create(payload);
        notify(user ? 'Usuario actualizado' : 'Usuario creado', 'success');
        instance.close();
        load();
      } catch (error) {
        errorBox.textContent = errorMessage(error);
        notifyError(error);
      } finally {
        submit.disabled = false;
      }
    });
  }

  function openPassword(user) {
    const password = el('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
    const errorBox = el('p', { class: 'form-error' });
    const submit = button('Actualizar contraseña', { variant: 'danger' });
    const form = el('form', { class: 'form-grid' },
      field('Nueva contraseña', password, 'Mínimo 8 bytes, con letra y número'),
      errorBox
    );
    const instance = modal({
      title: `Restablecer contraseña de ${user.email}`,
      content: form,
      actions: [button('Cancelar', { variant: 'ghost', onClick: () => instance.close() }), submit]
    });

    submit.addEventListener('click', async () => {
      errorBox.textContent = '';
      if (!password.value) {
        errorBox.textContent = 'Ingresá una contraseña.';
        return;
      }
      submit.disabled = true;
      try {
        await userService.resetPassword(user.id, { newPassword: password.value });
        notify('Contraseña actualizada', 'success');
        instance.close();
      } catch (error) {
        errorBox.textContent = errorMessage(error);
        notifyError(error);
      } finally {
        submit.disabled = false;
      }
    });
  }

  const view = section('Usuarios', 'Gestión de cuentas y roles', [button('Nuevo usuario', { onClick: () => openForm() })]);
  view.append(listArea, paging);
  load();
  return view;
}
