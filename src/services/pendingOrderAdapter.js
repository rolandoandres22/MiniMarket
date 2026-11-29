import { isValidObjectId } from 'mongoose';

import { PENDING_ORDER_UNAVAILABLE } from './pendingOrderPort.js';

/**
 * Adaptador real de `hasPendingOrders` (ADR-033).
 *
 * Consulta exclusivamente pedidos `pending` por `productId`, con la sesión
 * recibida. `false` significa únicamente que la consulta válida concluyó con
 * un arreglo vacío. Cualquier respuesta no-arreglo, fallo, identificador
 * inválido, método ausente o sesión no garantizable devuelve `unavailable`:
 * `productService` aplica fail-closed y nunca interpreta un error como
 * «sin pedidos pendientes».
 */

/**
 * Indica si un valor puede comportarse como una consulta de Mongoose: no es
 * `null` y es objeto o función, por lo que todavía puede ofrecer los métodos
 * `session`, `limit` y `lean` que el adaptador verifica antes de ejecutarla.
 *
 * @param {*} value Valor devuelto por `find()` o por los encadenamientos de la consulta.
 * @returns {boolean} `true` si el valor puede seguir encadenándose como consulta.
 */
function isQueryLike(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

/**
 * Crea la consulta real de pedidos pendientes usando el modelo inyectado.
 * Devuelve una función que, dado un producto, comprueba si algún pedido
 * `pending` lo incluye; ante cualquier imposibilidad responde `unavailable`
 * en vez de `false`, para que el llamador aplique fail-closed.
 *
 * @param {*} PurchaseOrderModel Modelo Mongoose de pedidos de compra.
 * @returns {(productId: *, options?: {session?: *}) => Promise<boolean|string>} Función `hasPendingOrders` lista para usar.
 */
export function createPendingOrderQuery(PurchaseOrderModel) {
  /**
   * Busca, con la sesión recibida cuando se puede garantizar, un pedido
   * `pending` que contenga el producto. Solo devuelve `false` si la consulta se
   * ejecutó y no encontró ninguno: id inválido, modelo sin `find`, sesión no
   * asociable, respuesta inesperada o excepción devuelven `unavailable` para no
   * confundir un fallo con la ausencia de pedidos.
   *
   * @param {*} productId Identificador del producto a verificar.
   * @param {{session?: *}} [options={}] Sesión Mongoose opcional que debe usarse en la lectura.
   * @returns {Promise<boolean|string>} `true`/`false` si la consulta concluyó, o `PENDING_ORDER_UNAVAILABLE`.
   */
  return async function hasPendingOrders(productId, { session } = {}) {
    try {
      if (!isValidObjectId(productId) || typeof PurchaseOrderModel?.find !== 'function') {
        return PENDING_ORDER_UNAVAILABLE;
      }

      const hasSession = session !== undefined && session !== null;
      if (hasSession && typeof session !== 'object' && typeof session !== 'function') {
        return PENDING_ORDER_UNAVAILABLE;
      }

      // `find()` solo construye la consulta: no ejecuta lectura ni escritura.
      let query = PurchaseOrderModel.find({
        status: 'pending',
        'items.productId': productId
      });
      if (!isQueryLike(query)) {
        return PENDING_ORDER_UNAVAILABLE;
      }

      // La sesión se asocia antes de cualquier ejecución. Si no se puede garantizar,
      // no se continúa con una consulta implícitamente fuera de transacción.
      if (hasSession) {
        if (typeof query.session !== 'function') {
          return PENDING_ORDER_UNAVAILABLE;
        }
        const queryInSession = query.session(session);
        if (!isQueryLike(queryInSession)) {
          return PENDING_ORDER_UNAVAILABLE;
        }
        query = queryInSession;
      }

      if (typeof query.limit !== 'function') {
        return PENDING_ORDER_UNAVAILABLE;
      }
      const limitedQuery = query.limit(1);
      if (!isQueryLike(limitedQuery) || typeof limitedQuery.lean !== 'function') {
        return PENDING_ORDER_UNAVAILABLE;
      }

      const result = await limitedQuery.lean();
      if (!Array.isArray(result)) {
        return PENDING_ORDER_UNAVAILABLE;
      }
      return result.length > 0;
    } catch {
      return PENDING_ORDER_UNAVAILABLE;
    }
  };
}
