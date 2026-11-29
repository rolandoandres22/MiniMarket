/** Clave única por operación; el backend exige el formato indicado. */
export function operationKey(prefix) {
  const safePrefix = String(prefix).replace(/[^A-Za-z0-9._:-]/g, '-');
  const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  return `${safePrefix}:${uuid}`;
}
