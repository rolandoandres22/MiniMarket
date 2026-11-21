/**
 * Puerto de consulta de productos activos (ADR-027).
 *
 * Resultados posibles: `true`, `false` o `unavailable`.
 * Nunca se devuelve `false` por omisión: la falta de adaptador real no puede
 * interpretarse como "no hay productos activos". En 03 no se crea ni se
 * consulta el modelo `Product`.
 */

export const PRODUCT_QUERY_UNAVAILABLE = 'unavailable';

export function unavailableActiveProductQuery() {
  return async function hasActiveProducts() {
    return PRODUCT_QUERY_UNAVAILABLE;
  };
}

export const hasActiveProducts = unavailableActiveProductQuery();

export function resolveActiveProductQuery(candidate) {
  return typeof candidate === 'function' ? candidate : hasActiveProducts;
}
