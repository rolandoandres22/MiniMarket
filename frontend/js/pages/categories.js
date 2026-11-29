import { el } from '../core/dom.js';
import { dateTime } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, confirmDialog, emptyState, field, modal, pagination, section, selectInput, table } from '../components/ui.js';
import { categoryService } from '../services/categoryService.js';

export function render() {
  const q = el('input', { class: 'input', type: 'search', placeholder: 'Buscar categoría' });
  const isActive = selectInput([
    { value: 'true', label: 'Activas' },
    { value: 'false', label: 'Inactivas' }
  ], '', { placeholder: 'Todas' });
  const listArea = el('div', {});
  const paging = el('div', {});
  let state = { page: 1, limit: 20, total: 0, totalPages: 1 };

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando...' }));
    try {
      const data = await categoryService.list({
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
                { label: 'Nombre', render: (row) => el('strong', { text: row.name }) },
                { label: 'Descripción', render: (row) => row.description ?? '—' },
                { label: 'Estado', render: (row) => badge(row.isActive ? 'Activa' : 'Inactiva', row.isActive ? 'success' : 'warning') },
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
          : emptyState('No hay categorías')
      );
      paging.replaceChildren(pagination(state, (page) => { state.page = page; load(); }));
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function toggleStatus(category) {
    const confirmed = await confirmDialog({
      title: 'Cambiar estado',
      message: `¿Cambiar el estado de ${category.name}?`,
      confirmLabel: 'Confirmar',
      destructive: category.isActive
    });
    if (!confirmed) return;
    try {
      await categoryService.setStatus(category.id, { isActive: !category.isActive });
      notify('Estado actualizado', 'success');
      load();
    } catch (error) {
      notifyError(error);
    }
  }

  function openForm(category = null) {
    const name = el('input', { class: 'input', value: category?.name ?? '', maxLength: 100 });
    const description = el('textarea', { class: 'input', maxLength: 500 });
    description.value = category?.description ?? '';
    const errorBox = el('p', { class: 'form-error' });
    const submit = button(category ? 'Guardar' : 'Crear', { type: 'submit' });

    const form = el('form', { class: 'form-grid' },
      field('Nombre', name),
      field('Descripción', description),
      errorBox,
      submit
    );
    const instance = modal({
      title: category ? `Editar ${category.name}` : 'Nueva categoría',
      content: form
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.textContent = '';
      if (!name.value.trim()) {
        errorBox.textContent = 'El nombre es obligatorio.';
        return;
      }
      const payload = { name: name.value.trim(), description: description.value.trim() };
      submit.disabled = true;
      try {
        if (category) await categoryService.update(category.id, payload);
        else await categoryService.create(payload);
        notify(category ? 'Categoría actualizada' : 'Categoría creada', 'success');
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

  const view = section('Categorías', 'Clasificación de productos', [button('Nueva categoría', { onClick: () => openForm() })]);
  view.append(
    el('div', { class: 'filters' }, field('Buscar', q), field('Estado', isActive)),
    listArea,
    paging
  );
  load();
  return view;
}
