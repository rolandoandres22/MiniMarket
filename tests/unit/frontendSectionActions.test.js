import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * DOM mínimo para ejecutar los componentes del frontend con node:test.
 * No agrega dependencias: solo implementa lo que `el()` y `section()` usan.
 */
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
    this._text = '';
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
    if (this.kind === 'text') {
      this._text = String(value);
    } else {
      this.append(document.createTextNode(String(value)));
    }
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

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  matches(selector) {
    if (selector.startsWith('.')) {
      return this.className.split(/\s+/).includes(selector.slice(1));
    }
    return this.tagName === selector.toUpperCase();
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

globalThis.Node = FakeNode;
globalThis.document = {
  cookie: '',
  body: new FakeNode('element', 'body'),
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

const { button, modal, section } = await import('../../frontend/js/components/ui.js');
const { el } = await import('../../frontend/js/core/dom.js');
const { restoreSession } = await import('../../frontend/js/core/auth.js');
const { render: renderDashboard } = await import('../../frontend/js/pages/dashboard.js');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function stubApi(responses) {
  globalThis.fetch = async (input) => {
    const url = String(input);
    const pathname = url.split('?')[0];
    const handler = responses[pathname];
    if (!handler) throw new Error(`Ruta inesperada en el stub de API: ${pathname}`);
    return jsonResponse(typeof handler === 'function' ? handler(url) : handler);
  };
}

function splitTopLevelArguments(source, start) {
  const args = [];
  let current = '';
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];

    if (quote) {
      current += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      current += char;
      continue;
    }

    if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      current += char;
      continue;
    }

    if (char === ')' || char === ']' || char === '}') {
      if (char === ')' && depth === 0) {
        args.push(current.trim());
        return args;
      }
      depth -= 1;
      current += char;
      continue;
    }

    if (char === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  throw new Error('Llamada a section() sin cierre');
}

test('section renderiza todos los nodos de actions y funciona sin actions', () => {
  const view = section(
    'Título',
    'Subtítulo',
    [button('Ver todas'), button('Actualizar', { variant: 'ghost' })],
    el('p', { text: 'Contenido' })
  );

  const actionNodes = view.querySelectorAll('.section__actions')[0].children;
  assert.equal(actionNodes.length, 2);
  assert.match(actionNodes[0].textContent, /Ver todas/);
  assert.match(actionNodes[1].textContent, /Actualizar/);
  assert.match(view.textContent, /Contenido/);

  const withoutActions = section('Sin acciones');
  assert.equal(withoutActions.querySelectorAll('.section__actions')[0].children.length, 0);
});

test('section y modal rechazan actions que no son arreglo con un mensaje claro', () => {
  assert.throws(
    () => section('Título', 'Subtítulo', button('Suelto')),
    /section: "actions" debe ser un arreglo de nodos/
  );
  assert.throws(
    () => modal({ title: 'Título', content: el('p', { text: 'Cuerpo' }), actions: button('Suelto') }),
    /modal: "actions" debe ser un arreglo de nodos/
  );
});

test('todas las pantallas pasan actions como arreglo a section()', () => {
  const pagesDir = path.join(projectRoot, 'frontend/js/pages');
  const files = fs.readdirSync(pagesDir).filter((file) => file.endsWith('.js'));
  let calls = 0;

  for (const file of files) {
    const source = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    for (const match of source.matchAll(/\bsection\s*\(/g)) {
      calls += 1;
      const args = splitTopLevelArguments(source, match.index + match[0].length);
      if (args.length >= 3) {
        assert.match(
          args[2],
          /^\[[\s\S]*\]$/,
          `${file}: el tercer argumento de section() debe ser un arreglo de nodos`
        );
      }
    }
  }

  assert.ok(calls > 0, 'No se encontraron llamados a section() en las pantallas');
});

test('Dashboard renderiza acciones, ventas y stock bajo cuando hay datos', async () => {
  stubApi({
    '/api/auth/me': { id: 'user-1', email: 'admin@google.com', role: 'admin' },
    '/api/sales': {
      items: [{
        id: 'sale-1',
        saleNumber: 'S-0001',
        createdAt: '2026-11-28T12:00:00.000Z',
        totalCents: 12345,
        status: 'confirmed'
      }],
      total: 1,
      page: 1,
      limit: 5,
      totalPages: 1
    },
    '/api/reports/sales': {
      from: '2026-10-30T00:00:00.000Z',
      to: '2026-11-29T00:00:00.000Z',
      salesCount: 2,
      revenueCents: 24690,
      daily: []
    },
    '/api/reports/low-stock': {
      items: [{
        productId: 'product-1',
        name: 'Leche',
        barcode: 'L-1',
        stock: 2,
        minStock: 10,
        shortage: 8,
        pendingInOrder: 0
      }],
      total: 1,
      page: 1,
      limit: 5,
      totalPages: 1
    },
    '/api/products': { items: [], total: 7, page: 1, limit: 1, totalPages: 7 }
  });

  await restoreSession();
  const view = await renderDashboard();

  const actionGroups = view.querySelectorAll('.section__actions');
  assert.equal(actionGroups.length, 2);
  assert.equal(actionGroups[0].children.length, 1);
  assert.equal(actionGroups[1].children.length, 1);
  assert.match(actionGroups[0].textContent, /Ver todas/);
  assert.match(actionGroups[1].textContent, /Ver inventario/);
  assert.match(view.textContent, /S-0001/);
  assert.match(view.textContent, /Leche/);
});

test('Dashboard renderiza estados vacíos sin lanzar actions is not iterable', async () => {
  stubApi({
    '/api/auth/me': { id: 'user-1', email: 'admin@google.com', role: 'admin' },
    '/api/sales': { items: [], total: 0, page: 1, limit: 5, totalPages: 0 },
    '/api/reports/sales': {
      from: '2026-10-30T00:00:00.000Z',
      to: '2026-11-29T00:00:00.000Z',
      salesCount: 0,
      revenueCents: 0,
      daily: []
    },
    '/api/reports/low-stock': { items: [], total: 0, page: 1, limit: 5, totalPages: 0 },
    '/api/products': { items: [], total: 0, page: 1, limit: 1, totalPages: 0 }
  });

  await restoreSession();
  const view = await renderDashboard();

  assert.match(view.textContent, /Todavía no hay ventas registradas/);
  assert.match(view.textContent, /No hay productos con stock bajo en este momento/);
  assert.equal(view.querySelectorAll('.section__actions').length, 2);
});
