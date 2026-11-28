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
function isQueryLike(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

export function createPendingOrderQuery(PurchaseOrderModel) {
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
