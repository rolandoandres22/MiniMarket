/**
 * Puerto de pedidos pendientes (ADR-033).
 *
 * Tri-estado: `true`, `false` o `unavailable`. No existe adaptador real hasta
 * que `08-pedidos` lo entregue; mientras tanto la desactivación efectiva de
 * productos queda bloqueada preventivamente. Este módulo no importa 08.
 */

export const PENDING_ORDER_UNAVAILABLE = 'unavailable';

export function unavailablePendingOrderQuery() {
  return async function hasPendingOrders() {
    return PENDING_ORDER_UNAVAILABLE;
  };
}

export const hasPendingOrders = unavailablePendingOrderQuery();

/** Prioridad: adaptador explícito > unavailable (aún no hay adaptador real de 08). */
export function resolvePendingOrderQuery(candidate) {
  return typeof candidate === 'function' ? candidate : hasPendingOrders;
}
