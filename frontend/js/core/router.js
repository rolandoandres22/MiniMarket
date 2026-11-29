import { clear, el } from './dom.js';
import { getUser, hasRole, restoreSession } from './auth.js';
import { errorMessage } from './api.js';
import { notify } from './notifications.js';
import { renderShell } from '../components/layout.js';

const routes = new Map();
let started = false;

export function registerRoute(path, definition) {
  routes.set(path, { path, ...definition });
}

export function currentPath() {
  const hash = window.location.hash.replace(/^#/, '');
  const path = hash.split('?')[0];
  return path || '/';
}

export function navigate(path) {
  const target = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (window.location.hash === target) {
    renderRoute();
    return;
  }
  window.location.hash = target;
}

function errorView(error) {
  return el(
    'div',
    { class: 'state state--error' },
    el('h2', { text: 'No se pudo cargar la pantalla' }),
    el('p', { text: errorMessage(error) }),
    el('button', { class: 'btn', onClick: () => renderRoute() }, 'Reintentar')
  );
}

export async function renderRoute() {
  const path = currentPath();
  const definition = routes.get(path) ?? routes.get('/404');
  if (!definition) return;

  let user = getUser();

  if (definition.shell !== false && !user) {
    await restoreSession();
    user = getUser();
    if (!user) {
      navigate('/login');
      return;
    }
  }

  if (definition.roles && !hasRole(...definition.roles)) {
    notify('No tenés permiso para acceder a esa sección.', 'warning');
    navigate('/dashboard');
    return;
  }

  const root = document.getElementById('app');
  clear(root);

  if (definition.shell === false) {
    root.append(el('div', { class: 'loading' }, 'Cargando...'));
    try {
      const view = await definition.render();
      clear(root).append(view);
    } catch (error) {
      clear(root).append(errorView(error));
    }
    return;
  }

  const content = el('main', { class: 'content' });
  root.append(renderShell({ user, path, content }));
  content.append(el('div', { class: 'loading' }, 'Cargando...'));

  try {
    const view = await definition.render();
    clear(content).append(view);
  } catch (error) {
    clear(content).append(errorView(error));
  }
}

export function startRouter() {
  if (started) return;
  started = true;
  window.addEventListener('hashchange', () => {
    renderRoute();
  });
  renderRoute();
}
