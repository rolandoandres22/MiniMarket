import { canonicalizeJsonValue, sha256Hex } from './inventoryIdempotency.js';

/** Versiones explícitas: un cambio de formato no debe colisionar con huellas antiguas. */
export const SALES_CONFIRM_FINGERPRINT_VERSION = 'sales.confirm.v1';
export const SALES_PREVIEW_FINGERPRINT_VERSION = 'sales.preview.v1';
export const SALES_CONFIRM_OPERATION = 'sales.confirm';
export const SALES_PREVIEW_OPERATION = 'sales.preview';

/** Orden canónico por productId; no depende del orden recibido en el payload. */
export function sortSaleItems(items) {
  return [...items].sort((a, b) => {
    const left = String(a.productId).toLowerCase();
    const right = String(b.productId).toLowerCase();
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
}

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

/** Huella de la confirmación, con `items` en orden canónico (diseño §5). */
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

/** Huella del DTO de preview validado; se firma como `previewFingerprint`. */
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
