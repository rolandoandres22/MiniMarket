import { apiFetch, toQuery } from '../core/api.js';

export const supplierService = {
  list: (params = {}) => apiFetch(`/suppliers${toQuery(params)}`),
  get: (id) => apiFetch(`/suppliers/${encodeURIComponent(id)}`),
  create: (body) => apiFetch('/suppliers', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/suppliers/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  setStatus: (id, body) =>
    apiFetch(`/suppliers/${encodeURIComponent(id)}/status`, { method: 'PATCH', body })
};
