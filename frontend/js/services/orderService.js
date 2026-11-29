import { apiFetch, toQuery } from '../core/api.js';

export const orderService = {
  suggestions: () => apiFetch('/purchase-orders/suggestions'),
  list: (params = {}) => apiFetch(`/purchase-orders${toQuery(params)}`),
  get: (id) => apiFetch(`/purchase-orders/${encodeURIComponent(id)}`),
  create: (body) => apiFetch('/purchase-orders', { method: 'POST', body }),
  update: (id, body) =>
    apiFetch(`/purchase-orders/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  confirm: (id) => apiFetch(`/purchase-orders/${encodeURIComponent(id)}/confirm`, { method: 'PATCH' }),
  receive: (id, body, idempotencyKey) =>
    apiFetch(`/purchase-orders/${encodeURIComponent(id)}/receipts`, {
      method: 'POST',
      body,
      idempotencyKey
    }),
  close: (id, body) =>
    apiFetch(`/purchase-orders/${encodeURIComponent(id)}/close`, { method: 'PATCH', body }),
  cancel: (id, body) =>
    apiFetch(`/purchase-orders/${encodeURIComponent(id)}/cancel`, { method: 'PATCH', body })
};
