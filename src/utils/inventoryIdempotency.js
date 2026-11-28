import { createHash } from 'node:crypto';

export const INVENTORY_FINGERPRINT_VERSION = '1';

export const INVENTORY_IDEMPOTENCY_SCOPES = Object.freeze({
  entry: (userId) => `inventory.entry:${userId}`,
  adjustment: (userId) => `inventory.adjustment:${userId}`
});

/**
 * Canonicaliza un valor JSON-compatible con orden estable de propiedades.
 * - Objetos: claves ordenadas lexicográficamente.
 * - Arrays: preservan orden.
 * - Primitivos JSON: se preservan tal cual.
 * - Números: deben ser finitos; se serializan con representación canónica de JS
 *   (suficiente para enteros seguros usados por el contrato).
 * - undefined en propiedades de objeto: se omite (omisión), no se convierte a null.
 */
export function canonicalizeJsonValue(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return JSON.stringify(value);
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('No se puede canonicalizar un número no finito');
    }
    // Representación canónica estable para números JSON válidos.
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJsonValue(item === undefined ? null : item)).join(',')}]`;
  }
  if (type === 'object') {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      const child = value[key];
      if (child === undefined) continue; // omisión != null
      parts.push(`${JSON.stringify(key)}:${canonicalizeJsonValue(child)}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new TypeError(`Tipo no soportado para canonicalización: ${type}`);
}

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Construye el payload canónico y la huella para una operación de inventario.
 * La huella incluye fingerprintVersion para evitar ambigüedades ante cambios.
 */
export function buildInventoryFingerprint({ operation, body, fingerprintVersion = INVENTORY_FINGERPRINT_VERSION }) {
  if (typeof operation !== 'string' || operation.length === 0) {
    throw new TypeError('operation es obligatoria');
  }
  if (typeof fingerprintVersion !== 'string' || fingerprintVersion.length === 0) {
    throw new TypeError('fingerprintVersion es obligatoria');
  }

  // El envelope hace explícita la versión y la operación. No incluye secretos,
  // cabeceras de auth, cookies ni Idempotency-Key.
  const envelope = {
    fingerprintVersion,
    operation,
    body
  };
  const canonicalRequest = canonicalizeJsonValue(envelope);
  return {
    fingerprintVersion,
    canonicalRequest,
    requestFingerprint: sha256Hex(canonicalRequest)
  };
}

/**
 * Campos que forman la huella de POST /api/inventory/entries:
 * - fingerprintVersion
 * - operation: "inventory.entry"
 * - body.productId
 * - body.quantity
 */
export function buildEntryFingerprintPayload({ productId, quantity }) {
  return buildInventoryFingerprint({
    operation: 'inventory.entry',
    body: { productId, quantity }
  });
}

/**
 * Campos que forman la huella de POST /api/inventory/adjustments:
 * - fingerprintVersion
 * - operation: "inventory.adjustment"
 * - body.productId
 * - body.quantityChange
 * - body.reason (normalizado con trim antes de validar/canonicalizar)
 */
export function buildAdjustmentFingerprintPayload({ productId, quantityChange, reason }) {
  return buildInventoryFingerprint({
    operation: 'inventory.adjustment',
    body: { productId, quantityChange, reason }
  });
}
