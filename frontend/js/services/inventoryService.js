import { apiFetch, toQuery } from '../core/api.js';

export const inventoryService = {
  stock: (productId) => apiFetch(`/inventory/stock${toQuery({ productId })}`),
  movements: (params = {}) => apiFetch(`/inventory/movements${toQuery(params)}`),
  entry: (body, idempotencyKey) =>
    apiFetch('/inventory/entries', { method: 'POST', body, idempotencyKey }),
  adjust: (body, idempotencyKey) =>
    apiFetch('/inventory/adjustments', { method: 'POST', body, idempotencyKey })
};
