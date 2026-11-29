import { canonicalizeJsonValue, sha256Hex } from './inventoryIdempotency.js';

/** Versiones explícitas: un cambio de formato no debe colisionar con huellas antiguas. */
export const SALES_CONFIRM_FINGERPRINT_VERSION = 'sales.confirm.v1';
export const SALES_PREVIEW_FINGERPRINT_VERSION = 'sales.preview.v1';
export const SALES_CONFIRM_OPERATION = 'sales.confirm';
export const SALES_PREVIEW_OPERATION = 'sales.preview';

// IMPORTANTE: las huellas excluyen secretos, cookies, cabeceras y claves de idempotencia.
// El orden canónico de los ítems y la versión explícita evitan que el mismo payload
// produzca huellas distintas y rompa la detección de reintentos.
/**
 * Orden canónico por productId; no depende del orden recibido en el payload.
 *
 * @param {Array} items - Renglones de la venta a ordenar.
 * @returns {Array} Copia de los renglones ordenada por productId en minúsculas.
 */
export function sortSaleItems(items) {
  return [...items].sort((a, b) => {
    const left = String(a.productId).toLowerCase();
    const right = String(b.productId).toLowerCase();
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
}

/**
 * Reduce cada renglón a productId y quantity y los deja en orden canónico.
 *
 * @param {Array} items - Renglones de la venta.
 * @returns {Array<Object>} Renglones minimalistas listos para la huella.
 */
function canonicalItems(items) {
  return sortSaleItems(items).map((item) => ({
    productId: String(item.productId).toLowerCase(),
    quantity: item.quantity
  }));
}

/**
 * Canonicalización reutilizable con envelope explícito. No incluye secretos,
 * cookies, cabeceras ni Idempotency-Key; el token de confirmación entra como
 * valor opaco para detectar cualquier alteración del mismo.
 *
 * @param {string} operation - Operación incluida en el envelope de la huella.
 * @param {*} body - Datos canónicos que se quiere identificar.
 * @param {string} fingerprintVersion - Versión del formato de la huella.
 * @returns {Object} Envelope con la representación canónica y su SHA-256.
 * @throws {TypeError} Si operation o fingerprintVersion están vacíos.
 */
export function buildSalesFingerprint({ operation, body, fingerprintVersion }) {
  if (typeof operation !== 'string' || operation.length === 0) {
    throw new TypeError('operation es obligatoria');
  }
  if (typeof fingerprintVersion !== 'string' || fingerprintVersion.length === 0) {
    throw new TypeError('fingerprintVersion es obligatoria');
  }

  const canonicalRequest = canonicalizeJsonValue({ fingerprintVersion, operation, body });
  return {
    fingerprintVersion,
    operation,
    canonicalRequest,
    requestFingerprint: sha256Hex(canonicalRequest)
  };
}

/**
 * Huella de la confirmación, con `items` en orden canónico (diseño §5).
 *
 * @param {Array} items - Renglones de la venta.
 * @param {*} discount - Descuento aplicado.
 * @param {string} paymentMethod - Medio de pago elegido.
 * @param {boolean} acceptsNegativeStock - Autorización de stock negativo.
 * @param {string} revisionToken - Token del preview, tratado como valor opaco.
 * @param {string} [fingerprintVersion='sales.confirm.v1'] - Versión de la huella.
 * @returns {Object} Huella de la petición de confirmación.
 */
export function buildSalesRequestFingerprint({
  items,
  discount,
  paymentMethod,
  acceptsNegativeStock,
  revisionToken,
  fingerprintVersion = SALES_CONFIRM_FINGERPRINT_VERSION
}) {
  return buildSalesFingerprint({
    operation: SALES_CONFIRM_OPERATION,
    fingerprintVersion,
    body: {
      items: canonicalItems(items),
      discount,
      paymentMethod,
      acceptsNegativeStock,
      revisionToken
    }
  });
}

/**
 * Huella del DTO de preview validado; se firma como `previewFingerprint`.
 *
 * @param {Array} items - Renglones de la venta en preview.
 * @param {*} discount - Descuento aplicado.
 * @param {string} paymentMethod - Medio de pago elegido.
 * @param {boolean} acceptsNegativeStock - Autorización de stock negativo.
 * @param {string} [fingerprintVersion='sales.preview.v1'] - Versión de la huella.
 * @returns {Object} Huella del DTO de preview.
 */
export function buildSalesPreviewFingerprint({
  items,
  discount,
  paymentMethod,
  acceptsNegativeStock,
  fingerprintVersion = SALES_PREVIEW_FINGERPRINT_VERSION
}) {
  return buildSalesFingerprint({
    operation: SALES_PREVIEW_OPERATION,
    fingerprintVersion,
    body: {
      items: canonicalItems(items),
      discount,
      paymentMethod,
      acceptsNegativeStock
    }
  });
}
