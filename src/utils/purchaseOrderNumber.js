import { ensureCounter } from '../services/counterService.js';

/**
 * Clave propia de pedidos, distinta de `saleNumber` (01:17, 02:17).
 * Se declara aquí para no modificar el modelo de Counter ni los contadores
 * existentes de 06-ventas.
 */
export const PURCHASE_ORDER_NUMBER_COUNTER_KEY = 'purchaseOrderNumber';

/** Equivalente a `ensureCounter(CounterModel)` pero con la clave de pedidos. */
export function ensurePurchaseOrderNumberCounter(CounterModel) {
  return ensureCounter(CounterModel, { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY });
}

/**
 * Proyección pura del número asignado por un `$inc` atómico.
 *
 * P3 ejecutará este `$inc` sin `upsert` **dentro** de la transacción de
 * creación del `draft`; la confirmación no vuelve a invocarlo. La concurrencia
 * real HTTP no está verificada en P2: aquí solo se prueba el contrato del
 * update con un doble de Counter.
 */
export function buildPurchaseOrderNumberIncrement() {
  return {
    filter: { key: PURCHASE_ORDER_NUMBER_COUNTER_KEY },
    update: { $inc: { sequence: 1 } },
    options: { upsert: false }
  };
}

/** El número expuesto es el valor incremental, no el `_id` ni un hash. */
export function readPurchaseOrderNumber(counter) {
  const value = counter?.sequence;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('El contador de pedidos no devolvió una secuencia válida');
  }
  return value;
}
