import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/** DOM mínimo, sin dependencias, para ejecutar el frontend con node:test. */
class FakeNode {
  constructor(kind = 'element', tag = '') {
    this.kind = kind;
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.value = '';
    this.maxLength = undefined;
    this.type = '';
    this.autocomplete = '';
    this.disabled = false;
    this.checked = false;
    this._text = '';
    const classes = this;
    this.classList = {
      add(name) {
        const current = classes.className.split(/\s+/).filter(Boolean);
        if (!current.includes(name)) current.push(name);
        classes.className = current.join(' ');
      },
      remove(name) {
        classes.className = classes.className
          .split(/\s+/)
          .filter((item) => item && item !== name)
          .join(' ');
      },
      toggle(name) {
        const current = classes.className.split(/\s+/).filter(Boolean);
        if (current.includes(name)) this.remove(name);
        else this.add(name);
      },
      contains(name) {
        return classes.className.split(/\s+/).includes(name);
      }
    };
  }

  append(...nodes) {
    for (const child of nodes.flat(Infinity)) {
      if (child === null || child === undefined || typeof child === 'boolean') continue;
      const node = child instanceof FakeNode ? child : document.createTextNode(String(child));
      node.parentNode = this;
      this.children.push(node);
    }
  }

  get textContent() {
    return this.kind === 'text'
      ? this._text
      : this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    if (this.kind === 'text') this._text = String(value);
    else this.append(document.createTextNode(String(value)));
  }

  addEventListener(type, handler) {
    this.listeners[type] = [...(this.listeners[type] ?? []), handler];
  }

  removeEventListener() {}

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get isConnected() {
    return true;
  }

