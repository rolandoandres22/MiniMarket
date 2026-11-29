import { el } from '../core/dom.js';
import { dateTime } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, confirmDialog, emptyState, field, modal, pagination, section, selectInput, table } from '../components/ui.js';
import { supplierService } from '../services/supplierService.js';

export function render() {
  const q = el('input', { class: 'input', type: 'search', placeholder: 'Buscar proveedor o CUIT' });
  const isActive = selectInput([
    { value: 'true', label: 'Activos' },
    { value: 'false', label: 'Inactivos' }
  ], '', { placeholder: 'Todos' });
  const listArea = el('div', {});
  const paging = el('div', {});
  let state = { page: 1, limit: 20, total: 0, totalPages: 1 };

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando...' }));
    try {
      const data = await supplierService.list({
        page: state.page,
        limit: state.limit,
        q: q.value.trim(),
        isActive: isActive.value
      });
      state = { page: data.page, limit: data.limit, total: data.total, totalPages: data.totalPages };
      listArea.replaceChildren(
        data.items?.length
          ? table(
              [
                { label: 'Razón social', render: (row) => el('strong', { text: row.businessName }) },
                { label: 'CUIT', render: (row) => row.cuit ?? '—' },
                { label: 'Contacto', render: (row) => row.phone ?? row.email ?? '—' },
                { label: 'Estado', render: (row) => badge(row.isActive ? 'Activo' : 'Inactivo', row.isActive ? 'success' : 'warning') },
                { label: 'Actualizado', render: (row) => dateTime(row.updatedAt) },
                {
                  label: 'Acciones',
                  render: (row) => el('div', { class: 'row-actions' },
                    button('Editar', { variant: 'ghost', onClick: () => openForm(row) }),
                    button(row.isActive ? 'Desactivar' : 'Activar', {
                      variant: 'link',
                      onClick: () => toggleStatus(row)
                    })
                  )
                }
              ],
              data.items
            )
          : emptyState('No hay proveedores')
      );
      paging.replaceChildren(pagination(state, (page) => { state.page = page; load(); }));
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function toggleStatus(supplier) {
    const confirmed = await confirmDialog({
      title: 'Cambiar estado',
      message: `¿Cambiar el estado de ${supplier.businessName}?`,
      confirmLabel: 'Confirmar',
      destructive: supplier.isActive
    });
    if (!confirmed) return;
    try {
      await supplierService.setStatus(supplier.id, { isActive: !supplier.isActive });
      notify('Estado actualizado', 'success');
      load();
    } catch (error) {
      notifyError(error);
    }
  }

  function openForm(supplier = null) {
    const fields = {
      businessName: el('input', { class: 'input', value: supplier?.businessName ?? '', maxLength: 150 }),
      cuit: el('input', { class: 'input', value: supplier?.cuit ?? '', maxLength: 11 }),
      phone: el('input', { class: 'input', value: supplier?.phone ?? '', maxLength: 30 }),
      email: el('input', { class: 'input', type: 'email', value: supplier?.email ?? '', maxLength: 254 }),
      address: el('input', { class: 'input', value: supplier?.address ?? '', maxLength: 200 }),
      notes: el('textarea', { class: 'input', maxLength: 1000 })
    };
    fields.notes.value = supplier?.notes ?? '';

    const errorBox = el('p', { class: 'form-error' });
    const submit = button(supplier ? 'Guardar' : 'Crear', { type: 'submit' });
    const form = el('form', { class: 'form-grid' },
      field('Razón social', fields.businessName),
      field('CUIT (11 dígitos)', fields.cuit),
      field('Teléfono', fields.phone),
      field('Correo', fields.email),
      field('Dirección', fields.address),
      field('Notas', fields.notes),
      errorBox,
      submit
    );
    const instance = modal({
      title: supplier ? `Editar ${supplier.businessName}` : 'Nuevo proveedor',
      content: form
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.textContent = '';
      if (!fields.businessName.value.trim()) {
        errorBox.textContent = 'La razón social es obligatoria.';
        return;
      }

      const payload = {};
      for (const [key, control] of Object.entries(fields)) {
        const value = control.value.trim();
        if (key === 'cuit') payload[key] = value || null;
        else if (value) payload[key] = value;
      }

      submit.disabled = true;
      try {
        if (supplier) await supplierService.update(supplier.id, payload);
        else await supplierService.create(payload);
        notify(supplier ? 'Proveedor actualizado' : 'Proveedor creado', 'success');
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

  q.addEventListener('input', () => { state.page = 1; load(); });
  isActive.addEventListener('change', () => { state.page = 1; load(); });

  const view = section('Proveedores', 'Contactos para reposición', [button('Nuevo proveedor', { onClick: () => openForm() })]);
  view.append(
    el('div', { class: 'filters' }, field('Buscar', q), field('Estado', isActive)),
    listArea,
    paging
  );
  load();
  return view;
}
