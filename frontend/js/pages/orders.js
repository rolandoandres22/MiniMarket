import { el } from '../core/dom.js';
import { number, dateTime, label } from '../core/format.js';
import { operationKey } from '../core/idempotency.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, emptyState, field, modal, section, selectInput, table } from '../components/ui.js';
import { orderService } from '../services/orderService.js';
import { productService } from '../services/productService.js';
import { supplierService } from '../services/supplierService.js';

const STATUS_TONES = {
  draft: 'neutral', pending: 'warning', received: 'success', cancelled: 'error'
};

export function render() {
  let suppliers = [];
  let products = [];
  const supplierFilter = selectInput([], '', { placeholder: 'Todos los proveedores' });
  const statusFilter = selectInput([
    { value: 'draft', label: 'Borrador' },
    { value: 'pending', label: 'Pendiente' },
    { value: 'received', label: 'Recibido' },
    { value: 'cancelled', label: 'Cancelado' }
  ], '', { placeholder: 'Todos los estados' });
  const listArea = el('div', {});
  const suggestionsArea = el('div', {});

  const supplierName = (id) => suppliers.find((item) => item.id === id)?.businessName ?? 'Sin proveedor';
  const productName = (id) => products.find((item) => item.id === id)?.name ?? id;

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando pedidos...' }));
    try {
      const orders = await orderService.list({
        supplierId: supplierFilter.value,
        status: statusFilter.value
      });
      listArea.replaceChildren(
        orders.length
          ? table(
              [
                { label: 'Pedido', render: (row) => el('strong', { text: `#${row.orderNumber}` }) },
                { label: 'Proveedor', render: (row) => supplierName(row.supplierId) },
                { label: 'Estado', render: (row) => badge(label(row.status), STATUS_TONES[row.status] ?? 'neutral') },
                { label: 'Ítems', render: (row) => number(row.items?.length ?? 0) },
                { label: 'Versión', render: (row) => number(row.version) },
                { label: 'Fecha', render: (row) => dateTime(row.createdAt) },
                { label: '', render: (row) => button('Ver', { variant: 'ghost', onClick: () => openDetail(row.id) }) }
              ],
              orders
            )
          : emptyState('No hay pedidos de reposición')
      );
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function loadSuggestions() {
    suggestionsArea.replaceChildren(el('p', { class: 'muted', text: 'Calculando sugerencias...' }));
    try {
      const groups = await orderService.suggestions();
      if (!groups.length) {
        suggestionsArea.replaceChildren(emptyState('No hay faltantes sugeridos'));
        return;
      }
      suggestionsArea.replaceChildren(
        ...groups.map((group) => el('div', { class: 'card' },
          el('h3', { text: group.supplierName }),
          group.warning ? el('p', { class: 'warning-text', text: group.warning }) : null,
          table(
            [
              { label: 'Producto', render: (row) => row.name },
              { label: 'Stock', render: (row) => number(row.stock) },
              { label: 'Mínimo', render: (row) => number(row.minStock) },
              { label: 'Faltante', render: (row) => number(row.faltante) }
            ],
            group.items ?? []
          ),
          button('Crear pedido sugerido', {
            variant: 'secondary',
            onClick: () => openOrderForm(null, {
              supplierId: group.supplierId,
              items: (group.items ?? []).filter((item) => item.faltante > 0).map((item) => ({
                productId: item.productId, quantity: item.faltante
              }))
            })
          })
        ))
      );
    } catch (error) {
      suggestionsArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  function itemRow(initial = {}) {
    const product = selectInput(
      products.map((item) => ({ value: item.id, label: item.name })),
      initial.productId ?? ''
    );
    const quantity = el('input', {
      class: 'input', type: 'number', min: '1', step: '1', value: initial.quantity ?? 1
    });
    const row = el('div', { class: 'order-line' },
      field('Producto', product),
      field('Cantidad', quantity),
      button('Quitar', { variant: 'link' })
    );
    row.querySelector('button').addEventListener('click', () => row.remove());
    return { row, product, quantity };
  }

  function openOrderForm(order = null, preset = {}) {
    const supplier = selectInput(
      suppliers.map((item) => ({ value: item.id, label: item.businessName })),
      order?.supplierId ?? preset.supplierId ?? ''
    );
    const linesArea = el('div', { class: 'order-lines' });
    const errorBox = el('p', { class: 'form-error' });
    const submit = button(order ? 'Guardar pedido' : 'Crear pedido', { type: 'submit' });

    const initialItems = order
      ? (order.items ?? []).map((item) => ({ productId: item.productId, quantity: item.ordered }))
      : (preset.items ?? []);

    function addRow(initial = {}) {
      const line = itemRow(initial);
      linesArea.append(line.row);
    }

    if (initialItems.length) initialItems.forEach(addRow);
    else addRow();

    const form = el('form', { class: 'form-grid' },
      field('Proveedor', supplier),
      el('div', { class: 'order-lines__header' },
        el('span', { text: 'Productos' }),
        button('Agregar producto', { variant: 'ghost', onClick: () => addRow() })
      ),
      linesArea,
      errorBox,
      submit
    );

    const instance = modal({
      title: order ? `Editar pedido #${order.orderNumber}` : 'Nuevo pedido de reposición',
      content: form,
      size: 'large'
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.textContent = '';

      const merged = new Map();
      for (const line of linesArea.querySelectorAll('.order-line')) {
        const productId = line.querySelector('select').value;
        const quantity = Number(line.querySelector('input[type="number"]').value);
        if (!productId || !Number.isInteger(quantity) || quantity < 1) {
          errorBox.textContent = 'Cada línea necesita producto y cantidad entera mayor a cero.';
          return;
        }
        merged.set(productId, (merged.get(productId) ?? 0) + quantity);
      }

      if (!supplier.value || merged.size === 0) {
        errorBox.textContent = 'Elegí proveedor y al menos un producto.';
        return;
      }

      const payload = {
        supplierId: supplier.value,
        items: [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }))
      };
      if (order) payload.version = order.version;

      submit.disabled = true;
      try {
        if (order) await orderService.update(order.id, payload);
        else await orderService.create(payload);
        notify(order ? 'Pedido actualizado' : 'Pedido creado', 'success');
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

  async function openDetail(id) {
    try {
      const order = await orderService.get(id);
      const content = el('div', {},
        el('p', {}, el('strong', { text: 'Pedido: ' }), `#${order.orderNumber}`),
        el('p', {}, el('strong', { text: 'Proveedor: ' }), supplierName(order.supplierId)),
        el('p', {}, el('strong', { text: 'Estado: ' }), label(order.status)),
        table(
          [
            { label: 'Producto', render: (row) => productName(row.productId) },
            { label: 'Pedido', render: (row) => number(row.ordered) },
            { label: 'Recibido', render: (row) => number(row.received) },
            { label: 'Pendiente', render: (row) => number(row.pending) }
          ],
          order.items ?? []
        ),
        order.receipts?.length
          ? el('div', {}, el('h3', { text: 'Recepciones' }),
              ...order.receipts.map((receipt) => el('p', {
                text: `${dateTime(receipt.createdAt)} · ${receipt.lines.length} líneas${receipt.note ? ` · ${receipt.note}` : ''}`
              })))
          : null,
        order.warnings?.length
          ? el('div', {}, ...order.warnings.map((warning) => el('p', { class: 'warning-text', text: warning })))
          : null
      );

      const actions = [button('Cerrar', { variant: 'ghost' })];
      const instance = modal({ title: 'Detalle del pedido', content, actions, size: 'large' });
      actions[0].addEventListener('click', () => instance.close());

      if (order.status === 'draft') {
        instance.dialog.querySelector('.modal__footer').append(
          button('Editar', { variant: 'secondary', onClick: () => { instance.close(); openOrderForm(order); } }),
          button('Confirmar', { variant: 'primary', onClick: async () => runAction(() => orderService.confirm(order.id), 'Pedido confirmado', instance) })
        );
      }

      if (order.status === 'pending') {
        instance.dialog.querySelector('.modal__footer').append(
          button('Recibir', { variant: 'primary', onClick: () => openReceive(order, instance) }),
          button('Cerrar pedido', { variant: 'secondary', onClick: () => openReason(order, 'close', instance) }),
          button('Cancelar pedido', { variant: 'danger', onClick: () => openReason(order, 'cancel', instance) })
        );
      }
    } catch (error) {
      notifyError(error);
    }
  }

  async function runAction(operation, message, instance) {
    try {
      await operation();
      notify(message, 'success');
      instance.close();
      load();
    } catch (error) {
      notifyError(error);
    }
  }

  function openReceive(order, detailModal) {
    const pending = (order.items ?? []).filter((item) => item.pending > 0);
    const inputs = new Map();
    const note = el('input', { class: 'input', maxLength: 500, placeholder: 'Nota opcional' });
    const errorBox = el('p', { class: 'form-error' });
    const lines = el('div', {}, ...pending.map((item) => {
      const input = el('input', {
        class: 'input', type: 'number', min: '0', max: String(item.pending), step: '1', value: item.pending
      });
      inputs.set(item.productId, input);
      return field(`${productName(item.productId)} (pendiente ${item.pending})`, input);
    }));
    const form = el('form', { class: 'form-grid' }, lines, field('Nota', note), errorBox);
    const confirm = button('Registrar recepción', { variant: 'primary' });
    const instance = modal({
      title: `Recibir pedido #${order.orderNumber}`,
      content: form,
      actions: [button('Volver', { variant: 'ghost', onClick: () => instance.close() }), confirm]
    });

    confirm.addEventListener('click', async () => {
      errorBox.textContent = '';
      const items = [...inputs.entries()]
        .map(([productId, input]) => ({ productId, quantity: Number(input.value) }))
        .filter((item) => item.quantity > 0);

      if (items.length === 0) {
        errorBox.textContent = 'Ingresá al menos una cantidad recibida.';
        return;
      }
      for (const item of items) {
        const max = pending.find((line) => line.productId === item.productId)?.pending ?? 0;
        if (!Number.isInteger(item.quantity) || item.quantity > max) {
          errorBox.textContent = 'Las cantidades no pueden superar lo pendiente.';
          return;
        }
      }

      confirm.disabled = true;
      try {
        await orderService.receive(
          order.id,
          { items, ...(note.value.trim() ? { note: note.value.trim() } : {}) },
          operationKey('order-receipt')
        );
        notify('Recepción registrada', 'success');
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

  function openReason(order, action, detailModal) {
    const reason = el('input', { class: 'input', maxLength: 500, placeholder: 'Motivo' });
    const errorBox = el('p', { class: 'form-error' });
    const confirm = button('Confirmar', { variant: action === 'cancel' ? 'danger' : 'primary' });
    const form = el('form', { class: 'form-grid' }, field('Motivo', reason), errorBox);
    const instance = modal({
      title: action === 'close' ? 'Cerrar pedido' : 'Cancelar pedido',
      content: form,
      actions: [button('Volver', { variant: 'ghost', onClick: () => instance.close() }), confirm]
    });

    confirm.addEventListener('click', async () => {
      errorBox.textContent = '';
      if (action === 'close' && !reason.value.trim()) {
        errorBox.textContent = 'El cierre requiere un motivo.';
        return;
      }
      confirm.disabled = true;
      try {
        const body = reason.value.trim() ? { reason: reason.value.trim() } : {};
        if (action === 'close') await orderService.close(order.id, body);
        else await orderService.cancel(order.id, body);
        notify(action === 'close' ? 'Pedido cerrado' : 'Pedido cancelado', 'success');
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

  supplierFilter.addEventListener('change', load);
  statusFilter.addEventListener('change', load);

  const view = section('Pedidos de reposición', 'Sugerencias, altas, recepciones y cierre', [
    button('Nuevo pedido', { onClick: () => openOrderForm() }),
    button('Ver sugerencias', { variant: 'ghost', onClick: () => loadSuggestions() })
  ]);
  view.append(
    el('div', { class: 'filters' }, field('Proveedor', supplierFilter), field('Estado', statusFilter)),
    suggestionsArea,
    listArea
  );

  (async () => {
    try {
      const [supplierData, productData] = await Promise.all([
        supplierService.list({ limit: 100 }),
        productService.list({ limit: 100 })
      ]);
      suppliers = supplierData.items ?? [];
      products = productData.items ?? [];
      for (const item of suppliers) {
        supplierFilter.append(el('option', { value: item.id }, item.businessName));
      }
    } catch (error) {
      notifyError(error);
    }
    load();
  })();

  return view;
}
