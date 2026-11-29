import { apiFetch } from './api.js';

/** La sesión vive solo en la cookie HttpOnly; el usuario se guarda en memoria. */

let currentUser = null;

export function getUser() {
  return currentUser;
}

export function isAuthenticated() {
  return Boolean(currentUser?.id);
}

export function hasRole(...roles) {
  return Boolean(currentUser) && roles.includes(currentUser.role);
}

export async function restoreSession() {
  try {
    currentUser = await apiFetch('/auth/me');
    return currentUser;
  } catch {
    currentUser = null;
    return null;
  }
}

export async function login(credentials) {
  currentUser = await apiFetch('/auth/login', {
    method: 'POST',
    body: credentials,
    csrf: false
  });
  return currentUser;
}

export async function logout() {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } finally {
    currentUser = null;
  }
}

export function clearUser() {
  currentUser = null;
}
