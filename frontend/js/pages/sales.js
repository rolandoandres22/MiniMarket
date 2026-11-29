import { el } from '../core/dom.js';
import { money, number, dateTime, label } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, emptyState, field, modal, pagination, section, selectInput, table } from '../components/ui.js';
import { showTicketDialog } from '../components/ticketDialog.js';
import { salesService } from '../services/salesService.js';

const PAYMENT_LABELS = {
  cash: 'Efectivo', debit: 'Débito', credit: 'Crédito', transfer: 'Transferencia'
};

function queryId() {
  const raw = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(raw).get('id');
}

export function render() {
  const limit = selectInput([
    { value: '10', label: '10 por página' },
    { value: '20', label: '20 por página' },
    { value: '50', label: '50 por página' }
  ], '20');
  const listArea = el('div', {});
  const paging = el('div', {});
  let state = { page: 1, limit: 20, total: 0, totalPages: 1 };

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando ventas...' }));
    try {
      const data = await salesService.list({ page: state.page, limit: state.limit });
      state = { page: data.page, limit: data.limit, total: data.total, totalPages: data.totalPages };
      listArea.replaceChildren(
        data.items?.length
          ? table(
              [
                { label: 'Número', render: (row) => el('strong', { text: row.saleNumber }) },
                { label: 'Fecha', render: (row) => dateTime(row.createdAt) },
                { label: 'Pago', render: (row) => PAYMENT_LABELS[row.paymentMethod] ?? row.paymentMethod },
                { label: 'Total', render: (row) => money(row.totalCents) },
                { label: 'Estado', render: (row) => badge(label(row.status), row.status === 'confirmed' ? 'success' : 'warning') },
                { label: '', render: (row) => button('Ver detalle', { variant: 'ghost', onClick: () => openDetail(row.id) }) }
              ],
              data.items
            )
          : emptyState('No hay ventas registradas')
      );
      paging.replaceChildren(pagination(state, (page) => { state.page = page; load(); }));
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function openDetail(id) {
    try {
      const sale = await salesService.get(id);
      const items = table(
        [
          { label: 'Producto', render: (row) => row.name },
          { label: 'Cantidad', render: (row) => number(row.quantity) },
          { label: 'Precio unit.', render: (row) => money(row.unitPriceCents) },
          { label: 'Subtotal', render: (row) => money(row.subtotalCents) }
        ],
        sale.items ?? []
      );

      const content = el('div', {},
        el('p', {}, el('strong', { text: 'Número: ' }), sale.saleNumber),
        el('p', {}, el('strong', { text: 'Fecha: ' }), dateTime(sale.createdAt)),
        el('p', {}, el('strong', { text: 'Estado: ' }), label(sale.status)),
        el('p', {}, el('strong', { text: 'Pago: ' }), PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod),
        items,
        el('p', { class: 'pos__total', text: `Total: ${money(sale.totalCents)}` }),
        sale.cancellation
          ? el('p', { class: 'warning-text', text: `Cancelada: ${sale.cancellation.reason}` })
          : null
      );

      const instance = modal({
        title: 'Detalle de venta',
        content,
        actions: [
          button('Imprimir / guardar ticket', {
            variant: 'secondary',
            onClick: () => showTicketDialog(sale.id, sale.saleNumber)
          }),
          sale.status === 'confirmed'
            ? button('Cancelar venta', { variant: 'danger', onClick: () => cancelSale(sale, instance) })
            : null,
          button('Cerrar', { variant: 'ghost', onClick: () => instance.close() })
        ],
        size: 'large'
      });
    } catch (error) {
      notifyError(error);
    }
  }

  function cancelSale(sale, detailModal) {
    const reason = el('input', { class: 'input', maxLength: 500, placeholder: 'Motivo de la cancelación' });
    const errorBox = el('p', { class: 'form-error' });
    const confirm = button('Confirmar cancelación', { variant: 'danger' });
    const form = el('form', { class: 'form-grid' }, field('Motivo', reason), errorBox);
    const instance = modal({
      title: `Cancelar venta ${sale.saleNumber}`,
      content: form,
      actions: [
        button('Volver', { variant: 'ghost', onClick: () => instance.close() }),
        confirm
      ]
    });

    confirm.addEventListener('click', async () => {
      errorBox.textContent = '';
      if (!reason.value.trim()) {
        errorBox.textContent = 'El motivo es obligatorio.';
        return;
      }
      confirm.disabled = true;
      try {
        await salesService.cancel(sale.id, { reason: reason.value.trim() });
        notify('Venta cancelada', 'success');
        instance.close();
        detailModal.close();
        load();
      } catch (error) {
        errorBox.textContent = errorMessage(error);
        notifyError(error);
      } finally {
        confirm.disabled = false;
      }
    });
  }

  limit.addEventListener('change', () => {
    state.page = 1;
    state.limit = Number(limit.value);
    load();
  });

  const view = section('Ventas', 'Historial paginado y comprobantes', [button('Actualizar', { variant: 'ghost', onClick: () => load() })]);
  view.append(el('div', { class: 'filters' }, field('Tamaño de página', limit)), listArea, paging);

  const id = queryId();
  if (id) load().then(() => openDetail(id));
  else load();

  return view;
}
