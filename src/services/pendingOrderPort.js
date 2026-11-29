/**
 * Puerto de pedidos pendientes (ADR-033).
 *
 * Tri-estado: `true`, `false` o `unavailable`. No existe adaptador real hasta
 * que `08-pedidos` lo entregue; mientras tanto la desactivación efectiva de
 * productos queda bloqueada preventivamente. Este módulo no importa 08.
 */

export const PENDING_ORDER_UNAVAILABLE = 'unavailable';

/**
 * Construye un `hasPendingOrders` que no consulta nada y siempre responde
 * `unavailable`; se usa mientras no exista un adaptador real de pedidos.
 *
 * @returns {() => Promise<string>} Función que devuelve `PENDING_ORDER_UNAVAILABLE`.
 */
export function unavailablePendingOrderQuery() {
  /**
   * Devuelve el estado tri-estado «no disponible» sin intentar ninguna lectura.
   *
   * @returns {Promise<string>} `PENDING_ORDER_UNAVAILABLE`.
   */
  return async function hasPendingOrders() {
    return PENDING_ORDER_UNAVAILABLE;
  };
}

export const hasPendingOrders = unavailablePendingOrderQuery();

/**
 * Prioridad: adaptador explícito > unavailable (aún no hay adaptador real de 08).
 *
 * Elige la función de consulta que usará el servicio: respeta el adaptador
 * recibido solo si es función y, en cualquier otro caso, conserva la consulta
 * por defecto que bloquea la desactivación de forma segura.
 *
 * @param {*} candidate Posible adaptador inyectado.
 * @returns {Function} El adaptador candidato o la consulta `unavailable` por defecto.
 */
export function resolvePendingOrderQuery(candidate) {
  return typeof candidate === 'function' ? candidate : hasPendingOrders;
}
