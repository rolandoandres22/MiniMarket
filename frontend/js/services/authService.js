import { apiFetch } from '../core/api.js';

export const authService = {
  login: (credentials) => apiFetch('/auth/login', { method: 'POST', body: credentials, csrf: false }),
  me: () => apiFetch('/auth/me'),
  logout: () => apiFetch('/auth/logout', { method: 'POST' }),
  updateProfile: (body) => apiFetch('/auth/me', { method: 'PATCH', body }),
  changePassword: (body) => apiFetch('/auth/change-password', { method: 'PATCH', body })
};
