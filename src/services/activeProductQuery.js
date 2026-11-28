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

/** Reutiliza la sesión de la transacción cuando la consulta la admite. */
export function applyQuerySession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

/**
 * Adaptador real construido por `createServices` desde `ProductModel`.
 * Las excepciones se propagan: `categoryService` las convierte en
 * `unavailable` para conservar el fail-closed de ADR-027.
 */
export function createActiveProductQuery(ProductModel) {
  return async function hasActiveProductsForCategory(categoryId, { session } = {}) {
    const count = await applyQuerySession(
      ProductModel.countDocuments({ categoryId, isActive: true }),
      session
    );

    return Number(count) > 0;
  };
}

/** Prioridad: adaptador explícito > adaptador con ProductModel > unavailable. */
export function resolveActiveProductQuery(candidate, ProductModel) {
  if (typeof candidate === 'function') {
    return candidate;
  }

  if (ProductModel && typeof ProductModel.countDocuments === 'function') {
    return createActiveProductQuery(ProductModel);
  }

  return hasActiveProducts;
}
