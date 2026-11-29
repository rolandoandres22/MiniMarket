import { el } from '../core/dom.js';
import { hasRole, logout } from '../core/auth.js';
import { label } from '../core/format.js';
import { notifyError } from '../core/notifications.js';

const NAV_ITEMS = [
  { path: '/dashboard', label: 'Dashboard', icon: '▦' },
  { path: '/pos', label: 'Punto de venta', icon: '▤' },
  { path: '/products', label: 'Productos', icon: '▣' },
  { path: '/categories', label: 'Categorías', icon: '◫' },
  { path: '/inventory', label: 'Stock', icon: '⇅' },
  { path: '/sales', label: 'Ventas', icon: '▧' },
  { path: '/suppliers', label: 'Proveedores', icon: '◍' },
  { path: '/orders', label: 'Pedidos', icon: '▥', roles: ['admin'] },
  { path: '/reports', label: 'Reportes', icon: '◔', roles: ['admin'] },
  { path: '/users', label: 'Usuarios', icon: '◉', roles: ['admin'] },
  { path: '/profile', label: 'Mi perfil', icon: '⚙' },
  { path: '/settings', label: 'Configuración', icon: '◈', roles: ['admin'] }
];

export function renderShell({ user, path, content }) {
  const sidebar = el('aside', { class: 'sidebar' });
  const brand = el(
    'div',
    { class: 'sidebar__brand' },
    el('span', { class: 'sidebar__logo', text: 'M' }),
    el(
      'div',
      {},
      el('strong', { text: 'MiniMarket' }),
      el('small', { text: 'Gestión comercial' })
    )
  );
  sidebar.append(brand);

  const nav = el('nav', { class: 'sidebar__nav', attrs: { 'aria-label': 'Navegación principal' } });
  for (const item of NAV_ITEMS) {
    if (item.roles && !hasRole(...item.roles)) continue;
    const active = path === item.path || path.startsWith(`${item.path}/`);
    nav.append(
      el(
        'a',
        {
          class: `nav__link${active ? ' nav__link--active' : ''}`,
          href: `#${item.path}`,
          attrs: { 'aria-current': active ? 'page' : null }
        },
        el('span', { class: 'nav__icon', text: item.icon }),
        el('span', { text: item.label })
      )
    );
  }
  sidebar.append(nav);

  const activeLabel = NAV_ITEMS.find((item) => item.path === path)?.label ?? 'MiniMarket';
  const menuButton = el('button', {
    class: 'btn btn--icon header__menu',
    type: 'button',
    attrs: { 'aria-label': 'Abrir menú' }
  }, '☰');

  const logoutButton = el('button', {
    class: 'btn btn--ghost',
    type: 'button',
    onClick: async () => {
      try {
        await logout();
        window.location.hash = '#/login';
      } catch (error) {
        notifyError(error);
      }
    }
  }, 'Cerrar sesión');

  const header = el(
    'header',
    { class: 'header' },
    menuButton,
    el('div', { class: 'header__title' }, el('h1', { text: activeLabel })),
    el(
      'div',
      { class: 'header__user' },
      el(
        'div',
        { class: 'header__identity' },
        el('strong', { text: `${user.firstName} ${user.lastName}`.trim() }),
        el('span', { class: 'header__role', text: label(user.role) })
      ),
      logoutButton
    )
  );

  const shell = el(
    'div',
    { class: 'shell' },
    sidebar,
    el('div', { class: 'shell__main' }, header, content)
  );

  menuButton.addEventListener('click', () => {
    shell.classList.toggle('shell--menu-open');
  });
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) shell.classList.remove('shell--menu-open');
  });

  return shell;
}
