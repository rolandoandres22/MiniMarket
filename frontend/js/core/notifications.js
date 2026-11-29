import { el } from './dom.js';

let container;

function ensureContainer() {
  if (!container || !container.isConnected) {
    container = el('div', { class: 'toasts', attrs: { 'aria-live': 'polite' } });
    document.body.append(container);
  }
  return container;
}

export function notify(message, type = 'info', timeout = 5000) {
  const toast = el('div', { class: `toast toast--${type}`, role: 'status' }, message);
  ensureContainer().append(toast);

  if (timeout > 0) {
    setTimeout(() => toast.remove(), timeout);
  }

  return toast;
}

export function notifyError(error) {
  const message = error?.details?.[0]?.message
    ? `${error.message}: ${error.details[0].message}`
    : error?.message ?? 'Error inesperado';
  return notify(message, 'error', 8000);
}
