import assert from 'node:assert/strict';
import test from 'node:test';

/** DOM mínimo para ejecutar el Dashboard con node:test, sin dependencias nuevas. */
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

const { isLowStockProduct, render: renderDashboard } = await import('../../frontend/js/pages/dashboard.js');
const { restoreSession } = await import('../../frontend/js/core/auth.js');
const { money } = await import('../../frontend/js/core/format.js');

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function stubApi(responses) {
  const calls = [];
  globalThis.__apiCalls = calls;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const pathname = url.split('?')[0];
    calls.push({ pathname, url });
    const handler = responses[pathname];
    if (!handler) throw new Error(`Ruta inesperada en el stub de API: ${pathname}`);
    return jsonResponse(typeof handler === 'function' ? handler(url) : handler);
  };
  return calls;
}

function lowStockProduct(name, stock, minStock, shortage = Math.max(0, minStock - stock)) {
  return {
    productId: `id-${name}`,
    name,
    barcode: `barcode-${name}`,
    stock,
    minStock,
    shortage,
    pendingInOrder: 0
  };
}

function statValue(view, labelText) {
  const labels = view.querySelectorAll('.stat__label');
  const values = view.querySelectorAll('.stat__value');
  const index = labels.findIndex((node) => node.textContent === labelText);
  assert.ok(index >= 0, `No se encontró la tarjeta ${labelText}`);
  return values[index].textContent;
}

function stockTableRows(view) {
  const wrappers = view.querySelectorAll('.table__wrapper');
  assert.ok(wrappers.length >= 1, 'El Dashboard debe mostrar una tabla de stock');
  const rows = wrappers[wrappers.length - 1].querySelectorAll('tr');
  return rows.slice(1).map((row) => row.textContent);
}

function salesTableRows(view) {
  const wrappers = view.querySelectorAll('.table__wrapper');
  assert.ok(wrappers.length >= 1, 'El Dashboard debe mostrar una tabla de ventas');
  const rows = wrappers[0].querySelectorAll('tr');
  return rows.slice(1).map((row) => row.textContent);
}

const STOCK_CASES = [
  lowStockProduct('Gillette - espuma de afeitar', 8, 3, 0),
  lowStockProduct('Leche', 4, 3, 0),
  lowStockProduct('Café', 3, 3, 0),
  lowStockProduct('Azúcar', 2, 3, 1),
  lowStockProduct('Pan', 0, 3, 3)
];

function sellerDashboardResponse(overrides = {}) {
  return {
    summary: {
      salesCount: 0,
      revenueCents: 0,
      from: '2026-11-28T03:00:00.000Z',
      to: '2026-11-29T03:00:00.000Z',
      timezone: 'America/Argentina/Buenos_Aires'
    },
    items: [],
    ...overrides
  };
}

function baseResponses(role, stockItems, mine = sellerDashboardResponse()) {
  return {
    '/api/auth/me': { id: 'user-1', email: `${role}@google.com`, role },
    ...(role === 'admin'
      ? {
          '/api/sales': { items: [], total: 0, page: 1, limit: 5, totalPages: 0 },
          '/api/reports/sales': {
            from: '2026-10-30T00:00:00.000Z',
            to: '2026-11-29T00:00:00.000Z',
            summary: { salesCount: 0, revenueCents: 0 },
            daily: []
          },
          '/api/reports/low-stock': {
            items: stockItems,
            total: stockItems.length,
            page: 1,
            limit: 100,
            totalPages: 1
          },
          '/api/products': { items: [], total: stockItems.length, page: 1, limit: 1, totalPages: stockItems.length }
        }
      : {
          '/api/sales/mine': mine,
          '/api/products': {
            items: stockItems,
            total: stockItems.length,
            page: 1,
            limit: 100,
            totalPages: 1
          }
        })
  };
}

test('isLowStockProduct aplica stock <= minStock con los cinco casos solicitados', () => {
  assert.equal(isLowStockProduct(lowStockProduct('mayor', 8, 3, 0)), false);
  assert.equal(isLowStockProduct(lowStockProduct('mayor-cercano', 4, 3, 0)), false);
  assert.equal(isLowStockProduct(lowStockProduct('igual', 3, 3, 0)), true);
  assert.equal(isLowStockProduct(lowStockProduct('menor', 2, 3, 1)), true);
  assert.equal(isLowStockProduct(lowStockProduct('cero', 0, 3, 3)), true);
  assert.equal(isLowStockProduct({ stock: undefined, minStock: 3 }), false);
  assert.equal(isLowStockProduct({ stock: 3, minStock: undefined }), false);
});

test('Dashboard admin excluye stock 8 y 4, e incluye 3, 2 y 0 con el mismo contador que la tabla', async () => {
  stubApi(baseResponses('admin', STOCK_CASES));
  await restoreSession();

  const view = await renderDashboard();

  assert.equal(statValue(view, 'Productos con stock bajo'), '3');
  const rows = stockTableRows(view);
  assert.equal(rows.length, 3);
  for (const name of ['Café', 'Azúcar', 'Pan']) {
    assert.ok(rows.some((row) => row.includes(name)), `Falta ${name} en la tabla`);
  }
  for (const name of ['Gillette - espuma de afeitar', 'Leche']) {
    assert.ok(rows.every((row) => !row.includes(name)), `${name} no debe aparecer como stock bajo`);
  }
});

