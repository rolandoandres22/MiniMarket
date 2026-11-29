import { apiFetch, toQuery } from '../core/api.js';

export const categoryService = {
  list: (params = {}) => apiFetch(`/categories${toQuery(params)}`),
  get: (id) => apiFetch(`/categories/${encodeURIComponent(id)}`),
  create: (body) => apiFetch('/categories', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/categories/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  setStatus: (id, body) =>
    apiFetch(`/categories/${encodeURIComponent(id)}/status`, { method: 'PATCH', body })
};
