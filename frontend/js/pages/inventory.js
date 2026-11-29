import { el } from '../core/dom.js';
import { number, dateTime, label } from '../core/format.js';
import { operationKey } from '../core/idempotency.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import {
  badge, button, card, emptyState, field, pagination, section, statCard, table
} from '../components/ui.js';
import { createProductSearch } from '../components/productSearch.js';
import { inventoryService } from '../services/inventoryService.js';

export function render() {
  const stockBox = el('div', { class: 'inventory__stock' });
  const movementsArea = el('div', {});
  const paging = el('div', {});
  let movementsState = { page: 1, limit: 20, total: 0, totalPages: 1 };
  let selectedProduct = null;

  const entryQuantity = el('input', { class: 'input', type: 'number', min: '1', step: '1', value: '1' });
  const adjustQuantity = el('input', { class: 'input', type: 'number', step: '1', value: '1' });
  const adjustReason = el('input', { class: 'input', maxLength: 500, placeholder: 'Motivo del ajuste' });
  const entryButton = button('Registrar entrada', { variant: 'secondary', disabled: true });
  const adjustButton = button('Registrar ajuste', { variant: 'secondary', disabled: true });

  function selectedId() {
    return selectedProduct?.id ?? null;
  }

  const search = createProductSearch({
    onSelect(product) {
      selectedProduct = product;
      entryButton.disabled = false;
      adjustButton.disabled = false;
      movementsState.page = 1;
      loadStock();
      loadMovements();
    },
    onClear() {
      selectedProduct = null;
      entryButton.disabled = true;
      adjustButton.disabled = true;
      movementsState = { page: 1, limit: 20, total: 0, totalPages: 1 };
      stockBox.replaceChildren(el('p', { class: 'muted', text: 'Seleccioná un producto.' }));
      movementsArea.replaceChildren(emptyState('Elegí un producto para ver sus movimientos'));
      paging.replaceChildren();
    }
  });

  async function loadStock() {
    stockBox.replaceChildren(el('p', { class: 'muted', text: 'Seleccioná un producto.' }));
    if (!selectedId()) return;
    try {
      const data = await inventoryService.stock(selectedId());
      stockBox.replaceChildren(
        statCard('Stock actual', number(data.stock), 'Incluye movimientos auditados')
      );
    } catch (error) {
      stockBox.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function loadMovements() {
    movementsArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando movimientos...' }));
    if (!selectedId()) {
      movementsArea.replaceChildren(emptyState('Elegí un producto para ver sus movimientos'));
      return;
    }
    try {
      const data = await inventoryService.movements({
        productId: selectedId(),
        page: movementsState.page,
        limit: movementsState.limit
      });
      movementsState = {
        page: data.page, limit: data.limit, total: data.total, totalPages: data.totalPages
      };
      movementsArea.replaceChildren(
        table(
          [
            { label: 'Fecha', render: (row) => dateTime(row.timestamp) },
            { label: 'Tipo', render: (row) => badge(label(row.type), row.type === 'entry' ? 'success' : 'neutral') },
            { label: 'Cambio', render: (row) => number(row.quantityChange) },
            { label: 'Stock previo', render: (row) => number(row.previousStock) },
            { label: 'Stock final', render: (row) => number(row.newStock) },
            { label: 'Motivo', render: (row) => row.reason ?? '—' }
          ],
          data.items ?? [],
          'El producto no tiene movimientos registrados'
        )
      );
      paging.replaceChildren(pagination(movementsState, (page) => {
        movementsState.page = page;
        loadMovements();
      }));
    } catch (error) {
      movementsArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function mutate(action) {
    if (!selectedId()) {
      notify('Elegí un producto primero.', 'warning');
      return;
    }
    const buttonRef = action === 'entry' ? entryButton : adjustButton;
    buttonRef.disabled = true;
    try {
      if (action === 'entry') {
        await inventoryService.entry(
          { productId: selectedId(), quantity: Number(entryQuantity.value) },
          operationKey('stock-entry')
        );
        notify('Entrada registrada', 'success');
      } else {
        await inventoryService.adjust(
          { productId: selectedId(), quantityChange: Number(adjustQuantity.value), reason: adjustReason.value.trim() },
          operationKey('stock-adjust')
        );
        notify('Ajuste registrado', 'success');
      }
      await Promise.all([loadStock(), loadMovements()]);
    } catch (error) {
      notifyError(error);
    } finally {
      buttonRef.disabled = false;
    }
  }

  entryButton.addEventListener('click', () => mutate('entry'));
  adjustButton.addEventListener('click', () => mutate('adjust'));

  const view = section('Stock', 'Consultar stock y movimientos auditables');
  view.append(
    el(
      'div',
      { class: 'filters' },
      el(
        'div',
        { class: 'field' },
        el('span', { class: 'field__label', text: 'Producto' }),
        search.view
      )
    ),
    stockBox,
    card(
      el('h2', { text: 'Registrar movimiento' }),
      el('div', { class: 'inventory__forms' },
        el('div', { class: 'inventory__form' },
          el('h3', { text: 'Entrada de stock' }),
          field('Cantidad', entryQuantity),
          entryButton
        ),
        el('div', { class: 'inventory__form' },
          el('h3', { text: 'Ajuste' }),
          field('Cambio (+/-)', adjustQuantity),
          field('Motivo', adjustReason),
          adjustButton
        )
      )
    ),
    section('Movimientos', 'Historial por producto'),
    movementsArea,
    paging
  );

  return view;
}
