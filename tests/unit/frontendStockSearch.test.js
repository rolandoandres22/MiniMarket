import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

/**
 * DOM mínimo para ejecutar Stock con node:test, sin dependencias nuevas.
 * Implementa solo lo que usan `el()`, `ui.js`, `productSearch.js` e `inventory.js`.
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
    this.value = '';
    this.type = '';
    this.checked = false;
    this.disabled = false;
    this.placeholder = '';
    this.autocomplete = '';
    this.min = '';
    this.step = '';
    this.maxLength = -1;
    this.name = '';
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
globalThis.window = {
  location: { hash: '' },
  addEventListener() {},
  removeEventListener() {}
};

const { render: renderStock } = await import('../../frontend/js/pages/inventory.js');

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function notFound() {
  return json({ error: { code: 'NOT_FOUND', message: 'Producto no encontrado', details: [] } }, 404);
}

function emptyPage() {
  return { items: [], page: 1, limit: 20, total: 0, totalPages: 0 };
}

function product(id, name, barcode, overrides = {}) {
  return {
    id,
    name,
    barcode,
    stock: 5,
    isActive: true,
    ...overrides
  };
}

function pageOf(items, total, page = 1, limit = 20) {
  return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
}

function stubApi(handlers = {}) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'http://frontend.local');
    const pathname = url.pathname.replace(/^\/api/, '');
    calls.push({
      pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      init
    });

    let handler;
    if (pathname === '/products/search') handler = handlers.search;
    else if (pathname === '/products/search/barcode') handler = handlers.barcodeSearch;
    else if (pathname.startsWith('/products/barcode/')) {
      handler = () => handlers.barcodeExact?.(decodeURIComponent(pathname.slice('/products/barcode/'.length))) ?? notFound();
    } else if (pathname === '/inventory/stock') {
      handler = () => handlers.stock ?? json({ stock: 12 });
    } else if (pathname === '/inventory/movements') {
      handler = () => handlers.movements ?? json(emptyPage());
    } else if (pathname === '/inventory/entries' || pathname === '/inventory/adjustments') {
      handler = () => handlers.mutation ?? json({ ok: true });
    } else {
      throw new Error(`Ruta inesperada en el stub de Stock: ${pathname}`);
    }

    const result = await handler?.(url, calls.at(-1));
    return result instanceof Response ? result : json(result ?? emptyPage());
  };
  return calls;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dispatch(node, type, props = {}) {
  const event = {
    type,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...props
  };
  for (const handler of node.listeners[type] ?? []) handler(event);
  return event;
}

function inputOf(view) {
  return view.querySelector('.product-search__input');
}

function resultsArea(view) {
  return view.querySelector('.product-search__results');
}

function resultNodes(view) {
  return resultsArea(view).querySelectorAll('.product-search__result');
}

function buttonsNamed(view, name) {
  return view.querySelectorAll('button').filter((node) => node.textContent === name);
}

async function mount(handlers = {}) {
  const calls = stubApi(handlers);
  const view = renderStock();
  await wait(20);
  calls.length = 0;
  return {
    view,
    calls,
    input: inputOf(view),
    entry: buttonsNamed(view, 'Registrar entrada')[0],
    adjust: buttonsNamed(view, 'Registrar ajuste')[0]
  };
}

async function type(input, value) {
  input.value = value;
  dispatch(input, 'input');
  await wait(340);
}

test('el estado inicial rotula Stock, no consulta el catálogo y deshabilita los movimientos', async () => {
  const { view, calls, input, entry, adjust } = await mount();

  assert.match(view.textContent, /Stock/);
  assert.equal(input.placeholder, 'Buscar por nombre o código de barras');
  assert.match(resultsArea(view).textContent, /Buscá por nombre o código de barras/);
  assert.equal(entry.disabled, true);
  assert.equal(adjust.disabled, true);
  assert.deepEqual(calls, []);
});

test('un término vacío no dispara ninguna consulta', async () => {
  const { view, calls } = await mount();

  await type(view.querySelector('.product-search__input'), '   ');

  assert.deepEqual(calls, []);
  assert.match(resultsArea(view).textContent, /Buscá por nombre o código de barras/);
});

test('la búsqueda por nombre usa q, no fija isActive y muestra resultados con stock', async () => {
  const { view, calls } = await mount({
    search: () => pageOf([product('p-1', 'Lácteos enteros', null, { stock: 9 })]),
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  await type(inputOf(view), 'lact');

  const nameCall = calls.find((call) => call.pathname === '/products/search');
  assert.deepEqual(nameCall.query, { q: 'lact', page: '1', limit: '20' });
  assert.equal(nameCall.query.isActive, undefined);
  assert.equal(calls.some((call) => call.pathname === '/products' && call.query.q === undefined), false);
  assert.equal(resultNodes(view).length, 1);
  assert.match(resultNodes(view)[0].textContent, /Lácteos enteros/);
  assert.match(resultNodes(view)[0].textContent, /Sin código/);
  assert.match(resultNodes(view)[0].textContent, /9/);
});

test('la coincidencia exacta va primero y el prefijo parcial se consulta en el servidor', async () => {
  const { view, calls } = await mount({
    search: () => emptyPage(),
    barcodeExact: () => product('p-exact', 'AB-100 exacto', 'AB-100'),
    barcodeSearch: () => pageOf([product('p-prefix', 'AB-1000 derivado', 'AB-1000')])
  });

  await type(inputOf(view), 'ab-10');

  const paths = calls.map((call) => call.pathname);
  assert.ok(paths.includes('/products/barcode/AB-10'));
  assert.ok(paths.includes('/products/search/barcode'));
  assert.ok(paths.includes('/products/search'));
  const partial = calls.find((call) => call.pathname === '/products/search/barcode');
  assert.deepEqual(partial.query, { barcode: 'AB-10', page: '1', limit: '20' });
  assert.equal(partial.query.isActive, undefined);
  assert.equal(resultNodes(view)[0].textContent.includes('AB-100 exacto'), true);
  assert.equal(resultNodes(view).length, 2);
});

test('un producto inactivo encontrado por nombre sigue siendo seleccionable', async () => {
  const { view } = await mount({
    search: () => pageOf([product('p-off', 'Lácteos inactivos', 'LAC-1', { isActive: false })]),
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  await type(inputOf(view), 'lact');

  assert.equal(resultNodes(view).length, 1);
  assert.match(resultNodes(view)[0].textContent, /Lácteos inactivos/);
});

test('«Cargar más» agota las páginas del servidor sin tope de 20 ni 100', async () => {
  const { view, calls } = await mount({
    search: (url) => {
      const page = Number(url.searchParams.get('page'));
      const start = (page - 1) * 20 + 1;
      const count = Math.min(20, Math.max(0, 250 - start + 1));
      const items = Array.from({ length: count }, (_, index) => product(`p-${start + index}`, `Producto ${start + index}`, null));
      return pageOf(items, 250, page, 20);
    },
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  await type(inputOf(view), 'lact');
  assert.equal(resultNodes(view).length, 20);

  for (let click = 0; click < 12; click += 1) {
    const more = buttonsNamed(view, 'Cargar más')[0];
    assert.ok(more, `Falta «Cargar más» en la iteración ${click + 1}`);
    await dispatch(more, 'click');
    await wait(10);
  }

  assert.equal(resultNodes(view).length, 250);
  assert.equal(buttonsNamed(view, 'Cargar más').length, 0);
  const pages = calls
    .filter((call) => call.pathname === '/products/search')
    .map((call) => Number(call.query.page));
  assert.deepEqual(pages, Array.from({ length: 13 }, (_, index) => index + 1));
  assert.equal(calls.some((call) => call.pathname === '/products'), false);
});

test('sin coincidencias y con error de red se muestran estados distintos', async () => {
  const empty = await mount({
    search: () => emptyPage(),
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });
  await type(inputOf(empty.view), 'nada');
  assert.match(resultsArea(empty.view).textContent, /No se encontraron productos/);

  const failing = await mount({
    search: () => Promise.reject(new TypeError('Failed to fetch')),
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });
  await type(inputOf(failing.view), 'nada');
  assert.match(resultsArea(failing.view).textContent, /No se pudo conectar con la API/);
  assert.equal(buttonsNamed(failing.view, 'Cargar más').length, 0);
});

test('elegir un resultado habilita los botones y consulta el id interno', async () => {
  const { view, calls, entry, adjust } = await mount({
    search: () => pageOf([product('507f1f77bcf86cd799439011', 'Lácteos', 'LAC-1')]),
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  assert.equal(entry.disabled, true);
  assert.equal(adjust.disabled, true);
  await type(inputOf(view), 'lact');
  assert.equal(entry.disabled, true);
  await dispatch(resultNodes(view)[0], 'click');
  await wait(20);

  assert.equal(entry.disabled, false);
  assert.equal(adjust.disabled, false);
  assert.deepEqual(
    calls.filter((call) => call.pathname === '/inventory/stock').map((call) => call.query.productId),
    ['507f1f77bcf86cd799439011']
  );
  assert.equal(
    calls.filter((call) => call.pathname === '/inventory/movements')[0].query.productId,
    '507f1f77bcf86cd799439011'
  );

  await dispatch(entry, 'click');
  await wait(20);
  await dispatch(adjust, 'click');
  await wait(20);
  for (const call of calls.filter((item) => item.pathname.startsWith('/inventory/'))) {
    if (call.pathname === '/inventory/entries' || call.pathname === '/inventory/adjustments') {
      assert.equal(JSON.parse(call.init.body).productId, '507f1f77bcf86cd799439011');
    }
  }
});

test('cambiar de selección limpia stock y usa el segundo id', async () => {
  const { view, calls, input, entry } = await mount({
    search: (url) => {
      const term = url.searchParams.get('q');
      return term === 'uno'
        ? pageOf([product('id-uno', 'Producto uno', 'U-1')])
        : pageOf([product('id-dos', 'Producto dos', 'D-2')]);
    },
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  await type(input, 'uno');
  await dispatch(resultNodes(view)[0], 'click');
  await wait(20);
  assert.equal(entry.disabled, false);

  await type(input, 'dos');
  assert.equal(entry.disabled, true);
  assert.match(view.querySelector('.inventory__stock').textContent, /Seleccioná un producto/);
  const second = resultNodes(view).find((node) => node.textContent.includes('Producto dos'));
  await dispatch(second, 'click');
  await wait(20);

  const ids = calls
    .filter((call) => call.pathname === '/inventory/stock')
    .map((call) => call.query.productId);
  assert.deepEqual(ids, ['id-uno', 'id-dos']);
});

test('una respuesta tardía de una búsqueda anterior no sobrescribe la más reciente', async () => {
  let releaseOld;
  const oldGate = new Promise((resolve) => {
    releaseOld = resolve;
  });
  const { view, input } = await mount({
    search: (url) => {
      if (url.searchParams.get('q') === 'viejo') {
        return oldGate.then(() => pageOf([product('old-id', 'Producto viejo', null)]));
      }
      return pageOf([product('new-id', 'Producto nuevo', null)]);
    },
    barcodeExact: () => notFound(),
    barcodeSearch: () => emptyPage()
  });

  input.value = 'viejo';
  dispatch(input, 'input');
  await wait(340);

  input.value = 'nuevo';
  dispatch(input, 'input');
  await wait(340);
  assert.match(resultsArea(view).textContent, /Producto nuevo/);

  releaseOld();
  await wait(30);
  assert.match(resultsArea(view).textContent, /Producto nuevo/);
  assert.doesNotMatch(resultsArea(view).textContent, /Producto viejo/);
});

test('solo cambia el rotulado: rutas, endpoints y clases del POS quedan intactos', () => {
  const source = (relative) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
  const layout = source('frontend/js/components/layout.js');
  assert.match(layout, /path: '\/inventory', label: 'Stock'/);
  assert.doesNotMatch(layout, /label: 'Inventario'/);

  const inventory = source('frontend/js/pages/inventory.js');
  assert.match(inventory, /section\('Stock', 'Consultar stock y movimientos auditables'\)/);
  assert.doesNotMatch(inventory, /productService\.list\(\{ limit: 100/);

  const service = source('frontend/js/services/inventoryService.js');
  for (const endpoint of ['/inventory/entries', '/inventory/adjustments', '/inventory/stock', '/inventory/movements']) {
    assert.ok(service.includes(endpoint), `Falta el endpoint ${endpoint}`);
  }

  const css = source('frontend/css/pages.css');
  for (const className of [
    'product-search__results',
    'product-search__result',
    'product-search__more',
    'product-search__error'
  ]) {
    assert.ok(css.includes(`.${className}`), `Falta la regla .${className}`);
  }
  assert.match(css, /\.pos__result,/);

  const pos = source('frontend/js/pages/pos.js');
  assert.match(pos, /CATALOG_SCAN_LIMIT = 100/);
});
