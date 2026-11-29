import { apiFetch, toQuery } from '../core/api.js';

export const salesService = {
  list: (params = {}) => apiFetch(`/sales${toQuery(params)}`),
  // ADR-038: resumen diario y últimas cinco ventas del seller autenticado.
  mine: () => apiFetch('/sales/mine'),
  get: (id) => apiFetch(`/sales/${encodeURIComponent(id)}`),
  preview: (body) => apiFetch('/sales/preview', { method: 'POST', body }),
  confirm: (body, idempotencyKey) =>
    apiFetch('/sales', { method: 'POST', body, idempotencyKey }),
  cancel: (id, body) => apiFetch(`/sales/${encodeURIComponent(id)}/cancel`, { method: 'PATCH', body }),
  ticket: (id) => apiFetch(`/sales/${encodeURIComponent(id)}/ticket`, { raw: true })
};
