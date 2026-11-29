import { el } from '../core/dom.js';
import { money, number, date } from '../core/format.js';
import { errorMessage } from '../core/api.js';
import { notifyError } from '../core/notifications.js';
import { barList, button, card, emptyState, field, pagination, section, statCard, table } from '../components/ui.js';
import { reportService } from '../services/reportService.js';

function isoDate(offsetDays) {
  const value = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return value.toISOString().slice(0, 10);
}

/** El reporte usa intervalo [from,to): la fecha "to" se envía como 00:00 UTC. */
function toIso(day) {
  return `${day}T00:00:00.000Z`;
}

export function render() {
  const from = el('input', { class: 'input', type: 'date', value: isoDate(-29) });
  const to = el('input', { class: 'input', type: 'date', value: isoDate(1) });
  const salesArea = el('div', {});
  const topArea = el('div', {});
  const lowArea = el('div', {});
  const salesPaging = el('div', {});
  const topPaging = el('div', {});
  const lowPaging = el('div', {});

  const states = {
    sales: { page: 1, limit: 10 },
    top: { page: 1, limit: 10 },
    low: { page: 1, limit: 10 }
  };

  function params() {
    return { from: toIso(from.value), to: toIso(to.value) };
  }

  async function loadSales() {
    salesArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando...' }));
    try {
      const data = await reportService.sales({ ...params(), page: states.sales.page, limit: states.sales.limit });
      salesArea.replaceChildren(
        el('div', { class: 'stats-grid' },
          statCard('Ventas confirmadas', number(data.summary.salesCount)),
          statCard('Facturación', money(data.summary.revenueCents)),
          statCard('Días con datos', number(data.total))
        ),
        table(
          [
            { label: 'Fecha', render: (row) => date(`${row.date}T00:00:00Z`) },
            { label: 'Ventas', render: (row) => number(row.salesCount) },
            { label: 'Facturación', render: (row) => money(row.revenueCents) }
          ],
          data.items ?? [],
          'No hay ventas en el período seleccionado'
        )
      );
      salesPaging.replaceChildren(pagination(
        { page: data.page, totalPages: data.totalPages, total: data.total },
        (page) => { states.sales.page = page; loadSales(); }
      ));
    } catch (error) {
      salesArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function loadTop() {
    topArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando...' }));
    try {
      const data = await reportService.topProducts({ ...params(), page: states.top.page, limit: states.top.limit });
      topArea.replaceChildren(
        data.items?.length
          ? el('div', { class: 'report__top' },
              barList(data.items, (row) => row.unitsSold, (row) => row.name, (value) => `${number(value)} u.`),
              table(
                [
                  { label: 'Producto', render: (row) => row.name },
                  { label: 'Unidades', render: (row) => number(row.unitsSold) },
                  { label: 'Monto bruto', render: (row) => money(row.grossLineAmountCents) }
                ],
                data.items
              )
            )
          : emptyState('No hay productos vendidos en el período')
      );
      topPaging.replaceChildren(pagination(
        { page: data.page, totalPages: data.totalPages, total: data.total },
        (page) => { states.top.page = page; loadTop(); }
      ));
    } catch (error) {
      topArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function loadLow() {
    lowArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando...' }));
    try {
      const data = await reportService.lowStock({ page: states.low.page, limit: states.low.limit });
      lowArea.replaceChildren(
        table(
          [
            { label: 'Producto', render: (row) => row.name },
            { label: 'Stock', render: (row) => number(row.stock) },
            { label: 'Mínimo', render: (row) => number(row.minStock) },
            { label: 'Faltante', render: (row) => number(row.shortage) },
            { label: 'En pedidos', render: (row) => number(row.pendingInOrder) }
          ],
          data.items ?? [],
          'No hay productos con stock bajo en este momento'
        )
      );
      lowPaging.replaceChildren(pagination(
        { page: data.page, totalPages: data.totalPages, total: data.total },
        (page) => { states.low.page = page; loadLow(); }
      ));
    } catch (error) {
      lowArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  function reloadAll() {
    states.sales.page = 1;
    states.top.page = 1;
    loadSales();
    loadTop();
    loadLow();
  }

  const view = section('Reportes', 'Datos reales de ventas confirmadas y catálogo activo', [
    button('Consultar', { onClick: reloadAll })
  ]);
  view.append(
    card(el('div', { class: 'filters' }, field('Desde', from), field('Hasta (exclusivo)', to))),
    section('Resumen de ventas', 'Intervalo semicerrado [desde, hasta)'),
    salesArea,
    salesPaging,
    section('Productos más vendidos', 'Unidades y monto bruto por línea'),
    topArea,
    topPaging,
    section('Stock bajo', 'Productos activos ordenados por faltante'),
    lowArea,
    lowPaging
  );

  reloadAll();
  return view;
}
