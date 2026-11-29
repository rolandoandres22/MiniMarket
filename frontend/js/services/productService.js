import { apiFetch, toQuery } from '../core/api.js';

export const productService = {
  list: (params = {}) => apiFetch(`/products${toQuery(params)}`),
  search: (params = {}) => apiFetch(`/products/search${toQuery(params)}`),
  searchByBarcode: (params = {}) => apiFetch(`/products/search/barcode${toQuery(params)}`),
  get: (id) => apiFetch(`/products/${encodeURIComponent(id)}`),
  getByBarcode: (code) => apiFetch(`/products/barcode/${encodeURIComponent(code)}`),
  create: (body) => apiFetch('/products', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/products/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  setStatus: (id, body) =>
    apiFetch(`/products/${encodeURIComponent(id)}/status`, { method: 'PATCH', body })
};
