import { apiFetch } from '../core/api.js';

export const settingsService = {
  get: () => apiFetch('/business-settings'),
  update: (body) => apiFetch('/business-settings', { method: 'PATCH', body })
};
