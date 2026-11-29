import { apiFetch, toQuery } from '../core/api.js';

export const reportService = {
  sales: (params = {}) => apiFetch(`/reports/sales${toQuery(params)}`),
  topProducts: (params = {}) => apiFetch(`/reports/top-products${toQuery(params)}`),
  lowStock: (params = {}) => apiFetch(`/reports/low-stock${toQuery(params)}`)
};
