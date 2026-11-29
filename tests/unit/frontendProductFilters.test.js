import assert from 'node:assert/strict';
import test from 'node:test';

/** DOM mínimo para ejecutar la pantalla de productos con node:test. */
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
    this._value = '';
    this.hidden = false;
    this.readOnly = false;
    this.required = false;
    this.disabled = false;
    this.checked = false;
    this.selected = false;
    this.maxLength = -1;
    this.type = '';
    this.placeholder = '';
  }

  get value() {
    if (this.tagName !== 'SELECT' || this._value !== '') return this._value;
    return this.children.find((option) => option.selected)?.value
      ?? this.children[0]?.value
      ?? '';
  }

  set value(value) {
    this._value = String(value);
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

  async dispatch(type, overrides = {}) {
    const event = {
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...overrides
    };
    for (const handler of this.listeners[type] ?? []) await handler(event);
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

  get parentElement() {
    return this.parentNode instanceof FakeNode ? this.parentNode : null;
  }

  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === document.body;
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  matchesSimple(selector) {
    if (selector.startsWith('.')) {
      return this.className.split(/\s+/).includes(selector.slice(1));
    }
    return this.tagName === selector.toUpperCase();
  }

  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (parts.length === 1) return this.matchesSimple(parts[0]);

    let node = this;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      if (!node?.matchesSimple(parts[index])) return false;
      node = node.parentNode;
    }
    return true;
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

const { render: renderProducts } = await import('../../frontend/js/pages/products.js');

const CATEGORY_1 = { id: 'cat-1', name: 'Bebidas', isActive: true };
const CATEGORY_2 = { id: 'cat-2', name: 'Snacks', isActive: false };
const SUPPLIER_1 = { id: 'sup-1', businessName: 'Distribuidora Norte', isActive: true };
const SUPPLIER_2 = { id: 'sup-2', businessName: 'Mayorista Sur', isActive: false };

function product(id, name, categoryId, suppliers, isActive, version = 1) {
  return {
    id,
    name,
    barcode: null,
    categoryId,
    suppliers,
    primarySupplier: suppliers[0] ?? null,
    pricingMode: 'MANUAL',
    costPriceCents: 100000,
    profitPercentage: null,
    salePriceCents: 200000,
    minStock: 1,
    stock: 10,
    version,
    isActive
  };
}

const BASE_PRODUCTS = [
  product('p-1', 'Gaseosa', CATEGORY_1.id, [SUPPLIER_1.id], true),
  product('p-2', 'Papas', CATEGORY_2.id, [SUPPLIER_2.id], true, 2),
  product('p-3', 'Agua saborizada', CATEGORY_1.id, [SUPPLIER_2.id], false, 3),
  product('p-4', 'Galletitas', CATEGORY_2.id, [SUPPLIER_1.id], true, 4)
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function errorResponse(message) {
  return jsonResponse({ error: { code: 'INTERNAL_ERROR', message } }, 500);
}

function paginate(items, params) {
  const page = Number(params.get('page') ?? 1);
  const limit = Number(params.get('limit') ?? 20);
  const total = items.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const offset = (page - 1) * limit;
  return {
    items: items.slice(offset, offset + limit),
    page,
    limit,
    total,
    totalPages
  };
}

function filterProducts(products, params) {
  const q = params.get('q')?.toLowerCase() ?? '';
  const categoryId = params.get('categoryId') ?? '';
  const supplierId = params.get('supplierId') ?? '';
  const isActive = params.get('isActive') ?? '';

  return products.filter((item) => {
    if (q && !item.name.toLowerCase().includes(q)) return false;
    if (categoryId && item.categoryId !== categoryId) return false;
    if (supplierId && !item.suppliers.includes(supplierId)) return false;
    if (isActive && String(item.isActive) !== isActive) return false;
    return true;
  });
}

function stubApi(options = {}) {
  const calls = [];
  const categories = options.categories ?? [CATEGORY_1, CATEGORY_2];
  const suppliers = options.suppliers ?? [SUPPLIER_1, SUPPLIER_2];
  const products = options.products ?? BASE_PRODUCTS;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const pathname = url.pathname;
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    const call = {
      url: String(input),
      pathname,
      method,
      params: Object.fromEntries(url.searchParams.entries()),
      body
    };
    calls.push(call);

    if (pathname === '/api/categories' && method === 'GET') {
      return options.categoryError
        ? errorResponse('Fallo al listar categorías')
        : jsonResponse(paginate(categories, url.searchParams));
    }
    if (pathname === '/api/suppliers' && method === 'GET') {
      return options.supplierError
        ? errorResponse('Fallo al listar proveedores')
        : jsonResponse(paginate(suppliers, url.searchParams));
    }
    if ((pathname === '/api/products' || pathname === '/api/products/search') && method === 'GET') {
      if (options.productError) return errorResponse('Fallo al listar productos');
      return jsonResponse(paginate(filterProducts(products, url.searchParams), url.searchParams));
    }
    if (pathname === '/api/products' && method === 'POST') {
      return jsonResponse({ ...body, id: 'p-new', version: 1 }, 201);
    }
    if (/^\/api\/products\/[^/]+\/status$/.test(pathname) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      return jsonResponse({ ...products.find((item) => item.id === id), ...body });
    }
    if (/^\/api\/products\/[^/]+$/.test(pathname) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      return jsonResponse({ ...products.find((item) => item.id === id), ...body });
    }
    throw new Error(`Ruta inesperada en el stub de API: ${method} ${pathname}`);
  };

  return calls;
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

function resetDom() {
  document.body = new FakeNode('element', 'body');
}

async function mount(options = {}) {
  resetDom();
  const calls = stubApi(options);
  const view = renderProducts();
  document.body.append(view);
  await settle();
  return { calls, view };
}

function controlFor(labelText, root = document.body) {
  const label = root.querySelectorAll('.field__label')
    .find((item) => item.textContent === labelText);
  assert.ok(label, `No se encontró la etiqueta "${labelText}"`);
  const control = label.parentNode.querySelectorAll('input')[0]
    ?? label.parentNode.querySelectorAll('select')[0];
  assert.ok(control, `No se encontró el control de "${labelText}"`);
  return control;
}

function optionValues(select) {
  return select.querySelectorAll('option').map((option) => option.value);
}

function optionLabels(select) {
  return select.querySelectorAll('option').map((option) => option.textContent);
}

function findByText(selector, text, root = document.body) {
  const node = root.querySelectorAll(selector)
    .find((item) => item.textContent.trim() === text);
  assert.ok(node, `No se encontró ${selector} con texto "${text}"`);
  return node;
}

function lastProductCall(calls) {
  return calls.filter((call) =>
    call.pathname === '/api/products' || call.pathname === '/api/products/search'
  ).at(-1);
}

function rowTexts() {
  return document.body.querySelectorAll('.table tbody tr').map((row) => row.textContent);
}

function rowNames() {
  return rowTexts().map((text) => text.match(/^(Gaseosa|Papas|Agua saborizada|Galletitas|Artículo \d+)/)?.[0] ?? text);
}

function pagingText() {
  return document.body.querySelectorAll('.pagination__info')[0]?.textContent ?? '';
}

async function selectValue(control, value) {
  control.value = value;
  await control.dispatch('change');
  await settle();
}

async function typeInto(control, value) {
  control.value = value;
  await control.dispatch('input');
  await settle();
}

function lastForm() {
  const forms = document.body.querySelectorAll('form');
  assert.ok(forms.length > 0, 'No se abrió el formulario de producto');
  return forms.at(-1);
}

test('F18-S01: la pantalla carga categorías y proveedores sin abrir el modal', async () => {
  const { calls, view } = await mount();

  const category = controlFor('Categoría', view);
  const supplier = controlFor('Proveedor', view);
  assert.deepEqual(optionValues(category), ['', CATEGORY_1.id, CATEGORY_2.id]);
  assert.deepEqual(optionLabels(category), [
    'Todas las categorías', CATEGORY_1.name, CATEGORY_2.name
  ]);
  assert.deepEqual(optionValues(supplier), ['', SUPPLIER_1.id, SUPPLIER_2.id]);
  assert.deepEqual(optionLabels(supplier), [
    'Todos los proveedores', SUPPLIER_1.businessName, SUPPLIER_2.businessName
  ]);

  const categoryCalls = calls.filter((call) => call.pathname === '/api/categories');
  const supplierCalls = calls.filter((call) => call.pathname === '/api/suppliers');
  assert.equal(categoryCalls.length, 1);
  assert.equal(supplierCalls.length, 1);
  assert.deepEqual(categoryCalls[0].params, { page: '1', limit: '100' });
  assert.deepEqual(supplierCalls[0].params, { page: '1', limit: '100' });
});

test('F18-S02: recorre todas las páginas de opciones sin truncar en 100', async () => {
  const manyCategories = Array.from({ length: 150 }, (_, index) => ({
    id: `cat-extra-${index}`,
    name: `Categoría ${index}`,
    isActive: true
  }));
  const { calls, view } = await mount({ categories: manyCategories });
  await settle();

  const categoryCalls = calls.filter((call) => call.pathname === '/api/categories');
  assert.deepEqual(categoryCalls.map((call) => call.params.page), ['1', '2']);
  assert.equal(optionValues(controlFor('Categoría', view)).length, 151);
  assert.ok(optionValues(controlFor('Categoría', view)).includes('cat-extra-149'));
});

test('F18-S03: seleccionar categoría filtra en el backend', async () => {
  const { calls, view } = await mount();
  await selectValue(controlFor('Categoría', view), CATEGORY_1.id);

  const call = lastProductCall(calls);
  assert.equal(call.pathname, '/api/products');
  assert.equal(call.params.categoryId, CATEGORY_1.id);
  assert.equal(call.params.page, '1');
  assert.deepEqual(rowNames().sort(), ['Agua saborizada', 'Gaseosa']);
});

test('F18-S04: seleccionar proveedor usa Product.suppliers, no solo el principal', async () => {
  const { calls, view } = await mount();
  await selectValue(controlFor('Proveedor', view), SUPPLIER_2.id);

  const call = lastProductCall(calls);
  assert.equal(call.params.supplierId, SUPPLIER_2.id);
  assert.deepEqual(rowNames().sort(), ['Agua saborizada', 'Papas']);
});

test('F18-S05: categoría y proveedor se combinan entre sí', async () => {
  const { calls, view } = await mount();
  await selectValue(controlFor('Categoría', view), CATEGORY_1.id);
  await selectValue(controlFor('Proveedor', view), SUPPLIER_2.id);

  const call = lastProductCall(calls);
  assert.equal(call.params.categoryId, CATEGORY_1.id);
  assert.equal(call.params.supplierId, SUPPLIER_2.id);
  assert.deepEqual(rowNames(), ['Agua saborizada']);
});

test('F18-S05b: búsqueda, categoría, proveedor y estado viajan juntos', async () => {
  const { calls, view } = await mount();
  await typeInto(controlFor('Buscar', view), 'gaseosa');
  await selectValue(controlFor('Categoría', view), CATEGORY_1.id);
  await selectValue(controlFor('Proveedor', view), SUPPLIER_1.id);
  await selectValue(controlFor('Estado', view), 'true');

  const call = lastProductCall(calls);
  assert.equal(call.pathname, '/api/products/search');
  assert.deepEqual(call.params, {
    page: '1',
    limit: '20',
    q: 'gaseosa',
    categoryId: CATEGORY_1.id,
    supplierId: SUPPLIER_1.id,
    isActive: 'true'
  });
  assert.deepEqual(rowNames(), ['Gaseosa']);
});

test('F18-S06: «Todas…» elimina solo su filtro y conserva los demás', async () => {
  const { calls, view } = await mount();
  await selectValue(controlFor('Categoría', view), CATEGORY_1.id);
  await selectValue(controlFor('Proveedor', view), SUPPLIER_2.id);
  await selectValue(controlFor('Estado', view), 'true');

  await selectValue(controlFor('Categoría', view), '');
  let params = lastProductCall(calls).params;
  assert.equal(Object.hasOwn(params, 'categoryId'), false);
  assert.equal(params.supplierId, SUPPLIER_2.id);
  assert.equal(params.isActive, 'true');

  await selectValue(controlFor('Proveedor', view), '');
  params = lastProductCall(calls).params;
  assert.equal(Object.hasOwn(params, 'categoryId'), false);
  assert.equal(Object.hasOwn(params, 'supplierId'), false);
  assert.equal(params.isActive, 'true');
});

test('F18-S07: paginación y contadores del conjunto filtrado; el filtro vuelve a la página 1', async () => {
  const manyProducts = Array.from({ length: 25 }, (_, index) =>
    product(`p-many-${index}`, `Artículo ${index}`, CATEGORY_1.id, [SUPPLIER_1.id], true, index + 1)
  );
  const { calls, view } = await mount({ products: manyProducts });
  await selectValue(controlFor('Categoría', view), CATEGORY_1.id);

  assert.equal(pagingText(), 'Página 1 de 2 · 25 registros');
  assert.equal(rowTexts().length, 20);

  await findByText('button', 'Siguiente').dispatch('click');
  await settle();
  assert.equal(lastProductCall(calls).params.page, '2');
  assert.equal(rowTexts().length, 5);

  await selectValue(controlFor('Proveedor', view), SUPPLIER_1.id);
  assert.equal(lastProductCall(calls).params.page, '1');
  assert.equal(pagingText(), 'Página 1 de 2 · 25 registros');
  assert.equal(rowTexts().length, 20);
});

test('F18-S08: combinación sin coincidencias muestra el estado vacío', async () => {
  const { calls, view } = await mount();
  await selectValue(controlFor('Categoría', view), CATEGORY_2.id);
  await selectValue(controlFor('Proveedor', view), SUPPLIER_1.id);
  await selectValue(controlFor('Estado', view), 'false');

  assert.ok(document.body.querySelectorAll('.state--empty').some((node) =>
    node.textContent === 'No hay productos que coincidan con los filtros'
  ));
  assert.equal(pagingText(), 'Página 1 de 1 · 0 registros');
  assert.equal(rowTexts().length, 0);
  assert.ok(lastProductCall(calls));
});

test('F18-S09: error al cargar categorías no bloquea proveedores ni productos', async () => {
  const { view } = await mount({ categoryError: true });
  await settle();

  assert.ok(document.body.querySelectorAll('.toast--error').some((node) =>
    node.textContent.includes('Fallo al listar categorías')
  ));
  assert.deepEqual(optionValues(controlFor('Proveedor', view)), ['', SUPPLIER_1.id, SUPPLIER_2.id]);
  assert.deepEqual(optionValues(controlFor('Categoría', view)), ['']);
  assert.equal(rowTexts().length, BASE_PRODUCTS.length);
});

test('F18-S09b: error al cargar proveedores no bloquea categorías ni productos', async () => {
  const { view } = await mount({ supplierError: true });
  await settle();

  assert.ok(document.body.querySelectorAll('.toast--error').some((node) =>
    node.textContent.includes('Fallo al listar proveedores')
  ));
  assert.deepEqual(optionValues(controlFor('Categoría', view)), ['', CATEGORY_1.id, CATEGORY_2.id]);
  assert.deepEqual(optionValues(controlFor('Proveedor', view)), ['']);
  assert.equal(rowTexts().length, BASE_PRODUCTS.length);
});

test('F18-S10: regresión de alta con los filtros ya poblados', async () => {
  const { calls, view } = await mount();
  await findByText('button', 'Nuevo producto').dispatch('click');
  await settle();

  const form = lastForm();
  controlFor('Nombre', form).value = 'Limonada';
  controlFor('Categoría', form).value = CATEGORY_1.id;
  controlFor('Costo ($)', form).value = '1000';
  controlFor('% ganancia', form).value = '20';
  await form.dispatch('submit');
  await settle();

  const create = calls.find((call) => call.pathname === '/api/products' && call.method === 'POST');
  assert.ok(create, 'No se envió POST /api/products');
  assert.equal(create.body.name, 'Limonada');
  assert.equal(create.body.categoryId, CATEGORY_1.id);
  assert.equal(create.body.pricingMode, 'CALCULATED');
  assert.equal(create.body.costPriceCents, 100000);
  assert.equal(create.body.profitPercentage, 20);
  assert.equal(Object.hasOwn(create.body, 'salePriceCents'), false);
  assert.ok(optionValues(controlFor('Categoría', view)).includes(CATEGORY_1.id));
});

test('F18-S10b: regresión de edición con expectedVersion', async () => {
  const { calls } = await mount();
  const firstRow = document.body.querySelectorAll('.table tbody tr')[0];
  await firstRow.querySelectorAll('button').find((button) => button.textContent === 'Editar').dispatch('click');
  await settle();

  const form = lastForm();
  controlFor('Nombre', form).value = 'Gaseosa editada';
  await form.dispatch('submit');
  await settle();

  const patch = calls.find((call) => call.method === 'PATCH' && call.pathname === '/api/products/p-1');
  assert.ok(patch, 'No se envió PATCH /api/products/p-1');
  assert.equal(patch.body.name, 'Gaseosa editada');
  assert.equal(patch.body.categoryId, CATEGORY_1.id);
  assert.equal(patch.body.expectedVersion, 1);
});

test('F18-S10c: regresión de desactivación con expectedVersion', async () => {
  const { calls } = await mount();
  const firstRow = document.body.querySelectorAll('.table tbody tr')[0];
  // El handler de la fila espera confirmDialog: no se espera para no bloquear la prueba.
  void firstRow.querySelectorAll('button').find((button) => button.textContent === 'Desactivar').dispatch('click');
  await settle();
  const confirmButton = document.body.querySelectorAll('.modal__footer button')
    .find((button) => button.textContent === 'Desactivar');
  assert.ok(confirmButton, 'No se abrió el diálogo de desactivación');
  await confirmButton.dispatch('click');
  await settle();

  const statusCall = calls.find((call) => call.pathname === '/api/products/p-1/status');
  assert.ok(statusCall, 'No se envió PATCH /api/products/p-1/status');
  assert.deepEqual(statusCall.body, { expectedVersion: 1, isActive: false });
});
