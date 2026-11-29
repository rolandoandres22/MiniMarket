import { apiFetch, toQuery } from '../core/api.js';

export const userService = {
  list: (params = {}) => apiFetch(`/users${toQuery(params)}`),
  get: (id) => apiFetch(`/users/${encodeURIComponent(id)}`),
  create: (body) => apiFetch('/users', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/users/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  setStatus: (id, body) => apiFetch(`/users/${encodeURIComponent(id)}/status`, { method: 'PATCH', body }),
  resetPassword: (id, body) =>
    apiFetch(`/users/${encodeURIComponent(id)}/password`, { method: 'PATCH', body })
};
