/**
 * Puerto de consulta de productos activos (ADR-027).
 *
 * Resultados posibles: `true`, `false` o `unavailable`.
 * Nunca se devuelve `false` por omisión: la falta de adaptador real no puede
 * interpretarse como "no hay productos activos". En 03 no se crea ni se
 * consulta el modelo `Product`.
 */

export const PRODUCT_QUERY_UNAVAILABLE = 'unavailable';

/**
 * Crea un consultor que siempre informa que la verificación no está disponible.
 * Se usa cuando no hay adaptador que pueda consultar los productos de una
 * categoría: así se evita responder `false` por omisión (ADR-027).
 * @returns {() => Promise<string>} Función que devuelve el estado `unavailable`.
 */
export function unavailableActiveProductQuery() {
  /**
   * Responde una consulta sin acceder a la base de datos.
   * @returns {Promise<string>} Estado que indica que no se pudo verificar.
   */
  return async function hasActiveProducts() {
    return PRODUCT_QUERY_UNAVAILABLE;
  };
}

export const hasActiveProducts = unavailableActiveProductQuery();

/**
 * Reutiliza la sesión de la transacción cuando la consulta la admite.
 * Si no hay sesión o el objeto no expone el método `session`, deja la
 * consulta original sin cambios.
 * @param {object} query Consulta de Mongoose a la que se quiere aplicar la sesión.
 * @param {object|null} session Sesión de transacción externa, si existe.
 * @returns {object} Consulta con la sesión aplicada o la consulta original.
 */
export function applyQuerySession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

/**
 * Adaptador real construido por `createServices` desde `ProductModel`.
 * Cuenta los productos activos de una categoría dentro de la sesión recibida.
 * Las excepciones se propagan: `categoryService` las convierte en
 * `unavailable` para conservar el fail-closed de ADR-027.
 * @param {object} ProductModel Modelo de productos con `countDocuments`.
 * @returns {Function} Consultora que devuelve `true` si hay productos activos.
 */
export function createActiveProductQuery(ProductModel) {
  /**
   * Cuenta los productos activos de una categoría usando la transacción compartida.
   * @param {string} categoryId Identificador de la categoría a verificar.
   * @param {{session?: object}} [options] Sesión opcional de la transacción.
   * @returns {Promise<boolean>} `true` si existe al menos un producto activo.
   */
  return async function hasActiveProductsForCategory(categoryId, { session } = {}) {
    const count = await applyQuerySession(
      ProductModel.countDocuments({ categoryId, isActive: true }),
      session
    );

    return Number(count) > 0;
  };
}

/**
 * Prioridad: adaptador explícito > adaptador con ProductModel > unavailable.
 * Elige la consulta inyectada si es válida; si no, construye una con el modelo;
 * sin modelo disponible deja el adaptador de indisponibilidad.
 * @param {Function|null} candidate Adaptador inyectado, si se entregó uno.
 * @param {object|null} ProductModel Modelo de productos para construir el adaptador real.
 * @returns {Function} La consulta de productos activos seleccionada.
 */
export function resolveActiveProductQuery(candidate, ProductModel) {
  if (typeof candidate === 'function') {
    return candidate;
  }

  if (ProductModel && typeof ProductModel.countDocuments === 'function') {
    return createActiveProductQuery(ProductModel);
  }

  return hasActiveProducts;
}