  removeChild(node) {
    this.children = this.children.filter((child) => child !== node);
    node.parentNode = null;
    return node;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  matches(selector) {
    if (selector.startsWith('.')) {
      return this.className.split(/\s+/).includes(selector.slice(1));
    }
    return this.tagName === selector.toUpperCase();
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const appRoot = new FakeNode('element', 'div');
appRoot.className = 'app';

globalThis.Node = FakeNode;
globalThis.document = {
  cookie: '',
  body: new FakeNode('element', 'body'),
  getElementById(id) {
    return id === 'app' ? appRoot : null;
  },
  createElement(tag) {
    return new FakeNode('element', tag);
  },
  createTextNode(text) {
    const node = new FakeNode('text');
    node._text = String(text);
    return node;
  },
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = {
  location: { hash: '' },
  addEventListener() {},
  removeEventListener() {}
};

const { renderBusinessSettingsForm } = await import('../../frontend/js/components/businessSettingsForm.js');
const { render: renderProfile } = await import('../../frontend/js/pages/profile.js');
const { render: renderSettings } = await import('../../frontend/js/pages/settings.js');
const { renderShell } = await import('../../frontend/js/components/layout.js');
const { restoreSession } = await import('../../frontend/js/core/auth.js');
const { registerRoute, renderRoute } = await import('../../frontend/js/core/router.js');
const { el } = await import('../../frontend/js/core/dom.js');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readSource = (relativePath) => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function stubFetch(handlers) {
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    const pathname = url.split('?')[0];
    const handler = handlers[pathname];
    if (!handler) throw new Error(`Ruta inesperada en el stub: ${pathname}`);
    const result = typeof handler === 'function' ? handler({ url, options, pathname }) : handler;
    return result instanceof Response ? result : json(result.body ?? result, result.status ?? 200);
  };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

function fieldInput(view, labelText) {
  const field = view.querySelectorAll('.field').find(
    (node) => node.querySelector('.field__label')?.textContent === labelText
  );
  assert.ok(field, `No se encontró el campo ${labelText}`);
  const input = field.querySelector('input');
  assert.ok(input, `El campo ${labelText} no contiene un input`);
  return input;
}

function findButton(view, text) {
  const button = view.querySelectorAll('button').find((node) => node.textContent.includes(text));
  assert.ok(button, `No se encontró el botón ${text}`);
  return button;
}

async function click(node) {
  for (const handler of node.listeners.click ?? []) await handler({ target: node });
}

async function signIn(role) {
  stubFetch({
    '/api/auth/me': {
      id: 'user-1',
      firstName: 'Ana',
      lastName: 'Pérez',
      email: `${role}@minimarket.test`,
      role,
      isActive: true,
      createdAt: '2026-11-01T12:00:00.000Z'
    }
  });
  return restoreSession();
}

test('el componente carga los cuatro campos y conserva el botón existente', async () => {
  stubFetch({
    '/api/business-settings': {
      name: 'MiniMarket',
      address: 'Av. Siempre Viva 123',
      phone: '3815551234',
      footer: 'Gracias por su compra'
    }
  });

  const view = renderBusinessSettingsForm();
  await flush();

  assert.equal(fieldInput(view, 'Nombre').value, 'MiniMarket');
  assert.equal(fieldInput(view, 'Dirección').value, 'Av. Siempre Viva 123');
  assert.equal(fieldInput(view, 'Teléfono').value, '3815551234');
  assert.equal(fieldInput(view, 'Pie de ticket').value, 'Gracias por su compra');
  assert.match(view.textContent, /Datos del negocio \(tickets\)/);
  assert.match(view.textContent, /Guardar configuración/);
  assert.equal(fieldInput(view, 'Nombre').maxLength, 150);
  assert.equal(fieldInput(view, 'Dirección').maxLength, 200);
  assert.equal(fieldInput(view, 'Teléfono').maxLength, 30);
  assert.equal(fieldInput(view, 'Pie de ticket').maxLength, 500);
});

test('sin configuración previa el formulario queda vacío y sin mensaje visible nuevo', async () => {
  stubFetch({
    '/api/business-settings': { error: { code: 'NOT_FOUND', message: 'sin configuración' } }
  });

  const view = renderBusinessSettingsForm();
  await flush();

  assert.equal(fieldInput(view, 'Nombre').value, '');
  assert.equal(fieldInput(view, 'Dirección').value, '');
  assert.equal(fieldInput(view, 'Teléfono').value, '');
  assert.equal(fieldInput(view, 'Pie de ticket').value, '');
  assert.doesNotMatch(view.textContent, /Sin configuración previa/);
});

test('guarda exactamente el payload existente, con footer opcional y CSRF', async () => {
  const calls = [];
  stubFetch({
    '/api/business-settings': ({ options, url }) => {
      calls.push({ options, url });
      return options.method === 'PATCH'
        ? json({ ok: true })
        : json({ name: 'Viejo', address: 'Vieja', phone: '111' });
    }
  });
  document.cookie = 'XSRF-TOKEN=csrf-token';

  const view = renderBusinessSettingsForm();
  await flush();
  fieldInput(view, 'Nombre').value = 'Nuevo nombre';
  fieldInput(view, 'Dirección').value = 'Nueva dirección';
  fieldInput(view, 'Teléfono').value = '222';
  fieldInput(view, 'Pie de ticket').value = '';

  await click(findButton(view, 'Guardar configuración'));

  const patch = calls.find((call) => call.options.method === 'PATCH');
  assert.ok(patch, 'No se envió PATCH');
  assert.deepEqual(JSON.parse(patch.options.body), {
    name: 'Nuevo nombre',
    address: 'Nueva dirección',
    phone: '222'
  });
  assert.equal(patch.options.headers['X-CSRF-Token'], 'csrf-token');
  assert.equal(calls.filter((call) => call.options.method === 'PATCH').length, 1);
});

test('valida campos obligatorios antes de enviar PATCH', async () => {
  let patchCalls = 0;
  stubFetch({
    '/api/business-settings': ({ options }) => {
      if (options.method === 'PATCH') patchCalls += 1;
      return json({ name: '', address: '', phone: '' });
    }
  });

  const view = renderBusinessSettingsForm();
  await flush();
  await click(findButton(view, 'Guardar configuración'));

  assert.equal(patchCalls, 0);
  assert.match(view.textContent, /Nombre, dirección y teléfono son obligatorios\./);
});

test('la página Configuración es delgada y reutiliza el componente', async () => {
  stubFetch({
    '/api/business-settings': { name: 'MiniMarket', address: 'Dirección', phone: '123' }
  });

  const view = await renderSettings();
  await flush();

  assert.match(view.textContent, /Configuración/);
  assert.match(view.textContent, /Datos del negocio \(tickets\)/);
  assert.match(view.textContent, /Guardar configuración/);
  assert.equal(view.querySelectorAll('.card').length, 1);
  assert.equal(fieldInput(view, 'Nombre').value, 'MiniMarket');
});

test('Mi perfil no muestra el formulario de negocio para admin ni seller', async () => {
  for (const role of ['admin', 'seller']) {
    await signIn(role);
    const view = renderProfile();

    assert.match(view.textContent, /Datos personales/);
    assert.match(view.textContent, /Seguridad/);
    assert.match(view.textContent, /Correo:/);
    assert.match(view.textContent, /Rol:/);
    assert.doesNotMatch(view.textContent, /Datos del negocio \(tickets\)/);
    assert.doesNotMatch(view.textContent, /Guardar configuración/);
  }
});

test('Mi perfil conserva edición de nombre y contraseña sin tocar rol, email ni estado', async () => {
  const calls = [];
  await signIn('seller');
  stubFetch({
    '/api/auth/me': ({ options }) => {
      calls.push({ path: '/api/auth/me', options });
      return json(options.method === 'PATCH'
        ? { id: 'user-1', firstName: 'Nuevo', lastName: 'Apellido', email: 'seller@minimarket.test', role: 'seller', isActive: true }
        : { id: 'user-1', firstName: 'Ana', lastName: 'Pérez', email: 'seller@minimarket.test', role: 'seller', isActive: true, createdAt: '2026-11-01T12:00:00.000Z' });
    },
    '/api/auth/change-password': ({ options }) => {
      calls.push({ path: '/api/auth/change-password', options });
      return json({ ok: true });
    }
  });
  await restoreSession();

  const view = renderProfile();
  fieldInput(view, 'Nombre').value = 'Nuevo';
  fieldInput(view, 'Apellido').value = 'Apellido';
  await click(findButton(view, 'Guardar datos'));

  const profilePatch = calls.find((call) => call.options.method === 'PATCH' && call.path === '/api/auth/me');
  assert.deepEqual(JSON.parse(profilePatch.options.body), { firstName: 'Nuevo', lastName: 'Apellido' });

  fieldInput(view, 'Contraseña actual').value = 'actual';
  fieldInput(view, 'Nueva contraseña').value = 'nueva';
  await click(findButton(view, 'Cambiar contraseña'));

  const passwordCall = calls.find((call) => call.path === '/api/auth/change-password');
  assert.deepEqual(JSON.parse(passwordCall.options.body), { currentPassword: 'actual', newPassword: 'nueva' });
  assert.equal(window.location.hash, '#/login');
});

test('el menú muestra Configuración solo a admin, inmediatamente debajo de Mi perfil', async () => {
  await signIn('admin');
  const adminShell = renderShell({ user: await restoreSession(), path: '/settings', content: el('main') });
  const adminLabels = adminShell.querySelectorAll('.nav__link').map((node) => node.textContent);
  const hasLabel = (labels, text) => labels.some((value) => value.includes(text));
  assert.ok(hasLabel(adminLabels, 'Configuración'));
  assert.equal(
    adminLabels.findIndex((value) => value.includes('Configuración')),
    adminLabels.findIndex((value) => value.includes('Mi perfil')) + 1
  );
  assert.match(adminShell.textContent, /Configuración/);

  await signIn('seller');
  const sellerShell = renderShell({ user: await restoreSession(), path: '/profile', content: el('main') });
  const sellerLabels = sellerShell.querySelectorAll('.nav__link').map((node) => node.textContent);
  assert.ok(hasLabel(sellerLabels, 'Mi perfil'));
  assert.ok(!hasLabel(sellerLabels, 'Configuración'));
});

test('el router bloquea a seller en #/settings y permite a admin', async () => {
  const renders = { settings: 0, dashboard: 0 };
  registerRoute('/settings', {
    roles: ['admin'],
    render: () => {
      renders.settings += 1;
      return el('div', { text: 'Pantalla de configuración' });
    }
  });
  registerRoute('/dashboard', {
    render: () => {
      renders.dashboard += 1;
      return el('div', { text: 'Dashboard' });
    }
  });

  await signIn('seller');
  window.location.hash = '#/settings';
  await renderRoute();

  assert.equal(renders.settings, 0);
  // En el navegador el cambio de hash dispara hashchange; aquí se comprueba la redirección.
  assert.equal(window.location.hash, '#/dashboard');
  assert.match(document.body.textContent, /No tenés permiso para acceder a esa sección\./);

  await signIn('admin');
  window.location.hash = '#/settings';
  await renderRoute();

  assert.equal(renders.settings, 1);
  assert.match(appRoot.textContent, /Pantalla de configuración/);
});

test('la ruta, la página y el backend conservan contratos y datos históricos', () => {
  const appSource = readSource('frontend/js/app.js');
  assert.match(appSource, /registerRoute\('\/settings',\s*\{\s*roles:\s*\['admin'\],\s*render:\s*settings\s*\}\)/);

  const pageSource = readSource('frontend/js/pages/settings.js');
  assert.match(pageSource, /section\('Configuración'/);
  assert.doesNotMatch(pageSource, /settingsService/);
  assert.doesNotMatch(pageSource, /settingsService\.get|settingsService\.update/);

  const componentSource = readSource('frontend/js/components/businessSettingsForm.js');
  assert.doesNotMatch(componentSource, /businessSnapshot|\/api\/sales|\/api\/tickets/);

  const routesSource = readSource('src/routes/businessSettings.routes.js');
  assert.match(routesSource, /router\.get\('\/', businessSettingsController\.get\)/);
  assert.match(routesSource, /router\.patch\('\/', authorize\('admin'\), csrf, businessSettingsController\.update\)/);
  assert.doesNotMatch(routesSource, /authorize\('seller'\)/);
});
