import assert from 'node:assert/strict';
import test from 'node:test';

/** DOM mínimo para ejecutar Reportes con node:test, sin dependencias nuevas. */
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
    this.value = '';
    this.type = '';
    this.checked = false;
    this.disabled = false;
  }

  append(...nodes) {
    for (const child of nodes.flat(Infinity)) {
      if (child === null || child === undefined || typeof child === 'boolean') continue;
      const node = child instanceof FakeNode ? child : document.createTextNode(String(child));
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }

  removeChild(child) {
    this.children = this.children.filter((item) => item !== child);
    child.parentNode = null;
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

  removeEventListener(type, handler) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== handler);
  }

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
    this.parentNode?.removeChild(this);
  }

  matches(selector) {
    return selector.startsWith('.')
      ? this.className.split(/\s+/).includes(selector.slice(1))
      : this.tagName === selector.toUpperCase();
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

const { render: renderReports } = await import('../../frontend/js/pages/reports.js');

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function envelope(items, overrides = {}) {
  return { items, page: 1, limit: 10, total: items.length, totalPages: items.length ? 1 : 0, ...overrides };
}

function lowStockItem(name, stock, minStock) {
  return {
    productId: `id-${name}`,
    name,
    barcode: `BC-${name}`,
    stock,
    minStock,
    shortage: Math.max(0, minStock - stock),
    pendingInOrder: 0
  };
}

function stubApi(lowStock) {
  const calls = [];
  const responses = {
    '/api/reports/sales': jsonResponse({
      summary: { salesCount: 0, revenueCents: 0 },
      items: [],
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0
    }),
    '/api/reports/top-products': jsonResponse(envelope([])),
    '/api/reports/low-stock': jsonResponse(lowStock)
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const pathname = url.split('?')[0];
    calls.push({ pathname, url, method: init.method ?? 'GET' });
    const response = responses[pathname];
    if (!response) throw new Error(`Ruta inesperada en el stub de API: ${pathname}`);
    return response;
  };
  return calls;
}

async function renderWith(lowStock) {
  const calls = stubApi(lowStock);
  const view = renderReports();
  await new Promise((resolve) => setImmediate(resolve));
  return { calls, view };
}

function lowTable(view) {
  const wrappers = view.querySelectorAll('.table__wrapper');
  assert.equal(wrappers.length, 2, 'Se esperan las tablas de ventas y stock bajo');
  return wrappers[wrappers.length - 1];
}

function lowRows(view) {
  return lowTable(view).querySelectorAll('tr').slice(1).map((row) => row.textContent);
}

function lowPagingInfo(view) {
  const pagings = view.querySelectorAll('.pagination');
  assert.equal(pagings.length, 3);
  const info = pagings[pagings.length - 1].querySelector('.pagination__info');
  assert.ok(info, 'Falta el resumen de paginación de stock bajo');
  return info.textContent;
}

const FILTERED_ITEMS = [
  lowStockItem('Pasta de dientes', 3, 3),
  lowStockItem('Gillette - espuma de afeitar', 2, 3),
  lowStockItem('Leche entera', 0, 3),
  lowStockItem('Café molido', -5, 3)
];

test('Reportes dibuja cada fila filtrada por el servidor, sin filtrado local', async () => {
  const { calls, view } = await renderWith(envelope(FILTERED_ITEMS));

  const lowCalls = calls.filter((call) => call.pathname === '/api/reports/low-stock');
  assert.equal(lowCalls.length, 1);
  assert.match(lowCalls[0].url, /^\/api\/reports\/low-stock\?page=1&limit=10$/);

  assert.deepEqual(lowTable(view).querySelectorAll('th').map((node) => node.textContent), [
    'Producto',
    'Stock',
    'Mínimo',
    'Faltante',
    'En pedidos'
  ]);
  const rows = lowRows(view);
  assert.equal(rows.length, 4);
  for (const item of FILTERED_ITEMS) {
    assert.ok(rows.some((row) => row.includes(item.name)), `Falta ${item.name} en la tabla`);
  }
  assert.match(lowPagingInfo(view), /Página 1 de 1 · 4 registros/);
});

test('Reportes usa total y totalPages del envelope, no el largo de la página', async () => {
  const { view } = await renderWith(envelope(FILTERED_ITEMS.slice(0, 2), {
    page: 2,
    total: 5,
    totalPages: 3
  }));

  assert.equal(lowRows(view).length, 2);
  assert.match(lowPagingInfo(view), /Página 2 de 3 · 5 registros/);
});

test('Reportes muestra el estado vacío de stock bajo cuando no hay filas', async () => {
  const { view } = await renderWith(envelope([]));

  const empty = lowTable(view).querySelector('.table__empty');
  assert.ok(empty, 'Falta el estado vacío de stock bajo');
  assert.equal(empty.textContent, 'No hay productos con stock bajo en este momento');
  assert.doesNotMatch(view.textContent, /El catálogo está vacío/);
  assert.match(lowPagingInfo(view), /Página 1 de 1 · 0 registros/);
});
