import { createHash } from 'node:crypto';

export const INVENTORY_FINGERPRINT_VERSION = '1';

export const INVENTORY_IDEMPOTENCY_SCOPES = Object.freeze({
  /**
   * Compone el ámbito de idempotencia de una entrada de stock por operador.
   *
   * @param {string} userId - Identificador del usuario que hace la entrada.
   * @returns {string} Clave de ámbito para esa operación.
   */
  entry: (userId) => `inventory.entry:${userId}`,
  /**
   * Compone el ámbito de idempotencia de un ajuste de stock por operador.
   *
   * @param {string} userId - Identificador del usuario que hace el ajuste.
   * @returns {string} Clave de ámbito para esa operación.
   */
  adjustment: (userId) => `inventory.adjustment:${userId}`
});

// IMPORTANTE: la huella se calcula sobre una serialización canónica y versionada.
// Así dos peticiones equivalentes dan el mismo hash aunque cambie el orden de
// las propiedades; por eso se excluyen secretos, cookies y claves de idempotencia.
/**
 * Canonicaliza un valor JSON-compatible con orden estable de propiedades.
 * - Objetos: claves ordenadas lexicográficamente.
 * - Arrays: preservan orden.
 * - Primitivos JSON: se preservan tal cual.
 * - Números: deben ser finitos; se serializan con representación canónica de JS
 *   (suficiente para enteros seguros usados por el contrato).
 * - undefined en propiedades de objeto: se omite (omisión), no se convierte a null.
 *
 * @param {*} value - Valor compatible con JSON que se quiere serializar.
 * @returns {string} Representación textual canónica del valor.
 * @throws {TypeError} Si el número no es finito o el tipo no es serializable.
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

/**
 * Calcula el resumen SHA-256 de un texto y lo devuelve en hexadecimal.
 *
 * @param {string} input - Representación canónica a la que se le calcula la huella.
 * @returns {string} Resumen hexadecimal de 64 caracteres.
 */
export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Construye el payload canónico y la huella para una operación de inventario.
 * La huella incluye fingerprintVersion para evitar ambigüedades ante cambios.
 *
 * @param {string} operation - Nombre de la operación incluida en el envelope.
 * @param {*} body - Datos de la petición que se quiere identificar.
 * @param {string} [fingerprintVersion='1'] - Versión del formato de la huella.
 * @returns {Object} Versión, texto canónico y huella SHA-256 resultante.
 * @throws {TypeError} Si operation o fingerprintVersion no son cadenas no vacías.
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
 *
 * @param {string} productId - Producto al que entra el stock.
 * @param {number} quantity - Unidades que se incorporan al inventario.
 * @returns {Object} Huella de la entrada con su representación canónica.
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
 *
 * @param {string} productId - Producto cuyo stock se ajusta.
 * @param {number} quantityChange - Variación positiva o negativa de stock.
 * @param {string} reason - Motivo declarado del ajuste.
 * @returns {Object} Huella del ajuste con su representación canónica.
 */
export function buildAdjustmentFingerprintPayload({ productId, quantityChange, reason }) {
  return buildInventoryFingerprint({
    operation: 'inventory.adjustment',
    body: { productId, quantityChange, reason }
  });
}