test('Dashboard admin con solo Gillette 8/3/shortage 0 muestra contador 0 y tabla vacía', async () => {
  stubApi(baseResponses('admin', [STOCK_CASES[0]]));
  await restoreSession();

  const view = await renderDashboard();

  assert.equal(statValue(view, 'Productos con stock bajo'), '0');
  assert.match(view.textContent, /No hay productos con stock bajo en este momento/);
  assert.doesNotMatch(view.textContent, /Gillette - espuma de afeitar/);
});

test('Dashboard seller usa la misma regla <= y no consulta el reporte de admin', async () => {
  stubApi(baseResponses('seller', STOCK_CASES));
  await restoreSession();

  const view = await renderDashboard();

  assert.equal(statValue(view, 'Productos con stock bajo'), '3');
  const rows = stockTableRows(view);
  assert.equal(rows.length, 3);
  assert.ok(rows.some((row) => row.includes('Café')), 'Stock igual al mínimo debe ser bajo');
  assert.ok(rows.every((row) => !row.includes('Gillette - espuma de afeitar')));
  assert.match(view.textContent, /Productos activos con stock ≤ mínimo/);
});

test('ADR-038: Dashboard seller usa /sales/mine y muestra cero y estado vacío', async () => {
  const calls = stubApi(baseResponses('seller', STOCK_CASES));
  await restoreSession();

  const view = await renderDashboard();

  assert.equal(statValue(view, 'Mis ventas de hoy'), '0');
  assert.equal(statValue(view, 'Mi facturación de hoy'), money(0));
  assert.equal(statValue(view, 'Productos con stock bajo'), '3');
  assert.equal(statValue(view, 'Productos en catálogo'), '5');
  assert.match(view.textContent, /Mis últimas ventas/);
  assert.match(view.textContent, /Mis últimas cinco ventas de GET \/api\/sales\/mine/);
  assert.match(view.textContent, /Todavía no hay ventas propias registradas/);
  assert.doesNotMatch(view.textContent, /Ventas del período|Facturación del período/);
  assert.ok(calls.some((call) => call.pathname === '/api/sales/mine'));
  assert.equal(calls.some((call) => call.pathname === '/api/sales'), false);
});

test('ADR-038: las cifras y ventas del seller salen del resumen del servidor', async () => {
  const mine = sellerDashboardResponse({
    summary: {
      salesCount: 2,
      revenueCents: 12345,
      from: '2026-11-28T03:00:00.000Z',
      to: '2026-11-29T03:00:00.000Z',
      timezone: 'America/Argentina/Buenos_Aires'
    },
    items: [
      {
        id: 'sale-mine-1',
        saleNumber: 'S-MINE-1',
        createdAt: '2026-11-28T12:00:00.000Z',
        totalCents: 10000,
        status: 'confirmed',
        sellerId: 'user-1'
      },
      {
        id: 'sale-mine-2',
        saleNumber: 'S-MINE-2',
        createdAt: '2026-11-27T12:00:00.000Z',
        totalCents: 2345,
        status: 'cancelled',
        sellerId: 'user-1',
        cancellation: { reason: 'Prueba', userId: 'user-1', at: '2026-11-27T13:00:00.000Z' }
      }
    ]
  });
  const calls = stubApi(baseResponses('seller', STOCK_CASES, mine));
  await restoreSession();

  const view = await renderDashboard();
  const rows = salesTableRows(view);

  assert.equal(statValue(view, 'Mis ventas de hoy'), '2');
  assert.equal(statValue(view, 'Mi facturación de hoy'), money(12345));
  assert.equal(rows.length, 2);
  assert.match(rows[0], /S-MINE-1/);
  assert.match(rows[1], /S-MINE-2/);
  assert.match(rows[1], /Cancelada/);
  assert.equal(calls.some((call) => call.pathname === '/api/sales'), false);
  assert.equal(calls.filter((call) => call.pathname === '/api/sales/mine').length, 1);
});

test('ADR-038: Dashboard admin conserva sus rótulos y el listado general', async () => {
  const calls = stubApi(baseResponses('admin', STOCK_CASES));
  await restoreSession();

  const view = await renderDashboard();

  assert.equal(statValue(view, 'Ventas del período'), '0');
  assert.equal(statValue(view, 'Facturación del período'), money(0));
  assert.equal(statValue(view, 'Productos con stock bajo'), '3');
  assert.equal(statValue(view, 'Productos en catálogo'), '5');
  assert.match(view.textContent, /Últimas ventas/);
  assert.match(view.textContent, /Registros reales devueltos por GET \/api\/sales/);
  assert.doesNotMatch(view.textContent, /Mis ventas de hoy|Mi facturación de hoy|Mis últimas ventas/);
  assert.ok(calls.some((call) => call.pathname === '/api/sales'));
  assert.equal(calls.some((call) => call.pathname === '/api/sales/mine'), false);
});
