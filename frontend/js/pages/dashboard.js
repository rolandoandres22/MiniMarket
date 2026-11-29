import { el } from '../core/dom.js';
import { hasRole } from '../core/auth.js';
import { money, number, dateTime, label } from '../core/format.js';
import { notifyError } from '../core/notifications.js';
import { badge, button, card, emptyState, section, statCard, table } from '../components/ui.js';
import { salesService } from '../services/salesService.js';
import { productService } from '../services/productService.js';
import { reportService } from '../services/reportService.js';
import { navigate } from '../core/router.js';

function period() {
  const from = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString();
  const to = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  return { from, to };
}

/**
 * El reporte /low-stock lista todos los productos activos, incluso los que
 * tienen shortage = 0. El Dashboard aplica su propia regla de presentación:
 * stock bajo significa stock <= minStock (el igual también está en el límite).
 */
export function isLowStockProduct(item) {
  const stock = Number(item?.stock);
  const minStock = Number(item?.minStock);
  return Number.isFinite(stock) && Number.isFinite(minStock) && stock <= minStock;
}

export async function render() {
  const admin = hasRole('admin');
  // ADR-038: el seller obtiene cifras y listado en una sola llamada; el admin
  // conserva sus reportes generales y el listado paginado de /api/sales.
  const [salesResult, summaryResult, stockResult, catalogResult] = await Promise.allSettled([
    admin ? salesService.list({ page: 1, limit: 5 }) : salesService.mine(),
    admin ? reportService.sales({ ...period(), page: 1, limit: 1 }) : Promise.resolve(null),
    admin
      ? reportService.lowStock({ page: 1, limit: 100 })
      : productService.list({ isActive: 'true', page: 1, limit: 100 }),
    productService.list({ page: 1, limit: 1 })
  ]);

  for (const result of [salesResult, summaryResult, stockResult, catalogResult]) {
    if (result.status === 'rejected') notifyError(result.reason);
  }

  const mine = !admin && salesResult.status === 'fulfilled' ? salesResult.value : null;
  const sales = admin
    ? salesResult.status === 'fulfilled' ? salesResult.value : { items: [], total: 0 }
    : { items: mine?.items ?? [], total: 0 };
  const summary = admin
    ? summaryResult.status === 'fulfilled' ? summaryResult.value : null
    : mine?.summary ?? null;
  const stock = stockResult.status === 'fulfilled' ? stockResult.value : { items: [] };
  const catalog = catalogResult.status === 'fulfilled' ? catalogResult.value : { total: 0 };

  const revenue = admin ? summary?.summary?.revenueCents ?? 0 : summary?.revenueCents ?? 0;
  const salesCount = admin
    ? summary?.summary?.salesCount ?? sales.total ?? 0
    : summary?.salesCount ?? 0;
  const lowStockItems = (stock.items ?? []).filter(isLowStockProduct);

  const stats = el(
    'div',
    { class: 'stats-grid' },
    statCard(
      admin ? 'Ventas del período' : 'Mis ventas de hoy',
      number(salesCount),
      admin ? 'Últimos 30 días · solo confirmadas' : 'Hoy · hora argentina · solo confirmadas'
    ),
    statCard(
      admin ? 'Facturación del período' : 'Mi facturación de hoy',
      money(revenue),
      admin ? 'Total de Facturación a la fecha' : 'Hoy · hora argentina · importes reales'
    ),
    statCard('Productos con stock bajo', number(lowStockItems.length), 'Regla: stock ≤ mínimo'),
    statCard('Productos en catálogo', number(catalog.total), 'Cantidad de productos a la venta')
  );

  const recent = section(
    admin ? 'Últimas ventas' : 'Mis últimas ventas',
    admin
      ? 'Registros reales devueltos'
      : 'Mis últimas cinco ventas',
    [button('Ver todas', { variant: 'ghost', onClick: () => navigate('/sales') })]
  );
  recent.append(
    sales.items?.length
      ? table(
          [
            { label: 'Número', render: (row) => row.saleNumber },
            { label: 'Fecha', render: (row) => dateTime(row.createdAt) },
            { label: 'Total', render: (row) => money(row.totalCents) },
            { label: 'Estado', render: (row) => badge(label(row.status), row.status === 'confirmed' ? 'success' : 'warning') },
            { label: '', render: (row) => button('Ver', { variant: 'link', onClick: () => navigate(`/sales?id=${row.id}`) }) }
          ],
          sales.items
        )
      : emptyState(admin ? 'Todavía no hay ventas registradas' : 'Todavía no hay ventas propias registradas')
  );

  const stockSection = section(
    'Stock bajo',
    admin ? 'Productos activos con stock ≤ mínimo según el reporte' : 'Productos activos con stock ≤ mínimo',
    [button('Ver inventario', { variant: 'ghost', onClick: () => navigate('/inventory') })]
  );
  stockSection.append(
    lowStockItems.length
      ? table(
          [
            { label: 'Producto', render: (row) => row.name },
            { label: 'Stock', render: (row) => number(row.stock) },
            { label: 'Mínimo', render: (row) => number(row.minStock) },
            {
              label: 'Faltante',
              render: (row) => number(row.shortage ?? Math.max(0, row.minStock - row.stock))
            }
          ],
          lowStockItems
        )
      : emptyState('No hay productos con stock bajo en este momento')
  );

  return el('div', { class: 'dashboard' }, stats, el('div', { class: 'dashboard__grid' }, recent, stockSection));
}
